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
  channelForUser, deliveredDecisions, insideWindow, lastCardSent, reachableChannel, recordInbound, recordOutbound, tenantForAddress,
  type InboundMessage, type OutboundMessage, type PersonChannel, type PersonChannelRow,
} from '@marsa/channels';
import { viewer, withoutViewer, withTenant, type Tx } from '@marsa/db';
import { setFindingState, submitFieldReview, type Deps } from '@marsa/module-consistency';
import { CALL_BACK_HOURS } from './build.ts';
import type { CardOption } from './cards.ts';
import { AgentError, agentPrototypeOn, chooseOption, getCard, raiseCards, waitingCards, type Card, type Channel } from './cockpit.ts';

export interface ChatOptions {
  /** Where the signed-in pages live, e.g. https://marsa.example. Links in replies start here. */
  webOrigin: string;
  /** WhatsApp's pre-approved template for outside the 24-hour window; null sends nothing there. */
  template?: { name: string; language: string } | null;
  now?: Date;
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
  };
}

const viaFor = (ch: PersonChannelRow): Channel => (ch.kind === 'whatsapp' ? 'whatsapp' : 'whatsapp_sim');
const link = (origin: string, path: string) => (/^https?:\/\//.test(path) ? path : `${origin.replace(/\/$/, '')}${path}`);

const HELP = 'Tap an option on a card, or reply 1, 2 or 3 for the latest card. Questions in your own words are not answered yet.';
const VOICE = 'Voice notes are not read yet. Tap an option on the card instead.';

function errorText(e: AgentError): string {
  if (e.code === 'expired') return 'This decision has expired. A fresh card follows if it still needs you.';
  if (e.code === 'closed') return 'This decision has already been made.';
  if (e.code === 'stale') return 'The message changed after this card was raised. Use the latest card.';
  if (e.code === 'not_found') return 'That decision is no longer here.';
  return e.message;
}

/**
 * Records a person's choice, then does what it means: "Not an error" marks the card's problems false positive with
 * the reason (a person's verdict, SPEC §8; never the agent's: D-05); a reading check confirms or removes the value as
 * Review does. Both raise the case's cards again. The caller has checked visibility and permission.
 */
export async function applyChoice(deps: Deps, tenantId: string, card: Card, input: {
  optionId: string; userId: string; via: Channel; contentHash?: string | null; reason?: string | null; actor: string; now: Date;
}) {
  const option = card.options.find((o) => o.id === input.optionId);
  const r = await chooseOption(deps.db, tenantId, {
    decisionId: card.id, optionId: input.optionId, userId: input.userId, via: input.via, contentHash: input.contentHash ?? null, reason: input.reason ?? null, now: input.now,
  });
  if (r.status === 'chosen' && option?.kind === 'dismiss') {
    for (const fid of r.findingIds) await withoutViewer(() => setFindingState(deps, tenantId, fid, 'false_positive', input.actor, input.reason ?? undefined));
    await raiseCards(deps.db, tenantId, card.shipment_id, input.actor, input.now);
  }
  if (r.status === 'chosen' && option?.kind === 'confirm' && r.reading?.documentId && r.reading.path) {
    // "Not on document" removes the reading (value null), as Review does; "Reading is right" confirms it as read.
    const decision = r.reading.absent ? { path: r.reading.path, value: null } : { path: r.reading.path };
    await withoutViewer(() => submitFieldReview(deps, tenantId, r.reading!.documentId, [decision], input.actor));
    await raiseCards(deps.db, tenantId, card.shipment_id, input.actor, input.now);
  }
  return r;
}

/** Sends one message and logs it in tx, sent or failed. A failed send is logged, never retried here. */
async function sendOn(tx: Tx, ch: PersonChannelRow, channel: PersonChannel, msg: OutboundMessage, decisionId: string | null) {
  let providerMessageId: string | null = null;
  let error: string | null = null;
  try { providerMessageId = (await channel.send(ch.address, msg)).providerMessageId; } catch (e) { error = e instanceof Error ? e.message : String(e); }
  await recordOutbound(tx, ch, { msg, decisionId, providerMessageId, error });
  return !error;
}

/**
 * Sends the person the cards waiting for them that this channel has not carried yet. On WhatsApp, outside the
 * 24-hour window only the template goes (once a day at most); the cards follow when the person replies.
 * Sends happen inside one transaction holding an advisory lock per channel, so two overlapping calls (a poll and a
 * webhook) never send the same card twice.
 */
export async function deliverWaiting(deps: Deps, tenantId: string, userId: string, channel: PersonChannel, opts: ChatOptions) {
  const now = opts.now ?? deps.now();
  let cards: Card[];
  try { cards = (await waitingCards(deps.db, tenantId, userId, now)).cards; } catch (e) {
    if (e instanceof AgentError && e.code === 'off') return { sent: 0 };
    throw e;
  }
  return withTenant(deps.db, tenantId, async (tx) => {
    const ch = await channelForUser(tx, userId, channel.kind);
    if (!ch) return { sent: 0 };
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat:${ch.id}`]);
    const delivered = await deliveredDecisions(tx, ch.id);
    const fresh = cards.filter((c) => !delivered.has(c.id));
    if (!fresh.length) return { sent: 0 };
    let sent = 0;
    if (ch.kind === 'whatsapp' && !insideWindow(ch.last_inbound_at, now)) {
      if (!opts.template) return { sent: 0 };
      const recent = (await tx.query(
        `SELECT 1 FROM channel_message WHERE person_channel_id = $1 AND direction = 'out' AND body->>'type' = 'template' AND created_at > $2 LIMIT 1`,
        [ch.id, new Date(now.getTime() - 24 * 3_600_000)])).rowCount;
      if (!recent && await sendOn(tx, ch, channel, { type: 'template', name: opts.template.name, language: opts.template.language, params: [String(cards.length)] }, null)) sent++;
      return { sent };
    }
    for (const card of fresh) if (await sendOn(tx, ch, channel, cardMessage(card), card.id)) sent++;
    return { sent };
  });
}

type Outcome = { status: 'ignored'; reason: string } | { status: 'duplicate' } | { status: 'handled'; replies: number };

/**
 * One message from a person. Unknown or unverified senders are dropped without a reply (the allowlist); a message
 * Meta delivers twice is handled once. After the reply, any cards still waiting are delivered.
 */
export async function handleInbound(deps: Deps, channel: PersonChannel, msg: InboundMessage, opts: ChatOptions): Promise<Outcome> {
  const now = opts.now ?? deps.now();
  const tenantId = await tenantForAddress(deps.db, msg.kind, msg.from);
  if (!tenantId) return { status: 'ignored', reason: 'unknown address' };

  const ctx = await withTenant(deps.db, tenantId, async (tx) => {
    const ch = await reachableChannel(tx, msg.kind, msg.from);
    if (!ch) return { skip: 'not on the allowlist' } as const;
    const fresh = await recordInbound(tx, ch, { providerMessageId: msg.providerMessageId, body: msg.content, at: msg.at });
    if (!fresh) return { skip: 'duplicate' } as const;
    const u = (await tx.query(`SELECT role, shipment_scope, status FROM app_user WHERE id = $1`, [ch.user_id])).rows[0] as { role: Role; shipment_scope: 'all' | 'assigned'; status: string } | undefined;
    if (!u || u.status !== 'active') return { skip: 'person not active' } as const;
    if (!(await agentPrototypeOn(tx))) return { skip: 'agent prototype off' } as const;
    return { ch, user: u, lastCard: msg.content.type === 'text' ? await lastCardSent(tx, ch.id) : null };
  });
  if ('skip' in ctx) return ctx.skip === 'duplicate' ? { status: 'duplicate' } : { status: 'ignored', reason: String(ctx.skip) };
  const { ch, user } = ctx;
  const actor = `user:${ch.user_id}`;

  const choose = async (decisionId: string, optionId: string): Promise<string> => viewer.run({ userId: ch.user_id, scope: user.shipment_scope }, async () => {
    try {
      const card = await getCard(deps.db, tenantId, decisionId, now); // invisible to this person: not_found
      const option = card.options.find((o) => o.id === optionId);
      if (!option) return 'That option is not on this card.';
      if (option.kind === 'confirm' && !can({ kind: 'user', userId: ch.user_id, tenantId, role: user.role }, 'finding.resolve')) return 'Your role does not allow this.';
      const r = await applyChoice(deps, tenantId, card, { optionId, userId: ch.user_id, via: viaFor(ch), actor, now });
      return replyFor(card, option, r, opts.webOrigin);
    } catch (e) {
      if (e instanceof AgentError) return errorText(e);
      throw e;
    }
  });

  let reply: string;
  const c = msg.content;
  if (c.type === 'button') {
    const m = BUTTON_ID.exec(c.id);
    reply = m ? await choose(m[1]!, m[2]!) : HELP;
  } else if (c.type === 'text') {
    const n = /^\s*([1-3])\s*$/.exec(c.text)?.[1];
    const last = ctx.lastCard?.body.type === 'card' ? ctx.lastCard.body : null;
    const picked = n && last ? BUTTON_ID.exec(last.buttons[Number(n) - 1]?.id ?? '') : null;
    reply = picked ? await choose(picked[1]!, picked[2]!) : HELP;
  } else if (c.type === 'audio') {
    reply = VOICE;
  } else {
    reply = HELP;
  }

  await withTenant(deps.db, tenantId, (tx) => sendOn(tx, ch, channel, { type: 'text', text: reply }, null));
  await deliverWaiting(deps, tenantId, ch.user_id, channel, { ...opts, now });
  return { status: 'handled', replies: 1 };
}

/** What the chat says after a choice: the link to the signed-in page, or what was recorded. */
export function replyFor(card: Card, option: CardOption, r: { status: 'open' | 'chosen'; next: string; reading?: { absent: boolean } | null }, webOrigin: string): string {
  const ref = card.shipment_reference;
  if (r.next === 'confirm') return `${ref}: check the message, then send it here: ${link(webOrigin, `/decisions/confirm/${card.id}`)}`;
  if (r.next === 'reason') return `${ref}: say why it is not an error here: ${link(webOrigin, `/decisions/not-an-error/${card.id}`)}`;
  if (r.next === 'open') return `${ref}: open it here: ${link(webOrigin, option.href ?? `/shipments/${card.shipment_id}`)}`;
  if (option.kind === 'confirm') return `${ref}: ${r.reading?.absent ? 'noted as not on the document' : 'reading confirmed'}.`;
  if (option.kind === 'record') return `${ref}: waiting on them. This comes back in ${CALL_BACK_HOURS} hours if it is still open.`;
  return `${ref}: noted.`;
}
