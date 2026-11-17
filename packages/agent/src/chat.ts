/**
 * The agent's side of a chat (D-46): cards go out as messages with reply buttons, and a tap, a typed 1/2/3, a
 * question or a voice note comes back. Same code for the development simulator and WhatsApp's Cloud API; only the
 * PersonChannel adapter differs.
 *
 * Nothing here sends to an outside party (D-35). A Send or Not an error tap gets a link to its signed-in page;
 * every other choice is recorded from the chat. Only verified, opted-in staff numbers are heard (the allowlist);
 * anything else is dropped without a reply.
 */
import { can, type Role } from '@marsa/access';
import {
  channelForUser, clearChannel, deliveredDecisions, insideWindow, SINCE_CLEARED, reachableChannel, recordInbound, recordOutbound, tenantForAddress,
  type InboundContent, type InboundMessage, type MediaSource, type OutboundMessage, type PersonChannel, type PersonChannelRow,
} from '@marsa/channels';
import { viewer, withoutViewer, withTenant, type Tx, type Viewer } from '@marsa/db';
import { fmtDeadline, queries, ReviewError, setDocumentType, setFindingState, submitFieldReview, type Deps } from '@marsa/module-consistency';
import { CALL_BACK_HOURS, type CardPictures } from './build.ts';
import type { CardOption } from './cards.ts';
import { BATCH_QUIET_MS, decideBatch, INTAKE_ID, NOT_A_FILE, openBatch, receiveFile, settleBatch, type IntakeWho } from './intake.ts';
import { TYPE_SUBJECT, typeCardFilename, typeOtherLink, typeSetReply } from './snapshot.ts';
import { noShipment, snapLink, SNAP_ID, snapshotData, snapshotMessage, statusRequest } from './snapshot.ts';
import { AgentError, agentPrototypeOn, chooseOption, getCard, raiseCards, undoChoice, waitingCards, type Card, type Channel } from './cockpit.ts';
import { acceptRefusal, applyCardEffect, dbPorts, laterReply, type EffectOutcome, type EffectPorts } from './effects.ts';

export interface ChatOptions {
  /** Where the signed-in pages live, e.g. https://marsa.example. Links in replies start here. */
  webOrigin: string;
  /** WhatsApp's pre-approved template for outside the 24-hour window; null sends nothing there. */
  template?: { name: string; language: string } | null;
  now?: Date;
  /** Where a forwarded file's bytes come from (WhatsApp's media endpoint, or the simulator's store). None: files are not held. */
  media?: MediaSource | null;
  /** How long a batch of forwarded files must be quiet before it is acknowledged (BATCH_QUIET_MS). */
  batchQuietMs?: number;
  /** Runs the batch acknowledgement later; a timer by default. Tests pass their own. */
  schedule?: (run: () => void, ms: number) => void;
  /** The reading-check picture port (CORR5): cards raised from the chat carry their picture. None: raised without one. */
  pictures?: CardPictures | null;
}

const BUTTON_ID = /^d:([0-9a-f-]{36}):([a-z0-9_]{1,40})$/;
export const buttonId = (decisionId: string, optionId: string) => `d:${decisionId}:${optionId}`;

/** One card as a chat message: the card's two lines, the recommended option named, one button per option. */
export function cardMessage(card: Card): OutboundMessage {
  const rec = card.options.find((o) => o.id === card.recommended);
  return {
    type: 'card',
    text: rec ? `${card.question}\n\nRecommended: ${rec.label}` : card.question,
    buttons: card.options.map((o) => ({ id: buttonId(card.id, o.id), title: o.label })),
    // The reading-check picture (CORR5): a crop of the printed value, sent as the card's header image.
    ...(card.evidence.image ? { image: { objectKey: card.evidence.image.objectKey, mimeType: card.evidence.image.mimeType } } : {}),
  };
}

