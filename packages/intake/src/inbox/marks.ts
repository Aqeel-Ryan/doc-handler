import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { sortMail, type SignCode, type SortLookups } from '../sort/index.ts';
import type { PossibleReason } from './panel.ts';
import { cardVisibleSql } from '../service/mail-access.ts';
import { loadPortResolver, rfqVisibleSql, type Viewer } from '@spot/kernel';

/** At least two of a route, cargo figures and an ask (or an ask with shipping words): the same "strong" as the sort's. */
export const strongOf = (signs: SignCode[]): boolean => {
  const n = ['route', 'cargo_figures', 'price_ask'].filter((s) => signs.includes(s as SignCode)).length;
  return n >= 2 || (signs.includes('price_ask') && signs.includes('shipping_words'));
};

/** The per-person "Not for us" key: a hash of the mailbox and the provider's id, nothing else. */
export const dismissKey = (mailboxId: string, providerId: string): string => createHash('sha256').update(`dismiss:${mailboxId}:${providerId}`).digest('hex');
/** SQL: the mark `alias` is NOT one this person (parameter `userParam`) dismissed. */
export const dismissedHashSql = (alias: string, userParam: number): string =>
  `NOT EXISTS (SELECT 1 FROM possible_dismissal d WHERE d.user_id = $${userParam}::uuid AND d.key_hash = encode(sha256(convert_to('dismiss:' || ${alias}.mailbox_id::text || ':' || ${alias}.provider_ref, 'UTF8')), 'hex'))`;

