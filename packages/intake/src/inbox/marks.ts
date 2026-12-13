import { createHmac, hkdfSync } from 'node:crypto';
import type { Tx } from '@spot/db';
import { sortMail, type SignCode, type SortLookups } from '../sort/index.ts';
import type { PossibleReason } from './panel.ts';
import { cardVisibleSql } from '../service/mail-access.ts';
import { colleagueCounts } from '../service/colleague.ts';
import { loadPortResolver, recordReview, rfqVisibleSql, type Viewer } from '@spot/kernel';

/** At least two of a route, cargo figures and an ask (or an ask with shipping words): the same "strong" as the sort's. */
export const strongOf = (signs: SignCode[]): boolean => {
  const n = ['route', 'cargo_figures', 'price_ask'].filter((s) => signs.includes(s as SignCode)).length;
  return n >= 2 || (signs.includes('price_ask') && signs.includes('shipping_words'));
};

/**
 * The per-person "Not for us" key: an HMAC-SHA256 of `dismiss:<mailbox id>:<provider id>` under a per-company pepper. The pepper is derived with HKDF-SHA256 from the existing MAIL_TOKEN_KEY (salt = the
 * company id, info = the purpose label below), so there is NO new secret to back up: whoever has the database but not that key cannot recompute a key from a mailbox and a message id, so a row cannot be
 * tied to a message by guessing. Not a hash of the sender or the subject either (neither is an input). If MAIL_TOKEN_KEY is not set (a development machine with no mailbox set up) the pepper falls back to a
 * public label and the key is then a plain, unkeyed hash of the ids; mailboxes cannot be connected without that key, so a real company never runs that way.
 * Dismissals made before this change (an unkeyed sha256) are not carried over: none exist in production.
 */
export const DISMISS_PURPOSE = 'marsa-spot/not-for-us/v1';
export function dismissPepper(tenantId: string, env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = env.MAIL_TOKEN_KEY ? Buffer.from(env.MAIL_TOKEN_KEY, 'base64') : null;
  const ikm = raw && raw.length >= 16 ? raw : Buffer.from('no-mail-key-set', 'utf8');
  return Buffer.from(hkdfSync('sha256', ikm, Buffer.from(tenantId, 'utf8'), Buffer.from(DISMISS_PURPOSE, 'utf8'), 32));
}
export const dismissKey = (pepper: Buffer, mailboxId: string, providerId: string): string => createHmac('sha256', pepper).update(`dismiss:${mailboxId}:${providerId}`).digest('hex');
const pepperOf = async (tx: Tx): Promise<Buffer> => dismissPepper(String((await tx.query(`SELECT app_current_tenant() AS t`)).rows[0].t));

/** This person's dismissals, as a lookup by (mailbox id, provider id). */
export interface Dismissals { has(mailboxId: string, providerId: string): boolean }
export async function dismissalsOf(tx: Tx, userId: string): Promise<Dismissals> {
  const pepper = await pepperOf(tx);
  const keys = new Set((await tx.query(`SELECT key_hash FROM possible_dismissal WHERE user_id = $1`, [userId])).rows.map((r) => r.key_hash as string));
  return { has: (m, p) => keys.has(dismissKey(pepper, m, p)) };
}

/** The common mailbox's dismissals as a lookup by (mailbox id, provider id): shared by everybody (decision 40). Used by the count of Possible RFQs, so a mark somebody dismissed is not counted for anyone (round 5.4). */
export async function commonDismissedOf(tx: Tx): Promise<Dismissals> {
  const pepper = await pepperOf(tx);
  const keys = new Set((await tx.query(`SELECT key_hash FROM common_dismissal`)).rows.map((r) => r.key_hash as string));
  return { has: (m, p) => keys.has(dismissKey(pepper, m, p)) };
}