export const viaFor = (ch: Pick<PersonChannelRow, 'kind'>): Channel => ch.kind;
const link = (origin: string, path: string) => (/^https?:\/\//.test(path) ? path : `${origin.replace(/\/$/, '')}${path}`);

export const HELP = 'Tap an option on the card, or reply to it with 1, 2 or 3. Questions in your own words are not answered yet.';
export const VOICE = 'Voice notes are not read yet. Tap an option on the card instead.';
/** A bare 1, 2 or 3 while more than one card is waiting: it could mean any of them, so nothing is applied. */
export const AMBIGUOUS = 'Reply to the card you mean, or tap its button.';
export const NONE_WAITING = 'No card is waiting for an answer now.';
export const NOT_ON_CARD = 'That option is not on this card.';

// ---- which card a reply answers (pure; the queries below feed it) ----

/**
 * A message with buttons sent on this channel: its decision (null for a snapshot, which is information, not a
 * decision), the provider's id for the message, what was sent, and whether it still waits for an answer here.
 */
export interface SentCard {
  decisionId: string | null;
  providerMessageId: string | null;
  body: OutboundMessage;
  /** The decision is still open and nothing from the person on this channel has answered it yet. */
  awaiting: boolean;
}

export type ReplyTarget =
  | { kind: 'choose'; decisionId: string; optionId: string }
  | { kind: 'snap_link'; shipmentId: string; page: 'open' | 'review' }
  | { kind: 'intake_pick'; batchKey: string; shipmentId: string | null }
  | { kind: 'file' }
  | { kind: 'not_a_file' }
  | { kind: 'status'; reference: string }
  | { kind: 'ambiguous' }
  | { kind: 'none_waiting' }
  | { kind: 'not_on_card'; decisionId: string }
  | { kind: 'help' }
  | { kind: 'voice' };

/** What a button id means: a card's option, a snapshot's link, or nothing. */
function buttonTarget(id: string): ReplyTarget | null {
  const m = BUTTON_ID.exec(id);
  if (m) return { kind: 'choose', decisionId: m[1]!, optionId: m[2]! };
  const s = SNAP_ID.exec(id);
  if (s) return { kind: 'snap_link', shipmentId: s[1]!, page: s[2] as 'open' | 'review' };
  const i = INTAKE_ID.exec(id);
  return i ? { kind: 'intake_pick', batchKey: i[1]!, shipmentId: i[2] === 'later' ? null : i[2]! } : null;
}

const pickButton = (card: SentCard, n: number): ReplyTarget =>
  (card.body.type === 'card' ? buttonTarget(card.body.buttons[n - 1]?.id ?? '') : null)
  ?? (card.decisionId ? { kind: 'not_on_card', decisionId: card.decisionId } : { kind: 'help' });

/** The decisions still waiting for an answer on this channel. A snapshot has none, so it never holds back a card. */
export const awaitingIds = (cards: SentCard[]): string[] =>
  [...new Set(cards.filter((c) => c.awaiting && c.decisionId).map((c) => c.decisionId!))];

/**
 * Which card a message answers. A button carries its card. A reply that quotes one of the cards sent on this channel
 * answers that card and no other, open or not (a stale card then says who handled it). A bare 1, 2 or 3 with no quote
 * applies only when exactly one card is waiting here. `cards` are this channel's own sent messages with buttons, so a
 * quoted id from another channel never matches; a number quoting a message that is not one of them applies to no
 * card. A typed "MRS-4448" or "status MRS-4448" asks for the snapshot.
 */
export function resolveReply(content: InboundContent, replyTo: string | null, cards: SentCard[]): ReplyTarget {
  if (content.type === 'button') return buttonTarget(content.id) ?? { kind: 'help' };
  if (content.type === 'audio') return { kind: 'voice' };
  if (content.type === 'file') return { kind: 'file' };
  if (content.type !== 'text') return { kind: 'not_a_file' };
  const reference = statusRequest(content.text);
  if (reference) return { kind: 'status', reference };
  const n = /^\s*([1-3])\s*$/.exec(content.text)?.[1];
  if (!n) return { kind: 'help' };
  if (replyTo) {
    const quoted = cards.find((c) => c.providerMessageId === replyTo && c.body.type === 'card');
    return quoted ? pickButton(quoted, Number(n)) : { kind: 'ambiguous' };
  }
  const waiting = awaitingIds(cards);
  if (waiting.length === 0) return { kind: 'none_waiting' };
  if (waiting.length > 1) return { kind: 'ambiguous' };
  return pickButton(cards.find((c) => c.decisionId === waiting[0])!, Number(n));
}

/** One card at a time: the next card goes only when nothing sent on this channel is still waiting for an answer. */
export function nextCard<T extends { id: string }>(ranked: T[], delivered: Set<string>, awaiting: Iterable<string>): T | null {
  const wait = new Set(awaiting);
  if (ranked.some((c) => wait.has(c.id))) return null;
  return ranked.find((c) => !delivered.has(c.id)) ?? null;
}

const WHERE: Record<string, string> = { web: 'on the web', cockpit: 'on the web', whatsapp: 'on WhatsApp', whatsapp_sim: 'on WhatsApp', telegram: 'on Telegram' };

/**
 * What the chat says when the card a person answers is no longer open (rule 8): who handled it, where, and when, in
 * the person's own time zone; or that it expired or is no longer needed.
 */
export function handledText(
  card: Pick<Card, 'shipment_reference' | 'status' | 'chosen_via' | 'chosen_at'>,
  by: { name: string | null; self: boolean },
  timezone: string | null,
): string {
  const ref = card.shipment_reference;
  if (card.status === 'expired') return `${ref}: this card has expired. A fresh card follows if it still needs you.`;
  if (card.status === 'withdrawn') return `${ref}: this card is no longer needed. The problem changed or was fixed.`;
  const who = by.self ? ' by you' : by.name ? ` by ${by.name}` : '';
  const where = card.chosen_via ? ` ${WHERE[card.chosen_via] ?? 'on the web'}` : '';
  const when = card.chosen_at ? `, ${fmtDeadline(new Date(card.chosen_at), queries.validZone(timezone))}` : '';
  return `${ref}: already handled${who}${where}${when}.`;
}

/**
 * A card waits on a channel only while it is assigned to that channel's person: waitingCards delivers by assignee, so a
 * card reassigned since (a type question moved to the case owner, a new case owner) no longer holds back their next one.
 * The quoted message is found whoever it is assigned to now, so a reply to a moved card is told where it went.
 *
 * This channel's sent cards that still wait for an answer here, plus the message a reply quotes when it is ours and has
 * buttons (a card or a snapshot). Inside withTenant.
 */
async function sentCards(tx: Tx, channelId: string, replyTo: string | null): Promise<SentCard[]> {
  const rows = (await tx.query(
    `SELECT m.decision_id, m.provider_message_id, m.body, COALESCE(d.status = 'open' AND s.archived_at IS NULL
         AND d.assignee_user_id = (SELECT pc.user_id FROM person_channel pc WHERE pc.id = m.person_channel_id)
         AND NOT EXISTS (
         SELECT 1 FROM channel_message i WHERE i.person_channel_id = m.person_channel_id AND i.direction = 'in' AND i.decision_id = m.decision_id
       ), false) AS awaiting
     FROM channel_message m LEFT JOIN agent_decision d ON d.id = m.decision_id LEFT JOIN shipment s ON s.id = d.shipment_id
     WHERE m.person_channel_id = $1 AND m.direction = 'out' AND m.status = 'sent' AND m.body->>'type' = 'card'
       AND m.${SINCE_CLEARED}
       AND (m.provider_message_id = $2::text OR (d.status = 'open' AND s.archived_at IS NULL
         AND d.assignee_user_id = (SELECT pc.user_id FROM person_channel pc WHERE pc.id = m.person_channel_id)
         AND NOT EXISTS (
         SELECT 1 FROM channel_message i WHERE i.person_channel_id = m.person_channel_id AND i.direction = 'in' AND i.decision_id = m.decision_id)))
     ORDER BY m.created_at DESC, m.id DESC`, [channelId, replyTo])).rows;
  return rows.map((r) => ({ decisionId: (r.decision_id as string | null) ?? null, providerMessageId: r.provider_message_id as string | null, body: r.body as OutboundMessage, awaiting: !!r.awaiting }));
}


/** A tap on an open card now assigned to someone else: nothing is recorded; this says where it went. */
export const movedText = (reference: string, name: string | null) => `${reference}: this question has moved to ${name?.trim() || 'someone else'}.`;

/** Who an open card is assigned to now, by the name app_user stores. Inside the tenant (row-level security applies). */
async function assigneeOf(db: Deps['db'], tenantId: string, decisionId: string): Promise<{ userId: string | null; name: string | null }> {
  return withTenant(db, tenantId, async (tx) => {
    const r = (await tx.query(
      `SELECT d.assignee_user_id, u.display_name FROM agent_decision d LEFT JOIN app_user u ON u.id = d.assignee_user_id WHERE d.id = $1`, [decisionId])).rows[0];
    return { userId: (r?.assignee_user_id as string | null) ?? null, name: (r?.display_name as string | null) ?? null };
  });
}

function errorText(e: AgentError): string {
  if (e.code === 'expired') return 'This decision has expired. A fresh card follows if it still needs you.';
  if (e.code === 'closed') return 'This decision has already been made.';
  if (e.code === 'stale') return 'The message changed after this card was raised. Use the latest card.';
  if (e.code === 'not_found') return 'That decision is no longer here.';
  return e.message;
}

/** What applyChoice works through; the defaults use the database, unit tests pass their own. */
export interface ChoicePorts {
  choose: typeof chooseOption;
  /** The person's role and shipment scope, from their own app_user row (never from a request). */
  person(deps: Deps, tenantId: string, userId: string): Promise<{ role: Role; scope: Viewer['scope'] } | null>;
  effects: EffectPorts;
  raise(deps: Deps, tenantId: string, shipmentId: string, actor: string, now: Date, pictures: CardPictures | null): Promise<unknown>;
  markFalsePositive(deps: Deps, tenantId: string, findingId: string, actor: string, reason: string | undefined): Promise<unknown>;
  reviewField(deps: Deps, tenantId: string, documentId: string, decision: { path: string; value?: null }, actor: string): Promise<unknown>;
  /** Whether the document's shipment is visible to this person (row-level security under their viewer). */
  documentVisible(deps: Deps, tenantId: string, who: Viewer, documentId: string): Promise<boolean>;
  /** The web's own function behind POST documents/:id/type (audits document.type_set; reads the document again). */
  setType(deps: Deps, tenantId: string, documentId: string, docType: string, actor: string): Promise<unknown>;
  undo(deps: Deps, tenantId: string, decisionId: string, to: 'open' | 'withdrawn', actor: string, reason: string): Promise<unknown>;
}

export const dbChoicePorts: ChoicePorts = {
  choose: chooseOption,
  person: (deps, tenantId, userId) => withTenant(deps.db, tenantId, async (tx) => {
    const u = (await tx.query(`SELECT role, shipment_scope FROM app_user WHERE id = $1 AND status = 'active'`, [userId])).rows[0];
    return u ? { role: u.role as Role, scope: u.shipment_scope as Viewer['scope'] } : null;
  }),
  effects: dbPorts,
  raise: (deps, tenantId, shipmentId, actor, now, pictures) => raiseCards(deps.db, tenantId, shipmentId, actor, now, { pictures }),
  markFalsePositive: (deps, tenantId, findingId, actor, reason) => withoutViewer(() => setFindingState(deps, tenantId, findingId, 'false_positive', actor, reason)),
  reviewField: (deps, tenantId, documentId, decision, actor) => withoutViewer(() => submitFieldReview(deps, tenantId, documentId, [decision], actor)),
  documentVisible: (deps, tenantId, who, documentId) => viewer.run(who, () => withTenant(deps.db, tenantId, async (tx) =>
    !!(await tx.query(`SELECT 1 FROM document d JOIN shipment s ON s.id = d.shipment_id WHERE d.id = $1 AND s.deleted_at IS NULL`, [documentId])).rowCount)),
  // Permission and visibility are checked first (applyTypeChoice); the type itself is set tenant-wide, as the web's route does.
  setType: (deps, tenantId, documentId, docType, actor) => withoutViewer(() => setDocumentType(deps, tenantId, documentId, docType, actor)),
  undo: (deps, tenantId, decisionId, to, actor, reason) => withoutViewer(() => undoChoice(deps.db, tenantId, decisionId, to, actor, reason)),
};

/** What picking a type did: set (the document is read again), or refused with the card reopened or withdrawn. */
export type TypeOutcome = { typed: 'set'; reply: string; docType: string } | { typed: 'refused'; reply: string; card: 'reopened' | 'withdrawn' };

/**
 * The document-type question (CHAT4): the same function and permission (finding.resolve) as POST documents/:id/type,
 * after a visibility check on the document's shipment. The role comes from the person's own row. A choice that
 * cannot be carried out is undone, so the card is never left looking done.
 */
async function applyTypeChoice(deps: Deps, tenantId: string, card: Card, option: CardOption, input: { userId: string; actor: string; now: Date; pictures: CardPictures | null }, ports: ChoicePorts): Promise<TypeOutcome> {
  const ref = card.shipment_reference;
  const filename = typeCardFilename(card.question);
  const documentId = card.evidence.document_ids?.[0];
  const refuse = async (to: 'open' | 'withdrawn', reason: string, reply: string): Promise<TypeOutcome> => {
    await ports.undo(deps, tenantId, card.id, to, input.actor, reason);
    return { typed: 'refused', reply, card: to === 'open' ? 'reopened' : 'withdrawn' };
  };
  if (!documentId || !option.doc_type) return refuse('withdrawn', 'set_type: the card names no document or type', `${ref}: this card no longer applies. Nothing was changed.`);
  const who = await ports.person(deps, tenantId, input.userId);
  if (!who || !can({ kind: 'user', userId: input.userId, tenantId, role: who.role }, 'finding.resolve')) {
    return refuse('open', 'set_type refused: the role may not resolve problems (finding.resolve)', `${ref}: your role does not allow setting a document's type. The card stays open for someone who can.`);
  }
  if (!(await ports.documentVisible(deps, tenantId, { userId: input.userId, scope: who.scope }, documentId))) {
    return refuse('open', 'set_type refused: the document is not visible to this person', `${ref}: this shipment is not open to you. The card stays open for someone who can see it.`);
  }
  try {
    await ports.setType(deps, tenantId, documentId, option.doc_type, input.actor);
  } catch (e) {
    if (e instanceof ReviewError) return refuse('withdrawn', `set_type: ${e.message}`, `${ref}: “${filename}” is no longer here. Nothing was changed.`);
    await ports.undo(deps, tenantId, card.id, 'open', input.actor, `set_type failed: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
  await ports.raise(deps, tenantId, card.shipment_id, input.actor, input.now, input.pictures);
  return { typed: 'set', reply: typeSetReply(ref, filename, option.doc_type), docType: option.doc_type };
}

/**
 * Records a person's choice, then does what it means: "Not an error" marks the card's problems false positive with
 * the reason (a person's verdict, SPEC §8; never the agent's: D-05); a reading check confirms or removes the value as
 * Review does. Both raise the case's cards again. Accept (and record) then run the card's effect (effects.ts): the
 * corrected document replaces the old one. This is the one place Accept happens, for the chat and the web alike.
 *
 * The effect runs at most once per card: it runs only when this call recorded the choice, and chooseOption records a
 * card once (the row is locked and must be open), so a retried webhook or a double tap gets 'closed' and does nothing.
 * The caller has checked visibility; the role and scope the effect checks are read from the person's own row.
 */
export async function applyChoice(deps: Deps, tenantId: string, card: Card, input: {
  optionId: string; userId: string; via: Channel; contentHash?: string | null; reason?: string | null; actor: string; now: Date;
  /** The reading-check picture port, passed on whenever the case's cards are raised again. */
  pictures?: CardPictures | null;
}, ports: ChoicePorts = dbChoicePorts) {
  const pictures = input.pictures ?? null;
  const option = card.options.find((o) => o.id === input.optionId);
  const r = await ports.choose(deps.db, tenantId, {
    decisionId: card.id, optionId: input.optionId, userId: input.userId, via: input.via, contentHash: input.contentHash ?? null, reason: input.reason ?? null, now: input.now,
  });
  if (r.status === 'chosen' && option?.kind === 'dismiss') {
    for (const fid of r.findingIds) await ports.markFalsePositive(deps, tenantId, fid, input.actor, input.reason ?? undefined);
    await ports.raise(deps, tenantId, card.shipment_id, input.actor, input.now, pictures);
  }
  if (r.status === 'chosen' && option?.kind === 'confirm' && r.reading?.documentId && r.reading.path) {
    // "Not on document" removes the reading (value null), as Review does; "Reading is right" confirms it as read.
    const decision = r.reading.absent ? { path: r.reading.path, value: null } : { path: r.reading.path };
    await ports.reviewField(deps, tenantId, r.reading.documentId, decision, input.actor);
    await ports.raise(deps, tenantId, card.shipment_id, input.actor, input.now, pictures);
  }
  let effect: EffectOutcome = { effect: 'none' };
  if (r.status === 'chosen' && option && (option.kind === 'accept' || option.kind === 'record')) {
    const who = await ports.person(deps, tenantId, input.userId);
    // No active person: the effect refuses (a viewer role), so nothing is replaced and the card reopens.
    effect = await applyCardEffect(deps, tenantId, card, option, r, {
      userId: input.userId, role: who?.role ?? 'viewer', scope: who?.scope ?? 'assigned', via: input.via, now: input.now, pictures,
    }, ports.effects);
  }
  const typed = r.status === 'chosen' && option?.kind === 'set_type'
    ? await applyTypeChoice(deps, tenantId, card, option, { userId: input.userId, actor: input.actor, now: input.now, pictures }, ports) : null;
  return { ...r, effect, typed };
}

/** Sends one message and logs it in tx, sent or failed. A failed send is logged, never retried here. */
export async function sendOn(tx: Tx, ch: PersonChannelRow, channel: PersonChannel, msg: OutboundMessage, decisionId: string | null) {
  let providerMessageId: string | null = null;
  let error: string | null = null;
  try { providerMessageId = (await channel.send(ch.address, msg)).providerMessageId; } catch (e) { error = e instanceof Error ? e.message : String(e); }
  await recordOutbound(tx, ch, { msg, decisionId, providerMessageId, error });
  return !error;
}

/**
 * Sends the person the next card waiting for them, one at a time (rule 1): nothing goes while a card sent on this
 * channel still waits for an answer here; then the top-ranked card this channel has not carried yet. On WhatsApp,
 * outside the 24-hour window only the template goes (once a day at most); the card follows when the person replies.
 * Sends happen inside one transaction holding an advisory lock per channel, so two overlapping calls (a poll and a
 * webhook) never send the same card twice.
 */
export async function deliverWaiting(deps: Deps, tenantId: string, userId: string, channel: PersonChannel, opts: ChatOptions) {
  const now = opts.now ?? deps.now();
  let cards: Card[];
  try { cards = (await waitingCards(deps.db, tenantId, userId, now, 1000, { pictures: opts.pictures ?? null })).cards; } catch (e) {
    if (e instanceof AgentError && e.code === 'off') return { sent: 0 };
    throw e;
  }
  return withTenant(deps.db, tenantId, async (tx) => {
    const ch = await channelForUser(tx, userId, channel.kind);
    if (!ch) return { sent: 0 };
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat:${ch.id}`]);
    const delivered = await deliveredDecisions(tx, ch.id);
    const awaiting = awaitingIds(await sentCards(tx, ch.id, null));
    const next = nextCard(cards, delivered, awaiting);
    if (!next) return { sent: 0 };
    let sent = 0;
    if (ch.kind === 'whatsapp' && !insideWindow(ch.last_inbound_at, now)) {
      if (!opts.template) return { sent: 0 };
      const recent = (await tx.query(
        `SELECT 1 FROM channel_message WHERE person_channel_id = $1 AND direction = 'out' AND body->>'type' = 'template' AND created_at > $2 LIMIT 1`,
        [ch.id, new Date(now.getTime() - 24 * 3_600_000)])).rowCount;
      if (!recent && await sendOn(tx, ch, channel, { type: 'template', name: opts.template.name, language: opts.template.language, params: [String(cards.length)] }, null)) sent++;
      return { sent };
    }
    if (await sendOn(tx, ch, channel, cardMessage(next), next.id)) sent++;
    return { sent };
  });
}