export async function dismiss(tx: Tx, userId: string, mailboxId: string, providerId: string): Promise<void> {
  await tx.query(`INSERT INTO possible_dismissal (tenant_id, user_id, key_hash) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [userId, dismissKey(mailboxId, providerId)]);
}
export async function undismiss(tx: Tx, userId: string, mailboxId: string, providerId: string): Promise<void> {
  await tx.query(`DELETE FROM possible_dismissal WHERE user_id = $1 AND key_hash = $2`, [userId, dismissKey(mailboxId, providerId)]);
}

/**
 * The id a mail has for the INTAKE (what rfq_mail_ref and the ledger hold) from the id the inbox list shows. Graph and Gmail use the same id. IMAP lists `<folder b64>.<UIDVALIDITY>.<UID>`; the
 * intake reads only INBOX and calls it `<UIDVALIDITY>:<UID>`. A mail in another IMAP folder has no intake id (null).
 */
export function intakeIdOf(provider: 'google' | 'microsoft' | 'imap', portId: string): string | null {
  if (provider !== 'imap') return portId;
  const m = /^([A-Za-z0-9_-]+)\.(\d+)\.(\d+)$/.exec(portId);
  if (!m || Buffer.from(m[1]!, 'base64url').toString('utf8').toUpperCase() !== 'INBOX') return null;
  return `${m[2]}:${m[3]}`;
}
/** The reverse, for a live fetch: the inbox port id of an intake id. */
export function portIdOf(provider: 'google' | 'microsoft' | 'imap', intakeId: string): string | null {
  if (provider !== 'imap') return intakeId;
  const m = /^(\d+):(\d+)$/.exec(intakeId);
  return m ? `${Buffer.from('INBOX', 'utf8').toString('base64url')}.${m[1]}.${m[2]}` : null;
}

export interface ListedMail { id: string; threadId: string | null; subject: string; from: string | null }
export interface RfqMark { id: string; reference: string; state: string; role: string }
export interface PossibleMark { reason: PossibleReason; strong: boolean; probablyNot: boolean }
export interface Marks { rfq?: RfqMark; possible?: PossibleMark }

/**
 * The marks of one page of the list. `rfq`: the mail is in rfq_mail_ref for this mailbox (or its conversation is on an RFQ). `possible`: a stored Possible RFQ mark this person has not
 * dismissed, or else a live sign worked out from the subject and the sender alone (the sort with no body). Ordinary mail ("none") gets neither. A few queries for the whole page, nothing
 * written, nothing of the mail kept.
 */
export async function marksForPage(tx: Tx, o: { userId: string; viewer: Viewer; mailboxId: string; provider: 'google' | 'microsoft' | 'imap'; mailboxKind: 'personal' | 'common'; mailboxAddress: string; items: ListedMail[] }): Promise<Map<string, Marks>> {
  const out = new Map<string, Marks>();
  if (!o.items.length) return out;
  const intake = new Map<string, string>();   // intake id -> list id
  for (const m of o.items) { const i = intakeIdOf(o.provider, m.id); if (i) intake.set(i, m.id); }
  const threads = new Map<string, string[]>();   // stored thread id form -> list ids
  for (const m of o.items) if (m.threadId) { const key = o.provider === 'imap' ? Buffer.from(m.threadId, 'base64url').toString('utf8') : m.threadId; (threads.get(key) ?? threads.set(key, []).get(key)!).push(m.id); }
  const refs = (await tx.query(
    `SELECT x.provider_id, x.thread_id, x.role, r.id AS rfq_id, r.reference, r.status FROM rfq_mail_ref x JOIN rfq r ON r.id = x.rfq_id AND r.tenant_id = x.tenant_id
      WHERE x.mailbox_id = $1 AND (x.provider_id = ANY($2) OR x.thread_id = ANY($3)) AND ${rfqVisibleSql(o.viewer, 4)}`, [o.mailboxId, [...intake.keys()], [...threads.keys()], o.userId])).rows;
  // a mail that is on an RFQ this person may not see is not ordinary mail either: it carries no mark at all (neither the RFQ's name nor "possible")
  const hidden = (await tx.query(`SELECT x.provider_id, x.thread_id FROM rfq_mail_ref x WHERE x.mailbox_id = $1 AND (x.provider_id = ANY($2) OR x.thread_id = ANY($3))`, [o.mailboxId, [...intake.keys()], [...threads.keys()]])).rows;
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
  for (const x of hidden) {
    for (const id of [...(x.provider_id && intake.has(x.provider_id) ? [intake.get(x.provider_id)!] : []), ...(x.thread_id ? threads.get(x.thread_id) ?? [] : [])]) if (!out.has(id)) out.set(id, {});
  }
  const stored = (await tx.query(
    `SELECT t.provider_ref, t.kind, t.label, t.signs FROM triage_item t WHERE t.mailbox_id = $1 AND t.provider_ref = ANY($2) AND t.state = 'open' AND ${cardVisibleSql('t', 3)} AND ${dismissedHashSql('t', 3)}`,
    [o.mailboxId, [...intake.keys()], o.userId])).rows;
  for (const t of stored) { const id = intake.get(t.provider_ref); if (id && !out.has(id)) out.set(id, { possible: { reason: t.kind, strong: strongOf(t.signs), probablyNot: t.label === 'probably_not_rfq' } }); }
  // live signs: subject and sender only, for mail with no mark yet and not dismissed
  const rest = o.items.filter((m) => !out.has(m.id));
  if (rest.length) {
    const dismissed = new Set((await tx.query(`SELECT key_hash FROM possible_dismissal WHERE user_id = $1`, [o.userId])).rows.map((r) => r.key_hash as string));
    let resolver: Awaited<ReturnType<typeof loadPortResolver>> | undefined;
    const known = new Map<string, 'customer' | 'partner' | null>();
    for (const m of rest) {
      const i = intakeIdOf(o.provider, m.id);
      if (!i || dismissed.has(dismissKey(o.mailboxId, i))) continue;
      const from = m.from?.toLowerCase() ?? null;
      const lookups: SortLookups = {
        linkedByKeys: async () => null, linkedByRef: async () => null,
        knownSender: async (a) => {
          if (!known.has(a)) known.set(a, (await tx.query(`SELECT 1 FROM customer_contact WHERE lower(email) = $1 LIMIT 1`, [a])).rowCount ? 'customer' : (await tx.query(`SELECT 1 FROM freight_partner WHERE emails @> ARRAY[$1]::text[] LIMIT 1`, [a])).rowCount ? 'partner' : null);
          return known.get(a)!;
        },
      };
      const r = await sortMail({ facts: { mailboxKind: o.mailboxKind, mailboxAddress: o.mailboxAddress, from, subject: m.subject, attachmentNames: [] }, lookups, body: () => '', resolver: async () => (resolver ??= await loadPortResolver(tx)) });
      if (r.class === 'sign' || r.class === 'known_party') out.set(m.id, { possible: { reason: 'live_sign', strong: r.strong, probablyNot: r.billOrOffer } });
    }
  }
  return out;
}