/** How long any coordinator can undo a "Not for us" in the common mailbox (decision 40). */
export const COMMON_UNDO_HOURS = 12;
export interface CommonDismissal { by: string; at: string; canUndo: boolean }
/** The common mailbox's dismissals for these mails: who dismissed each (a name), when, and whether the Undo is still there. */
export async function commonDismissalsOf(tx: Tx, mailboxId: string, providerIds: string[], now: Date): Promise<Map<string, CommonDismissal>> {
  const out = new Map<string, CommonDismissal>();
  if (!providerIds.length) return out;
  const pepper = await pepperOf(tx);
  const byKey = new Map(providerIds.map((p) => [dismissKey(pepper, mailboxId, p), p]));
  const rows = (await tx.query(`SELECT d.key_hash, d.dismissed_at, u.display_name FROM common_dismissal d JOIN app_user u ON u.id = d.dismissed_by AND u.tenant_id = d.tenant_id WHERE d.key_hash = ANY($1)`, [[...byKey.keys()]])).rows;
  for (const r of rows) { const at = new Date(r.dismissed_at); out.set(byKey.get(r.key_hash)!, { by: r.display_name as string, at: at.toISOString(), canUndo: now.getTime() - at.getTime() < COMMON_UNDO_HOURS * 3_600_000 }); }
  return out;
}
/**
 * Review log R6 / R31 (decision 13: nothing of the mail). A "Not for us" (or its undo) is a review only when the mail is a STORED open mark (a Possible RFQ, or a partner reply the sorter could not link):
 * the row holds the sign codes and the mailbox id, never a sender, a subject or any text. A mail with no stored mark (an ordinary mail, or a live sign) writes nothing.
 */
async function reviewDismissal(tx: Tx, userId: string, mailboxId: string, providerId: string, field: 'not_for_us' | 'undo'): Promise<void> {
  const t = (await tx.query(`SELECT kind, signs FROM triage_item WHERE mailbox_id = $1 AND provider_ref = $2 AND state = 'open' ORDER BY created_at DESC LIMIT 1`, [mailboxId, providerId])).rows[0];
  if (!t) return;
  const signs = [t.kind as string, ...((t.signs as string[] | null) ?? [])];
  const link = signs.includes('partner_reply_unlinked');
  await recordReview(tx, { kind: link ? 'partner_reply_link' : 'possible_not_for_us', actor: `user:${userId}`, field, ctx: { type: 'mailbox', id: mailboxId }, systemAnswer: signs, personAnswer: field === 'undo' ? 'undo' : 'not_for_us', agreed: false });
}

export async function dismissCommon(tx: Tx, userId: string, mailboxId: string, providerId: string): Promise<void> {
  const r = await tx.query(`INSERT INTO common_dismissal (tenant_id, key_hash, dismissed_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [dismissKey(await pepperOf(tx), mailboxId, providerId), userId]);
  if (r.rowCount) await reviewDismissal(tx, userId, mailboxId, providerId, 'not_for_us');
}
/** Undo, for any coordinator, within 12 hours of the dismissal; later: false (the Undo is gone). */
export async function undismissCommon(tx: Tx, mailboxId: string, providerId: string, now: Date, userId?: string): Promise<'undone' | 'expired' | 'none'> {
  const key = dismissKey(await pepperOf(tx), mailboxId, providerId);
  const row = (await tx.query(`SELECT dismissed_at FROM common_dismissal WHERE key_hash = $1`, [key])).rows[0];
  if (!row) return 'none';
  if (now.getTime() - new Date(row.dismissed_at).getTime() >= COMMON_UNDO_HOURS * 3_600_000) return 'expired';
  await tx.query(`DELETE FROM common_dismissal WHERE key_hash = $1`, [key]);
  if (userId) await reviewDismissal(tx, userId, mailboxId, providerId, 'undo');
  return 'undone';
}

export async function dismiss(tx: Tx, userId: string, mailboxId: string, providerId: string): Promise<void> {
  const r = await tx.query(`INSERT INTO possible_dismissal (tenant_id, user_id, key_hash) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [userId, dismissKey(await pepperOf(tx), mailboxId, providerId)]);
  if (r.rowCount) await reviewDismissal(tx, userId, mailboxId, providerId, 'not_for_us');
}
export async function undismiss(tx: Tx, userId: string, mailboxId: string, providerId: string): Promise<void> {
  const r = await tx.query(`DELETE FROM possible_dismissal WHERE user_id = $1 AND key_hash = $2`, [userId, dismissKey(await pepperOf(tx), mailboxId, providerId)]);
  if (r.rowCount) await reviewDismissal(tx, userId, mailboxId, providerId, 'undo');
}