/**
 * /clear from a person's chat: their card state starts over (a waiting card is sent again fresh, held files go to the
 * web's unfiled list) and the provider ids to delete from the chat come back. Null for an address that is not on the
 * allowlist, which gets no reply. Decisions already made are untouched.
 */
export async function clearChat(deps: Pick<Deps, 'db' | 'now'>, msg: Pick<InboundMessage, 'kind' | 'from'>, now: Date = deps.now()):
Promise<{ tenantId: string; userId: string; providerMessageIds: string[]; unfiled: number } | null> {
  const tenantId = await tenantForAddress(deps.db, msg.kind, msg.from);
  if (!tenantId) return null;
  return withTenant(deps.db, tenantId, async (tx) => {
    const ch = await reachableChannel(tx, msg.kind, msg.from);
    if (!ch) return null;
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat:${ch.id}`]);
    const r = await clearChannel(tx, ch, now);
    return { tenantId, userId: ch.user_id, ...r };
  });
}

type Outcome = { status: 'ignored'; reason: string } | { status: 'duplicate' } | { status: 'handled'; replies: number };

/**
 * One message from a person. Unknown or unverified senders are dropped without a reply (the allowlist); a message
 * Meta delivers twice is handled once. A reply goes to the card it names (resolveReply); after the reply, the next
 * waiting card is delivered.
 */
export async function handleInbound(deps: Deps, channel: PersonChannel, msg: InboundMessage, opts: ChatOptions): Promise<Outcome> {
  const now = opts.now ?? deps.now();
  const tenantId = await tenantForAddress(deps.db, msg.kind, msg.from);
  if (!tenantId) return { status: 'ignored', reason: 'unknown address' };

  const ctx = await withTenant(deps.db, tenantId, async (tx) => {
    const ch = await reachableChannel(tx, msg.kind, msg.from);
    if (!ch) return { skip: 'not on the allowlist' } as const;
    // Which card this answers, before it is logged: the inbound row carries that card, so it stops waiting here.
    const target = resolveReply(msg.content, msg.replyTo ?? null, msg.content.type === 'text' ? await sentCards(tx, ch.id, msg.replyTo ?? null) : []);
    const answers = target.kind === 'choose'
      && (await tx.query(`SELECT 1 FROM agent_decision WHERE id = $1`, [target.decisionId])).rowCount ? target.decisionId : null;
    const fresh = await recordInbound(tx, ch, { providerMessageId: msg.providerMessageId, body: msg.content, decisionId: answers, at: msg.at });
    if (!fresh) return { skip: 'duplicate' } as const;
    const u = (await tx.query(`SELECT role, shipment_scope, status, timezone FROM app_user WHERE id = $1`, [ch.user_id])).rows[0] as
      { role: Role; shipment_scope: 'all' | 'assigned'; status: string; timezone: string | null } | undefined;
    if (!u || u.status !== 'active') return { skip: 'person not active' } as const;
    if (!(await agentPrototypeOn(tx))) return { skip: 'agent prototype off' } as const;
    return { ch, user: u, target };
  });
  if ('skip' in ctx) return ctx.skip === 'duplicate' ? { status: 'duplicate' } : { status: 'ignored', reason: String(ctx.skip) };
  const { ch, user } = ctx;
  const actor = `user:${ch.user_id}`;

  const choose = async (decisionId: string, optionId: string): Promise<OutboundMessage | string> => viewer.run({ userId: ch.user_id, scope: user.shipment_scope }, async () => {
    try {
      const card = await getCard(deps.db, tenantId, decisionId, now); // invisible to this person: not_found
      if (card.status !== 'open') {
        return handledText(card, { name: card.chosen_by_name, self: !!card.chosen_by && card.chosen_by === ch.user_id }, user.timezone);
      }
      // Moved to someone else since it was sent here: answered with where it went, and nothing is recorded.
      const assignee = await assigneeOf(deps.db, tenantId, card.id);
      if (assignee.userId && assignee.userId !== ch.user_id) return movedText(card.shipment_reference, assignee.name);
      const option = card.options.find((o) => o.id === optionId);
      if (!option) return NOT_ON_CARD;
      if (option.kind === 'confirm' && !can({ kind: 'user', userId: ch.user_id, tenantId, role: user.role }, 'finding.resolve')) return 'Your role does not allow this.';
      if (option.kind === 'set_type' && !can({ kind: 'user', userId: ch.user_id, tenantId, role: user.role }, 'finding.resolve')) {
        return `${card.shipment_reference}: your role does not allow setting a document's type. The card stays open for someone who can.`;
      }
      if (option.kind === 'accept') {
        const refused = acceptRefusal(card, { userId: ch.user_id, role: user.role }, tenantId);
        if (refused) return refused; // nothing recorded, nothing replaced
      }
      const r = await applyChoice(deps, tenantId, card, { optionId, userId: ch.user_id, via: viaFor(ch), actor, now, pictures: opts.pictures ?? null });
      // Other on the type question: the document on the web, as a link button.
      if (option.kind === 'open' && card.subject_key.startsWith(TYPE_SUBJECT) && card.evidence.document_ids?.[0]) {
        return typeOtherLink(card.shipment_reference, typeCardFilename(card.question), card.evidence.document_ids[0], opts.webOrigin);
      }
      return replyFor(card, option, r, opts.webOrigin);
    } catch (e) {
      if (e instanceof AgentError) return errorText(e);
      throw e;
    }
  });

  // The snapshot and its links, under the person's own visibility: a shipment they may not see reads as no shipment.
  const asViewer = <T>(fn: () => Promise<T>) => viewer.run({ userId: ch.user_id, scope: user.shipment_scope }, fn);
  const shipmentNamed = (reference: string) => asViewer(() => withTenant(deps.db, tenantId, async (tx) =>
    (await tx.query(`SELECT id FROM shipment WHERE upper(reference) = $1 AND deleted_at IS NULL`, [reference])).rows[0]?.id as string | undefined));
  const status = async (reference: string): Promise<OutboundMessage> => {
    const id = await shipmentNamed(reference);
    const data = id ? await asViewer(() => snapshotData(deps.db, tenantId, id)) : null;
    return data ? snapshotMessage(data) : { type: 'text', text: noShipment(reference) };
  };
  const snapReply = async (shipmentId: string, page: 'open' | 'review'): Promise<OutboundMessage> => {
    const ref = await asViewer(() => withTenant(deps.db, tenantId, async (tx) =>
      (await tx.query(`SELECT reference FROM shipment WHERE id = $1 AND deleted_at IS NULL`, [shipmentId])).rows[0]?.reference as string | undefined));
    return ref ? snapLink(ref, shipmentId, page, opts.webOrigin) : { type: 'text', text: 'That shipment is no longer here.' };
  };

  const t = ctx.target;
  const who: IntakeWho = { tenantId, ch, userId: ch.user_id, scope: user.shipment_scope };
  const text = (s: string): OutboundMessage => ({ type: 'text', text: s });

  // A forwarded file is held; its batch is acknowledged once it has been quiet (settleChatBatch), not per file.
  if (t.kind === 'file' && msg.content.type === 'file') {
    const r = await receiveFile(deps, who, { providerMessageId: msg.providerMessageId, at: msg.at, content: msg.content }, { media: opts.media, now });
    if (r.reply) await withTenant(deps.db, tenantId, (tx) => sendOn(tx, ch, channel, r.reply!, null));
    if (r.batchKey) {
      const quiet = opts.batchQuietMs ?? BATCH_QUIET_MS;
      const schedule = opts.schedule ?? ((run, ms) => { setTimeout(run, ms).unref?.(); });
      const batchKey = r.batchKey;
      schedule(() => {
        settleChatBatch(deps, channel, who, batchKey, { ...opts, now: undefined })
          .catch((e) => console.error(`chat: batch ${batchKey} not acknowledged: ${e instanceof Error ? e.message : String(e)}`));
      }, quiet + 50);
    }
    return { status: 'handled', replies: r.reply ? 1 : 0 };
  }

  // A reference typed while forwarded files wait: it files them (the caption's job), rather than asking for a snapshot.
  const forBatch = t.kind === 'status' ? await openBatch(deps, who, now) : null;
  const chosen = async (decisionId: string, optionId: string) => { const m = await choose(decisionId, optionId); return typeof m === 'string' ? text(m) : m; };
  const replies: OutboundMessage[] = t.kind === 'choose' ? [await chosen(t.decisionId, t.optionId)]
    : t.kind === 'status' && forBatch?.phase === 'unacked' ? await settleBatch(deps, who, forBatch.batchKey, { now, quietMs: opts.batchQuietMs, typedRef: t.reference })
      : t.kind === 'status' && forBatch?.phase === 'list' ? await decideBatch(deps, who, forBatch.batchKey, { reference: t.reference }, { now, webOrigin: opts.webOrigin })
        : t.kind === 'status' ? [await status(t.reference)]
          : t.kind === 'snap_link' ? [await snapReply(t.shipmentId, t.page)]
            : t.kind === 'intake_pick' ? await decideBatch(deps, who, t.batchKey, t.shipmentId ? { shipmentId: t.shipmentId } : 'later', { now, webOrigin: opts.webOrigin })
              : [text(t.kind === 'ambiguous' ? AMBIGUOUS
                : t.kind === 'none_waiting' ? NONE_WAITING
                  : t.kind === 'not_on_card' ? NOT_ON_CARD
                    : t.kind === 'voice' ? VOICE
                      : t.kind === 'not_a_file' ? NOT_A_FILE
                        : HELP)];

  await withTenant(deps.db, tenantId, async (tx) => { for (const m of replies) await sendOn(tx, ch, channel, m, null); });
  await deliverWaiting(deps, tenantId, ch.user_id, channel, { ...opts, now });
  return { status: 'handled', replies: replies.length };
}

