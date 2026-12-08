import type { Tx } from '@spot/db';
import { rfqVisibleSql, viewerWorks, type Viewer } from '@spot/kernel';
import { maskedNumber, openWa, waBind } from './keys.ts';
import { MEDIA_KINDS, NOT_FOR_US_UNDO_HOURS, windowOf, wroteAfterStop, optInStands, type WindowState } from './rules.ts';

/**
 * The chats as the inbox shows them (decisions 30, 12 and 13; WHATSAPP-RECONCILE 4.3 step 4). ONE list with the mail: an RFQ chat is one row per RFQ (its messages), carrying the RFQ for the tag and the
 * right pane; the messages of a number that joined no RFQ are ONE ordinary row, shown as they are (no tag, no card, no alert). A chat the rules were unsure of carries the Possible RFQ mark.
 * WHO SEES WHAT (decision 12; the plan's Q10 default, REVIEW-LATER 4.2): an RFQ chat exactly as its RFQ (rfqVisibleSql); an ordinary chat every person who works RFQs (a coordinator, an Owner marked also a
 * coordinator), like the common mailbox; a Manager, a plain Owner and the Admin none (a Manager never reads an RFQ's mail, and a chat is the customer's mail: W3 review 4.3). Reading a chat changes nothing on Meta (no read receipt: decisions 5 and 31).
 */
export interface ChatRow {
  /** party id, then the RFQ id or "none" */
  key: string; partyId: string;
  rfq: { id: string; reference: string; status: string } | null;
  /** The contact a person confirmed, else the WhatsApp profile name, else the last four digits. */
  name: string; customer: string | null;
  preview: string; lastKind: string; lastDirection: 'in' | 'out'; at: string; messages: number;
  possible: boolean; dismissed: { by: string; at: string; canUndo: boolean } | null;
  stopped: boolean;
}
export interface ChatMessage {
  id: string; direction: 'in' | 'out'; kind: string; text: string | null; at: string; status: string; error: string | null;
  sentBy: string | null; template: string | null; buttonTitle: string | null;
  /** A photo, document or voice note: kept sealed once it passed the malware scan (the owner's ruling, 8 Dec 2026). `kind` is what the BYTES are; a file not kept says why. */
  media: { id: string | null; status: string; kind: string; size: number | null; reason: string | null } | null;
  revoked: boolean; edited: boolean; answer: 'accept' | 'ask' | null;
}
export interface ChatThread {
  party: { id: string; name: string; number: string | null; contact: { id: string; name: string | null; customer: string | null } | null; profileName: string | null };
  rfq: { id: string; reference: string; status: string; assigneeId: string | null } | null;
  window: WindowState; stopped: { at: string; unsure: boolean } | null; wroteAfterStop: boolean;
  optIn: { source: string; at: string; textVersion: string | null } | null; optInStands: boolean;
  possible: boolean; dismissed: ChatRow['dismissed'];
  messages: ChatMessage[];
}

const nameOf = (r: Record<string, any>): string => r.contact_name ?? openWa(r.profile_name_sealed, waBind('wa_party', 'profile_name', r.party_id)) ?? maskedNumber(openWa(r.number_sealed, waBind('wa_party', 'number', r.party_id)));
const short = (s: string | null, n = 140): string => (s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : '');
const dismissal = (r: Record<string, any>, now: Date) => (r.not_for_us_at ? { by: String(r.dismissed_by_name ?? ''), at: new Date(r.not_for_us_at).toISOString(), canUndo: now.getTime() - new Date(r.not_for_us_at).getTime() < NOT_FOR_US_UNDO_HOURS * 3_600_000 } : null);

/** Who may see chats at all: only someone who works RFQs (a coordinator, an Owner marked also a coordinator). A Manager reads no mail and so no chat. */
export const seesChats = (v: Viewer): boolean => viewerWorks(v);