/**
 * The id a mail has for the INTAKE (what rfq_mail_ref and the ledger hold) from the id the inbox list shows. Graph and Gmail use the same id. IMAP lists `<folder b64>.<UIDVALIDITY>.<UID>`; the
 * intake calls an INBOX mail `<UIDVALIDITY>:<UID>` and any other folder's mail by that same id.
 */
export function intakeIdOf(provider: 'google' | 'microsoft' | 'imap', portId: string): string | null {
  if (provider !== 'imap') return portId;
  const m = /^([A-Za-z0-9_-]+)\.(\d+)\.(\d+)$/.exec(portId);
  if (!m) return null;
  // INBOX keeps its old form `<UIDVALIDITY>:<UID>`; any other folder the intake reads (every folder but Drafts, Trash and Junk) uses the inbox's own id
  return Buffer.from(m[1]!, 'base64url').toString('utf8').toUpperCase() === 'INBOX' ? `${m[2]}:${m[3]}` : portId;
}
/**
 * Whether "Make an RFQ from it" / "Not for us" can work for this mail: the SAME check the two routes make (the controller's `intakeId` calls this), so the panel can hide an action that would answer an error.
 * `not_in_inbox`: an IMAP id that is not of the form `<folder>.<UIDVALIDITY>.<UID>`. `bad_id`: not an id of this provider.
 */
export type MakeRfqCapability = { ok: true; intakeId: string } | { ok: false; reasonKey: 'not_in_inbox' | 'bad_id' };
export function makeRfqCapability(provider: 'google' | 'microsoft' | 'imap', portId: string): MakeRfqCapability {
  if (!/^[A-Za-z0-9_=+.-]{1,400}$/.test(portId)) return { ok: false, reasonKey: 'bad_id' };
  const i = intakeIdOf(provider, portId);
  if (i) return { ok: true, intakeId: i };
  return { ok: false, reasonKey: provider === 'imap' ? 'not_in_inbox' : 'bad_id' };
}
/** The reverse, for a live fetch: the inbox port id of an intake id. */
export function portIdOf(provider: 'google' | 'microsoft' | 'imap', intakeId: string): string | null {
  if (provider !== 'imap') return intakeId;
  const m = /^(\d+):(\d+)$/.exec(intakeId);
  if (m) return `${Buffer.from('INBOX', 'utf8').toString('base64url')}.${m[1]}.${m[2]}`;
  return /^[A-Za-z0-9_-]+\.\d+\.\d+$/.test(intakeId) ? intakeId : null;
}

/** `bulk`: the sender-side bulk headers the list call gave (Gmail, IMAP; Microsoft cannot give them cheaply there). For the sorter only. */
export interface ListedMail { id: string; threadId: string | null; subject: string; from: string | null; bulk?: { listUnsubscribe: boolean; listId: boolean; precedenceBulk: boolean; autoSubmitted: boolean; autoGenerated?: boolean } }
/** `mails`: the TRUE number of mails of this RFQ the product holds an identifier for (rfq_mail_ref), never the number loaded on the page: `here` in mailboxes this person may read, `other` in other people's mailboxes. */
export interface RfqMark { id: string; reference: string; state: string; role: string; mails?: { here: number; other: number };
  /** Questions to a colleague about this RFQ: how many wait for a reply, and how many have a reply the coordinator has not answered yet (decision 48). Absent when there are none. */
  colleague?: { waiting: number; replied: number } }
export interface PossibleMark { reason: PossibleReason; strong: boolean; probablyNot: boolean }
/** `dismissed`: in the COMMON mailbox a coordinator said "Not for us" (shown on the row with who; the Undo exists for 12 hours). */
export interface Marks { rfq?: RfqMark; possible?: PossibleMark; /** A known partner's mail that no RFQ holds (decision 41). */ partnerReply?: { unlinked: true }; dismissed?: CommonDismissal }