/**
 * Acknowledges a quiet batch of forwarded files and sends what it says (one message per batch, plus one short line
 * for a file that joined it later). Called by the timer handleInbound starts, and by the worker's loop as a backstop.
 */
export async function settleChatBatch(deps: Deps, channel: PersonChannel, who: IntakeWho, batchKey: string, opts: Omit<ChatOptions, 'webOrigin'> & { webOrigin?: string }) {
  const out = await settleBatch(deps, who, batchKey, { now: opts.now ?? deps.now(), quietMs: opts.batchQuietMs });
  if (out.length) await withTenant(deps.db, who.tenantId, async (tx) => { for (const m of out) await sendOn(tx, who.ch, channel, m, null); });
  return { sent: out.length };
}

/** What the chat says after a choice: the link to the signed-in page, or what was recorded. */
export function replyFor(
  card: Card, option: CardOption, r: { status: 'open' | 'chosen'; next: string; reading?: { absent: boolean } | null; effect?: EffectOutcome; typed?: TypeOutcome | null }, webOrigin: string,
): string {
  const ref = card.shipment_reference;
  // The type question's own line: set, or refused.
  if (r.typed) return r.typed.reply;
  // Accept's own line: replaced, refused (the card reopened or withdrawn) or already decided elsewhere.
  if (r.effect && r.effect.effect !== 'none') return r.effect.reply;
  if (r.next === 'confirm') return `${ref}: check the message, then send it here: ${link(webOrigin, `/decisions/confirm/${card.id}`)}`;
  if (r.next === 'reason') return `${ref}: say why it is not an error here: ${link(webOrigin, `/decisions/not-an-error/${card.id}`)}`;
  if (r.next === 'open') return `${ref}: open it here: ${link(webOrigin, option.href ?? `/shipments/${card.shipment_id}`)}`;
  if (option.kind === 'confirm') return `${ref}: ${r.reading?.absent ? 'noted as not on the document' : 'reading confirmed'}.`;
  // "Not now" on a corrected document: it stays on the web; nothing is chased.
  if (option.kind === 'record' && card.evidence.proposal_id) return laterReply(card);
  if (option.kind === 'record') return `${ref}: waiting on them. This comes back in ${CALL_BACK_HOURS} hours if it is still open.`;
  return `${ref}: noted.`;
}