/** The rows of the list, newest first. Each is one RFQ chat or one ordinary chat of a number. */
export async function listChats(tx: Tx, viewer: Viewer, now: Date, o: { limit?: number } = {}): Promise<ChatRow[]> {
  if (!seesChats(viewer)) return [];
  const works = viewerWorks(viewer);
  const rows = (await tx.query(
    `WITH g AS (
       SELECT m.party_id, m.rfq_id, max(m.at) AS last_at, count(*)::int AS n, bool_or(m.sorted = 'possible') AS possible
         FROM wa_message m JOIN wa_party p ON p.id = m.party_id AND p.tenant_id = m.tenant_id
         JOIN whatsapp_connection c ON c.id = p.connection_id AND c.tenant_id = p.tenant_id AND c.purpose = 'customer' AND c.enabled
        GROUP BY m.party_id, m.rfq_id)
     SELECT g.*, p.id AS party_id, p.number_sealed, p.profile_name_sealed, p.stopped_at, p.not_for_us_at, (SELECT u.display_name FROM app_user u WHERE u.id = p.not_for_us_by) AS dismissed_by_name,
            k.name AS contact_name, cu.name AS customer_name, r.reference, r.status AS rfq_status,
            (SELECT x.id FROM wa_message x WHERE x.party_id = g.party_id AND x.rfq_id IS NOT DISTINCT FROM g.rfq_id ORDER BY x.at DESC, x.created_at DESC LIMIT 1) AS last_id
       FROM g JOIN wa_party p ON p.id = g.party_id
       LEFT JOIN customer_contact k ON k.id = p.contact_id AND k.tenant_id = p.tenant_id LEFT JOIN customer cu ON cu.id = k.customer_id AND cu.tenant_id = k.tenant_id
       LEFT JOIN rfq r ON r.id = g.rfq_id
      WHERE (g.rfq_id IS NOT NULL AND ${rfqVisibleSql(viewer, 1)}) OR (g.rfq_id IS NULL AND $2 AND $1::uuid IS NOT NULL)
      ORDER BY g.last_at DESC LIMIT $3`, [viewer.userId, works, Math.min(Math.max(o.limit ?? 100, 1), 300)])).rows;
  const lastIds = rows.map((r) => r.last_id as string);
  const last = new Map(((await tx.query(`SELECT id, kind, direction, body_sealed, revoked_at FROM wa_message WHERE id = ANY($1::uuid[])`, [lastIds])).rows).map((m) => [m.id as string, m]));
  return rows.map((r) => {
    const m = last.get(r.last_id);
    const text = m && !m.revoked_at ? openWa(m.body_sealed, waBind('wa_message', 'body', m.id)) : null;
    return {
      key: `${r.party_id}:${r.rfq_id ?? 'none'}`, partyId: r.party_id, rfq: r.rfq_id ? { id: r.rfq_id, reference: r.reference, status: r.rfq_status } : null,
      name: nameOf(r), customer: r.customer_name ?? null, preview: short(text), lastKind: m?.kind ?? 'text', lastDirection: m?.direction ?? 'in', at: new Date(r.last_at).toISOString(), messages: r.n,
      possible: !r.rfq_id && r.possible === true && !r.not_for_us_at, dismissed: !r.rfq_id ? dismissal(r, now) : null, stopped: !!r.stopped_at,
    };
  });
}

/** May this person see the party's chat (its ordinary part, or one RFQ's part)? The same rule as the list. */
export async function mayOpenChat(tx: Tx, viewer: Viewer, partyId: string, rfqId: string | null): Promise<boolean> {
  if (!seesChats(viewer)) return false;
  // the ordinary part of a number's chat exists only when it has at least one message that joined no RFQ: a party id alone never opens another coordinator's RFQ customer
  if (rfqId === null) return viewerWorks(viewer) && !!(await tx.query(`SELECT 1 FROM wa_message WHERE party_id = $1 AND rfq_id IS NULL LIMIT 1`, [partyId])).rowCount;
  return !!(await tx.query(`SELECT 1 FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(viewer, 1)} AND EXISTS (SELECT 1 FROM wa_message m WHERE m.rfq_id = r.id AND m.party_id = $3)`, [viewer.userId, rfqId, partyId])).rowCount;
}