/**
 * The marks of one page of the list. `rfq`: the mail is in rfq_mail_ref for this mailbox (or its conversation is on an RFQ). `possible`: a stored Possible RFQ mark this person has not
 * dismissed, or else a live sign worked out from the subject and the sender alone (the sort with no body). Ordinary mail ("none") gets neither. A few queries for the whole page, nothing
 * written, nothing of the mail kept.
 */
export async function marksForPage(tx: Tx, o: { userId: string; viewer: Viewer; mailboxId: string; provider: 'google' | 'microsoft' | 'imap'; mailboxKind: 'personal' | 'common'; mailboxAddress: string; now?: Date; /** The folder in view is Sent: its rows carry no live sign (Sent mail is never a Possible RFQ). */ inSent?: boolean; items: ListedMail[] }): Promise<Map<string, Marks>> {
  const out = new Map<string, Marks>();
  if (!o.items.length) return out;
  const intake = new Map<string, string>();   // intake id -> list id
  for (const m of o.items) { const i = intakeIdOf(o.provider, m.id); if (i) intake.set(i, m.id); }
  const threads = new Map<string, string[]>();   // stored thread id form -> list ids
  for (const m of o.items) if (m.threadId) { const key = o.provider === 'imap' ? Buffer.from(m.threadId, 'base64url').toString('utf8') : m.threadId; (threads.get(key) ?? threads.set(key, []).get(key)!).push(m.id); }
  const refs = (await tx.query(
    `SELECT x.provider_id, x.thread_id, x.role, r.id AS rfq_id, r.reference, r.status FROM rfq_mail_ref x JOIN rfq r ON r.id = x.rfq_id AND r.tenant_id = x.tenant_id
      WHERE x.mailbox_id = $1 AND (x.provider_id = ANY($2) OR x.thread_id = ANY($3)) AND r.not_an_rfq_at IS NULL AND ${rfqVisibleSql(o.viewer, 4)}`, [o.mailboxId, [...intake.keys()], [...threads.keys()], o.userId])).rows;
  // a mail that is on an RFQ this person may not see is not ordinary mail either: it carries no mark at all (neither the RFQ's name nor "possible")
  const hidden = (await tx.query(`SELECT x.provider_id, x.thread_id FROM rfq_mail_ref x JOIN rfq r ON r.id = x.rfq_id AND r.tenant_id = x.tenant_id WHERE x.mailbox_id = $1 AND r.not_an_rfq_at IS NULL AND (x.provider_id = ANY($2) OR x.thread_id = ANY($3))`, [o.mailboxId, [...intake.keys()], [...threads.keys()]])).rows;
  for (const x of refs) {
    const ids = new Set<string>();
    if (x.provider_id && intake.has(x.provider_id)) ids.add(intake.get(x.provider_id)!);
    for (const t of x.thread_id ? threads.get(x.thread_id) ?? [] : []) ids.add(t);
    for (const id of ids) {
      const had = out.get(id)?.rfq;
      const exact = x.provider_id && intake.get(x.provider_id) === id;
      if (!had || exact) out.set(id, { ...out.get(id), rfq: { id: x.rfq_id, reference: x.reference, state: x.status, role: exact ? x.role : (had?.role ?? 'customer') } });
    }
  }
  const rfqIds = [...new Set([...out.values()].flatMap((m) => (m.rfq ? [m.rfq.id] : [])))];
  if (rfqIds.length) {
    const c = (await tx.query(
      `SELECT x.rfq_id, count(*) FILTER (WHERE m.kind = 'common' OR m.user_id = $2::uuid)::int AS here, count(*) FILTER (WHERE NOT (m.kind = 'common' OR m.user_id = $2::uuid))::int AS other
         FROM rfq_mail_ref x JOIN mailbox m ON m.id = x.mailbox_id AND m.tenant_id = x.tenant_id WHERE x.rfq_id = ANY($1::uuid[]) GROUP BY x.rfq_id`, [rfqIds, o.userId])).rows;
    const by = new Map(c.map((r) => [r.rfq_id as string, { here: r.here as number, other: r.other as number }]));
    for (const m of out.values()) if (m.rfq && by.has(m.rfq.id)) m.rfq.mails = by.get(m.rfq.id)!;
    const waits = await colleagueCounts(tx, rfqIds);
    for (const m of out.values()) { const w = m.rfq ? waits.get(m.rfq.id) : undefined; if (m.rfq && w) m.rfq.colleague = { waiting: w.waiting, replied: w.replied }; }
  }
  for (const x of hidden) {
    for (const id of [...(x.provider_id && intake.has(x.provider_id) ? [intake.get(x.provider_id)!] : []), ...(x.thread_id ? threads.get(x.thread_id) ?? [] : [])]) if (!out.has(id)) out.set(id, {});
  }
  // "Not for us": in a PERSONAL mailbox the person's own; in the COMMON mailbox one shared row for everybody (decision 40), with who and when
  const common = o.mailboxKind === 'common' ? await commonDismissalsOf(tx, o.mailboxId, [...intake.keys()], o.now ?? new Date()) : null;
  const mine = common ? null : await dismissalsOf(tx, o.userId);
  const dismissed: Dismissals = { has: (mb, p) => (common ? common.has(p) : mine!.has(mb, p)) };
  const stored = (await tx.query(
    `SELECT t.provider_ref, t.kind, t.label, t.signs FROM triage_item t WHERE t.mailbox_id = $1 AND t.provider_ref = ANY($2) AND t.state = 'open' AND ${cardVisibleSql('t', 3)}`,
    [o.mailboxId, [...intake.keys()], o.userId])).rows.filter((t) => !dismissed.has(o.mailboxId, t.provider_ref as string));
  for (const t of stored) { const id = intake.get(t.provider_ref); if (id && !out.has(id) && (t.signs as string[]).includes('partner_reply_unlinked')) { out.set(id, { partnerReply: { unlinked: true } }); continue; } if (id && !out.has(id)) out.set(id, { possible: { reason: t.kind, strong: strongOf(t.signs), probablyNot: t.label === 'probably_not_rfq' } }); }
  // live signs: subject and sender only, for mail with no mark yet and not dismissed
  const rest = o.inSent ? [] : o.items.filter((m) => !out.has(m.id));
  if (rest.length) {
    let resolver: Awaited<ReturnType<typeof loadPortResolver>> | undefined;
    const known = new Map<string, 'customer' | 'partner' | null>();
    for (const m of rest) {
      const i = intakeIdOf(o.provider, m.id);
      if (!i || dismissed.has(o.mailboxId, i)) continue;
      const from = m.from?.toLowerCase() ?? null;
      const lookups: SortLookups = {
        linkedByKeys: async () => null, linkedByRef: async () => null,
        knownSender: async (a) => {
          if (!known.has(a)) known.set(a, (await tx.query(`SELECT 1 FROM customer_contact WHERE lower(email) = $1 LIMIT 1`, [a])).rowCount ? 'customer' : (await tx.query(`SELECT 1 FROM freight_partner WHERE emails @> ARRAY[$1]::text[] LIMIT 1`, [a])).rowCount ? 'partner' : null);
          return known.get(a)!;
        },
      };
      const r = await sortMail({ facts: { mailboxKind: o.mailboxKind, mailboxAddress: o.mailboxAddress, from, subject: m.subject, attachmentNames: [], ...(m.bulk ?? {}) }, lookups, body: () => '', resolver: async () => (resolver ??= await loadPortResolver(tx)) });
      // a known freight partner's mail that no RFQ holds is tagged "Partner replied", never a Possible RFQ or an RFQ (owner, 13 Dec)
      if (from && known.get(from) === 'partner') { out.set(m.id, { partnerReply: { unlinked: true } }); continue; }
      if (r.class === 'sign' || r.class === 'known_party') out.set(m.id, { possible: { reason: 'live_sign', strong: r.strong, probablyNot: r.probablyNot } });
    }
  }
  if (common) for (const [pid, d] of common) { const lid = intake.get(pid); if (lid && !out.get(lid)?.rfq) out.set(lid, { ...(out.get(lid) ?? {}), dismissed: d }); }
  return out;
}
