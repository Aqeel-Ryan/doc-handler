/**
 * The chat's push loop (WHATSAPP-PLAN CHAT5). On real WhatsApp nothing reaches a person until they write, so the worker
 * runs this every few seconds, for every company with the agent prototype on and every person's reachable chat:
 *
 *   1. a batch of forwarded files whose in-process timer was lost is acknowledged (CHAT2's backstop);
 *   2. once a filed batch's documents are all read, its snapshot goes to the person who forwarded it, after one line
 *      for each photo too dark to read;
 *   3. the next waiting card goes (deliverWaiting: one at a time; the template outside the 24-hour window);
 *   4. a labelled reply from a party becomes a one-line notice to the case owner.
 *
 * Every send is once only: it runs in one transaction that holds the chat's advisory lock and writes its marker
 * (chat.batch_snapshot, chat.reply_notified), so a restart never repeats a message. A snapshot or notice goes only
 * inside the 24-hour window; one still waiting 24 hours later is dropped with the marker 'expired' (the web shows it all).
 *
 * Nothing here sends to anyone outside the company: the only sends are to the person's own chat, through the
 * PersonChannel port. No mail, no outbound message (D-35; eval's no-auto-send check covers this file).
 */
import { insideWindow, latestIntake, batchFiles, type OutboundMessage, type PersonChannel, type PersonChannelRow, type ChannelKind } from '@marsa/channels';
import { viewer, withoutTenant, withTenant, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { docLabel, type CardPictures } from './build.ts';
import { deliverWaiting, sendOn, settleChatBatch, type ChatOptions } from './chat.ts';
import { agentPrototypeOn, replyNoticeFor } from './cockpit.ts';
import { BATCH_QUIET_MS, type IntakeWho } from './intake.ts';
import { snapshotData, snapshotMessage } from './snapshot.ts';

/** A snapshot or a notice that could not go inside the window for this long is dropped (marker 'expired'). */
export const PUSH_EXPIRY_MS = 24 * 3_600_000;
/** How far back the loop looks for batches and labelled replies. */
const LOOKBACK_MS = 2 * PUSH_EXPIRY_MS;

// ───────────────────────── pure ─────────────────────────

/** A batch's filed documents are all read when none is still waiting to be read. */
export const allRead = (docs: { status: string }[]) => docs.length > 0 && docs.every((d) => d.status !== 'received' && d.status !== 'extracting');

/**
 * Whether a once-only message goes now: 'send' inside the window; 'wait' outside it (or not ready); 'expire' once it has
 * waited PUSH_EXPIRY_MS since it became due; 'done' when its marker exists.
 */
export function pushDecision(s: { done: boolean; ready: boolean; window: boolean; since: Date; now: Date }): 'send' | 'wait' | 'expire' | 'done' {
  if (s.done) return 'done';
  if (s.now.getTime() - s.since.getTime() >= PUSH_EXPIRY_MS) return 'expire';
  if (!s.ready || !s.window) return 'wait';
  return 'send';
}

/** Free-form messages: only WhatsApp holds them to 24 hours after the person's last message. The simulator and Telegram have no window. */
export const windowOpen = (ch: Pick<PersonChannelRow, 'kind' | 'last_inbound_at'>, now: Date) => ch.kind !== 'whatsapp' || insideWindow(ch.last_inbound_at, now);

export interface ReadDoc { documentId: string; docType: string | null; filename: string; mimeType: string | null; status: string; noText: boolean }

/**
 * The line for each forwarded photo whose reading found almost no text (extraction's ocr_no_text): reference first.
 *   "MRS-4448 · Photo of the delivery order is too dark to read. Send a clearer photo or a PDF."
 */
export function darkPhotoLines(reference: string, docs: ReadDoc[]): string[] {
  return docs.filter((d) => d.noText && (d.mimeType ?? '').startsWith('image/')).map((d) =>
    `${reference} · ${d.docType ? `Photo of the ${docLabel(d.docType)}` : `Photo “${d.filename}”`} is too dark to read. Send a clearer photo or a PDF.`);
}

/**
 * The notice for one message.reply_labelled entry, and whose case it is: corrections' replyNoticeFor (CORR4) by
 * default, the words fixed in code per label. The audit entry never carries the reply's body or an address.
 */
export type ReplyNoticeFn = (tx: Tx, shipmentId: string, data: { finding_id?: string | null; party_role?: string | null; label?: string }) =>
  Promise<{ text: string; ownerUserId: string } | null>;

/** What the loop sends through: one adapter per kind; null skips that kind. */
export type PushAdapters = Partial<Record<ChannelKind, PersonChannel | null>>;

export interface PushOptions extends Omit<ChatOptions, 'now'> {
  now?: Date;
  pictures?: CardPictures | null;
  /** The notice for a labelled reply: corrections' replyNoticeFor by default; null sends none. */
  replyNotice?: ReplyNoticeFn | null;
}

// ───────────────────────── markers ─────────────────────────

const hasMarker = async (tx: Tx, action: string, entity: string, entityId: string) =>
  !!(await tx.query(`SELECT 1 FROM audit_entry WHERE action = $1 AND entity = $2 AND entity_id = $3 LIMIT 1`, [action, entity, entityId])).rowCount;

const lockChat = (tx: Tx, ch: PersonChannelRow) => tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat:${ch.id}`]);

/** Sends messages once: under the chat's lock, only if the marker is missing, and writes the marker with them. */
async function sendOnce(deps: Deps, tenantId: string, ch: PersonChannelRow, channel: PersonChannel, marker: { action: string; entity: string; entityId: string },
  decision: 'send' | 'expire', msgs: OutboundMessage[], data: Record<string, unknown>) {
  return withTenant(deps.db, tenantId, async (tx) => {
    await lockChat(tx, ch);
    if (await hasMarker(tx, marker.action, marker.entity, marker.entityId)) return 0;
    let sent = 0;
    if (decision === 'send') for (const m of msgs) if (await sendOn(tx, ch, channel, m, null)) sent++;
    await audit(tx, { actor: 'system:chat-push', action: marker.action, entity: marker.entity, entityId: marker.entityId,
      data: { ...data, status: decision === 'send' ? 'sent' : 'expired', channel_id: ch.id } });
    return sent;
  });
}

// ───────────────────────── one chat ─────────────────────────

interface ChatRow extends PersonChannelRow { scope: 'all' | 'assigned' }

/** 1. The batch whose in-process timer was lost: acknowledged once quiet (settleBatch does nothing if it already was). */
async function settleBackstop(deps: Deps, who: IntakeWho, channel: PersonChannel, opts: PushOptions, now: Date) {
  const last = await withTenant(deps.db, who.tenantId, (tx) => latestIntake(tx, who.ch.id));
  if (!last || now.getTime() - new Date(last.received_at).getTime() < (opts.batchQuietMs ?? BATCH_QUIET_MS)) return 0;
  return (await settleChatBatch(deps, channel, who, last.batch_key, { ...opts, now })).sent;
}

/** 2. Snapshots for this person's filed batches whose documents are all read. */
async function snapshots(deps: Deps, who: IntakeWho, channel: PersonChannel, now: Date) {
  const acks = await withTenant(deps.db, who.tenantId, async (tx) => (await tx.query(
    `SELECT DISTINCT ON (entity_id) entity_id AS batch_key, at, data->>'shipment_id' AS shipment_id FROM audit_entry
     WHERE action IN ('chat.batch_acknowledged', 'chat.batch_decided') AND entity = 'chat_batch' AND actor = $1 AND at > $2 AND data->>'shipment_id' IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM audit_entry m WHERE m.action = 'chat.batch_snapshot' AND m.entity = 'chat_batch' AND m.entity_id = audit_entry.entity_id)
     ORDER BY entity_id, at`, [`user:${who.userId}`, new Date(now.getTime() - LOOKBACK_MS)])).rows as { batch_key: string; at: Date; shipment_id: string }[]);
  let sent = 0;
  for (const a of acks) {
    const docs = await withTenant(deps.db, who.tenantId, async (tx) => {
      const files = (await batchFiles(tx, who.ch.id, a.batch_key)).filter((f) => f.state === 'filed' && f.document_id);
      if (!files.length) return null; // another person's chat, or nothing filed
      return (await tx.query(
        `SELECT d.id, d.doc_type, d.status, v.filename, v.mime_type,
                EXISTS (SELECT 1 FROM review_task t WHERE t.document_id = d.id AND t.state = 'open' AND t.reason->>'reason' = 'ocr_no_text') AS no_text
         FROM document d JOIN LATERAL (SELECT filename, mime_type FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
         WHERE d.id = ANY($1)`, [files.map((f) => f.document_id)])).rows.map((r): ReadDoc => ({
        documentId: r.id, docType: r.doc_type, filename: r.filename, mimeType: r.mime_type, status: r.status, noText: !!r.no_text,
      }));
    });
    if (!docs) continue;
    const decision = pushDecision({ done: false, ready: allRead(docs), window: windowOpen(who.ch, now), since: new Date(a.at), now });
    if (decision === 'wait' || decision === 'done') continue;
    // The snapshot under the person's own visibility: a shipment they can no longer see gets nothing.
    const data = decision === 'send' ? await viewer.run({ userId: who.userId, scope: who.scope }, () => snapshotData(deps.db, who.tenantId, a.shipment_id)) : null;
    const msgs: OutboundMessage[] = data
      ? [...darkPhotoLines(data.reference, docs).map((text): OutboundMessage => ({ type: 'text', text })), snapshotMessage(data)] : [];
    sent += await sendOnce(deps, who.tenantId, who.ch, channel, { action: 'chat.batch_snapshot', entity: 'chat_batch', entityId: a.batch_key },
      data ? decision : 'expire', msgs, { shipment_id: a.shipment_id });
  }
  return sent;
}

/** 4. Labelled replies on the shipments this person owns, as one-line notices: once per audit entry, inside the window. */
async function replyNotices(deps: Deps, who: IntakeWho, channel: PersonChannel, notice: ReplyNoticeFn, now: Date) {
  const rows = await withTenant(deps.db, who.tenantId, async (tx) => (await tx.query(
    `SELECT a.id::text AS audit_id, a.at, a.entity_id AS shipment_id, a.data
     FROM audit_entry a JOIN agent_case c ON c.shipment_id::text = a.entity_id
     WHERE a.action = 'message.reply_labelled' AND a.entity = 'shipment' AND a.at > $2 AND c.owner_user_id = $1
       AND NOT EXISTS (SELECT 1 FROM audit_entry m WHERE m.action = 'chat.reply_notified' AND m.entity = 'audit_entry' AND m.entity_id = a.id::text)
     ORDER BY a.at, a.id`, [who.userId, new Date(now.getTime() - LOOKBACK_MS)])).rows as { audit_id: string; at: Date; shipment_id: string; data: Record<string, unknown> }[]);
  let sent = 0;
  for (const r of rows) {
    const n = await withTenant(deps.db, who.tenantId, (tx) => notice(tx, r.shipment_id, r.data as Parameters<ReplyNoticeFn>[2]));
    if (n && n.ownerUserId !== who.userId) continue; // the case changed hands: its owner's chat sends it
    const decision = n ? pushDecision({ done: false, ready: true, window: windowOpen(who.ch, now), since: new Date(r.at), now }) : 'expire';
    if (decision === 'wait' || decision === 'done') continue;
    sent += await sendOnce(deps, who.tenantId, who.ch, channel, { action: 'chat.reply_notified', entity: 'audit_entry', entityId: r.audit_id },
      decision, n ? [{ type: 'text', text: n.text }] : [], { shipment_id: r.shipment_id, label: (r.data.label as string | undefined) ?? null });
  }
  return sent;
}

/** One person's chat: backstop, snapshots, the next card, notices. Errors stay with this chat. */
export async function pushChat(deps: Deps, tenantId: string, ch: ChatRow, channel: PersonChannel, opts: PushOptions) {
  const now = opts.now ?? deps.now();
  const who: IntakeWho = { tenantId, ch, userId: ch.user_id, scope: ch.scope };
  const settled = await settleBackstop(deps, who, channel, opts, now);
  const snaps = await snapshots(deps, who, channel, now);
  const cards = (await deliverWaiting(deps, tenantId, ch.user_id, channel, { ...opts, now })).sent;
  const notice = opts.replyNotice === undefined ? replyNoticeFor : opts.replyNotice;
  const notices = notice ? await replyNotices(deps, who, channel, notice, now) : 0;
  return { settled, snapshots: snaps, cards, notices };
}

/** Every company with the prototype on, every reachable chat of an active person whose kind has an adapter. */
export async function pushEverywhere(deps: Deps, adapters: PushAdapters, opts: PushOptions): Promise<string[]> {
  const kinds = (Object.keys(adapters) as ChannelKind[]).filter((k) => adapters[k]);
  if (!kinds.length) return [];
  const tenants = await withoutTenant(deps.db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory`)).rows.map((r) => r.tenant_id as string));
  const out: string[] = [];
  for (const t of tenants) {
    const chats = await withTenant(deps.db, t, async (tx) => {
      if (!(await agentPrototypeOn(tx))) return [];
      return (await tx.query(
        `SELECT p.id, p.user_id, p.kind, p.address, p.verified_at, p.opted_in_at, p.last_inbound_at, u.shipment_scope AS scope
         FROM person_channel p JOIN app_user u ON u.id = p.user_id
         WHERE p.verified_at IS NOT NULL AND p.opted_in_at IS NOT NULL AND u.status = 'active' AND p.kind = ANY($1)`, [kinds])).rows as ChatRow[];
    });
    for (const ch of chats) {
      try {
        const r = await pushChat(deps, t, ch, adapters[ch.kind]!, opts);
        const did = Object.entries(r).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`);
        if (did.length) out.push(`${ch.kind} ${ch.id}: ${did.join(', ')}`);
      } catch (e) {
        out.push(`${ch.kind} ${ch.id}: failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return out;
}