/** One chat: the party, the window, the opt-in, the STOP, and its messages oldest first (the RFQ's messages, or the ordinary ones). Null when the person may not see it. */
export async function chatThread(tx: Tx, viewer: Viewer, partyId: string, rfqId: string | null, now: Date): Promise<ChatThread | null> {
  if (!(await mayOpenChat(tx, viewer, partyId, rfqId))) return null;
  const p = (await tx.query(
    `SELECT p.*, p.id AS party_id, k.name AS contact_name, cu.name AS customer_name, (SELECT u.display_name FROM app_user u WHERE u.id = p.not_for_us_by) AS dismissed_by_name
       FROM wa_party p LEFT JOIN customer_contact k ON k.id = p.contact_id AND k.tenant_id = p.tenant_id LEFT JOIN customer cu ON cu.id = k.customer_id AND cu.tenant_id = k.tenant_id WHERE p.id = $1`, [partyId])).rows[0];
  if (!p) return null;
  const rfq = rfqId ? (await tx.query(`SELECT id, reference, status, assignee_id FROM rfq WHERE id = $1`, [rfqId])).rows[0] : null;
  const msgs = (await tx.query(
    `SELECT m.*, u.display_name AS sent_by_name, f.id AS media_row, f.status AS media_status, f.kind AS media_kind, f.size AS media_bytes, f.reason AS media_reason
       FROM wa_message m LEFT JOIN app_user u ON u.id = m.sent_by AND u.tenant_id = m.tenant_id LEFT JOIN wa_media f ON f.message_id = m.id AND f.tenant_id = m.tenant_id
      WHERE m.party_id = $1 AND m.rfq_id IS NOT DISTINCT FROM $2::uuid ORDER BY m.at, m.created_at`, [partyId, rfqId])).rows;
  const state = { lastInboundAt: p.last_inbound_at, stoppedAt: p.stopped_at, optInAt: p.opt_in_at };
  return {
    party: {
      id: p.id, name: nameOf(p), number: openWa(p.number_sealed, waBind('wa_party', 'number', p.id)), profileName: openWa(p.profile_name_sealed, waBind('wa_party', 'profile_name', p.id)),
      contact: p.contact_id ? { id: p.contact_id, name: p.contact_name ?? null, customer: p.customer_name ?? null } : null,
    },
    rfq: rfq ? { id: rfq.id, reference: rfq.reference, status: rfq.status, assigneeId: rfq.assignee_id ?? null } : null,
    window: windowOf(p.last_inbound_at, now), stopped: p.stopped_at ? { at: new Date(p.stopped_at).toISOString(), unsure: p.stop_unsure === true } : null, wroteAfterStop: wroteAfterStop(state),
    optIn: p.opt_in_at ? { source: p.opt_in_source, at: new Date(p.opt_in_at).toISOString(), textVersion: p.opt_in_text_version ?? null } : null, optInStands: optInStands(state),
    possible: !rfqId && msgs.some((m) => m.sorted === 'possible') && !p.not_for_us_at, dismissed: rfqId ? null : dismissal(p, now),
    messages: msgs.map((m) => {
      const which = /:(accept|ask)$/.exec(m.button_id ?? '')?.[1] as 'accept' | 'ask' | undefined;
      return {
        id: m.id, direction: m.direction, kind: m.kind, text: m.revoked_at ? null : openWa(m.body_sealed, waBind('wa_message', 'body', m.id)), at: new Date(m.at).toISOString(), status: m.status, error: m.error ?? null,
        sentBy: m.sent_by_name ?? null, template: m.template_name ?? null, buttonTitle: m.button_id ? (which === 'accept' ? 'Accept' : which === 'ask' ? 'Ask a question' : null) : null,
        media: MEDIA_KINDS.has(m.kind) ? { id: m.media_row ?? null, status: m.media_status ?? 'not_stored', kind: m.media_kind ?? 'file', size: m.media_bytes == null ? (m.media_size == null ? null : Number(m.media_size)) : Number(m.media_bytes), reason: m.media_reason ?? null } : null,
        revoked: !!m.revoked_at, edited: !!m.edited_at, answer: which ?? null,
      };
    }),
  };
}

/** The WhatsApp messages of an RFQ, as the RFQ's own visibility allows (people who work RFQs only). */
export async function rfqChatParty(tx: Tx, viewer: Viewer, rfqId: string): Promise<string | null> {
  if (!seesChats(viewer)) return null;
  const r = (await tx.query(`SELECT m.party_id FROM wa_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id WHERE m.rfq_id = $2 AND ${rfqVisibleSql(viewer, 1)} ORDER BY m.at DESC LIMIT 1`, [viewer.userId, rfqId])).rows[0];
  return (r?.party_id as string | undefined) ?? null;
}
