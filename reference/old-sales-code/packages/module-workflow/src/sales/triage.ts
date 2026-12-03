import type { Tx } from '@marsa/db';
import { mayWorkIn, visibleDepartments } from '@marsa/access';
import { addEvent, jobScopeSql, triageJobScopeSql, WorkflowError, type Actor } from '../jobs.ts';
import type { PortIndex, MailText } from './ports.ts';
import { AUTOMATION } from './sourcing.ts';

/**
 * Mail the automation could not safely act on, put in front of a person instead of being dropped. A person decides; nothing is guessed.
 * It holds what was UNDERSTOOD (fields), never the text of the mail: a person finds the mail itself in the mailbox by sender, subject and date.
 */
export type TriageKind = 'unreadable' | 'forwarded' | 'new_or_change' | 'inbox';
export interface TriageRow {
  id: string; kind: TriageKind; status: 'open' | 'resolved' | 'dismissed'; from_addr: string | null; subject: string | null; received_at: string | null; reason: string;
  job_id: string | null; job_reference: string | null; data: Record<string, unknown>; created_at: string;
}

export async function createTriage(tx: Tx, t: { kind: TriageKind; mailHash: string; from: string | null; subject: string; receivedAt: Date | null; reason: string; jobId?: string | null; data?: Record<string, unknown> }): Promise<string | null> {
  const r = await tx.query(
    `INSERT INTO inbound_triage (tenant_id, kind, mail_hash, from_addr, subject, received_at, reason, job_id, data) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (tenant_id, mail_hash) DO NOTHING RETURNING id`,
    [t.kind, t.mailHash, t.from, t.subject.slice(0, 300), t.receivedAt, t.reason, t.jobId ?? null, JSON.stringify(t.data ?? {})]);
  if (t.jobId && r.rowCount) await addEvent(tx, t.jobId, { department: null, kind: 'inbound.needs_decision', actor: AUTOMATION.label, summary: `${t.reason} A person decides: see “Mail that needs a person” on the Jobs page.` });
  return (r.rows[0]?.id as string | undefined) ?? null;
}

const salesOnly = (actor: Actor) => { if (!mayWorkIn({ role: actor.role, functions: actor.functions }, 'sales')) throw new WorkflowError('forbidden', 'Only Sales deals with this mail.'); };
export const mayTriage = (a: { role: Actor['role']; functions: Actor['functions'] }) => visibleDepartments(a).includes('sales');

export async function listTriage(tx: Tx, actor: Actor): Promise<TriageRow[]> {
  if (!mayTriage(actor)) return [];
  // An item about a job the person may not see is not listed at all, not even with the job blanked: its subject, sender, reason and the enquiry read from the mail belong to that job (MARSA-SEC-002).
  const scope = jobScopeSql(actor, 'j', 1), only = triageJobScopeSql(actor, 't', 1);
  return (await tx.query(
    `SELECT t.id, t.kind, t.status, t.from_addr, t.subject, t.received_at, t.reason, CASE WHEN j.id IS NULL THEN NULL ELSE t.job_id END AS job_id, j.reference AS job_reference, t.data, t.created_at
     FROM inbound_triage t LEFT JOIN job j ON j.tenant_id = t.tenant_id AND j.id = t.job_id AND ${scope.sql} WHERE t.status = 'open' AND t.kind <> 'inbox' AND ${only.sql} ORDER BY t.created_at DESC LIMIT 100`, scope.params)).rows; // 'inbox' items have their own screen (/inbox)
}

export async function loadOpenTriage(tx: Tx, actor: Actor, id: string): Promise<TriageRow & { mail_hash: string }> {
  salesOnly(actor);
  const scope = jobScopeSql(actor, 'j', 2), only = triageJobScopeSql(actor, 't', 2);
  const t = (await tx.query(
    `SELECT t.id, t.kind, t.status, t.from_addr, t.subject, t.received_at, t.reason, CASE WHEN j.id IS NULL THEN NULL ELSE t.job_id END AS job_id, j.reference AS job_reference, t.data, t.created_at, t.mail_hash
     FROM inbound_triage t LEFT JOIN job j ON j.tenant_id = t.tenant_id AND j.id = t.job_id AND ${scope.sql} WHERE t.id = $1 AND ${only.sql} FOR UPDATE OF t`, [id, ...scope.params])).rows[0];
  if (!t) throw new WorkflowError('not_found', 'Not found.');
  if (t.status !== 'open') throw new WorkflowError('conflict', 'This has already been dealt with.');
  return t;
}

export async function closeTriage(tx: Tx, actor: Actor, id: string, status: 'resolved' | 'dismissed', resultJobId: string | null = null): Promise<void> {
  // The older Sales buttons close an item too: "not for us" is a dismissal, "make a job" opened one. Both leave a reason and an event like every close.
  const reason = status === 'dismissed' ? 'not_shipment' : 'job_opened';
  await tx.query(`UPDATE inbound_triage SET status = $2, resolved_by = $3, resolved_at = now(), result_job_id = $4, closed_reason = $5 WHERE id = $1`, [id, status, actor.label, resultJobId, reason]);
  await tx.query(`INSERT INTO inbox_item_event (tenant_id, item_id, kind, by_actor, data) VALUES (app_current_tenant(), $1, 'closed', $2, $3)`, [id, actor.label, JSON.stringify({ reason })]);
}

export async function dismissTriage(tx: Tx, actor: Actor, id: string): Promise<void> {
  const t = await loadOpenTriage(tx, actor, id);
  await closeTriage(tx, actor, t.id, 'dismissed');
}

// ── might it be an enquiry? ──

const ARABIC_SHIPPING = /عرض سعر|سعر الشحن|أسعار|شحن|شحنة|حاوية|حاويات|ميناء|بوليصة|تخليص|حجز|كونتينر|جمارك/;
const NO_REPLY = /(^|[^a-z])(no-?reply|donotreply|mailer-daemon|postmaster|notifications?)@/i;
const NOISE = /\b(unsubscribe|newsletter|out of office|automatic reply|auto-?reply|delivery status notification|undeliverable)\b|إلغاء الاشتراك|رد تلقائي|خارج المكتب/i;

/** The share of the letters that are not Latin (Arabic, Chinese, Cyrillic…): the rules read English only. */
function nonLatinShare(text: string): number {
  const letters = [...text].filter((c) => /\p{L}/u.test(c));
  return letters.length ? letters.filter((c) => !/\p{Script=Latin}/u.test(c)).length / letters.length : 0;
}

/**
 * Why a mail the rules could not read as an enquiry might still be one (so a person looks), or null when it is plainly not. Only asked when no
 * language model is set up: with one, its answer stands. Cheap and deliberately inclusive about shipping vocabulary and non-Latin script, and
 * strict about noise (newsletters, automatic replies, no-reply senders), so a person is not shown junk.
 */
/** Automatic or bulk mail that is never a request to us: a no-reply sender, a newsletter, an auto-reply, a bounce. Null when it might be a person writing. */
export function noiseReason(mail: Pick<MailText, 'from' | 'subject' | 'body'>): string | null {
  const text = `${mail.subject}\n${mail.body.slice(0, 4000)}`;
  if (mail.from && NO_REPLY.test(mail.from)) return `automatic mail (a no-reply sender: ${mail.from})`;
  if (NOISE.test(text)) return 'automatic or bulk mail (unsubscribe link, newsletter, auto-reply or bounce)';
  return null;
}

export function mightBeEnquiry(mail: Pick<MailText, 'from' | 'subject' | 'body' | 'attachmentNames'>, ports: PortIndex): string | null {
  const text = `${mail.subject}\n${mail.body.slice(0, 4000)}`;
  if ((mail.from && NO_REPLY.test(mail.from)) || NOISE.test(text)) return null;
  if (ARABIC_SHIPPING.test(text)) return 'It uses Arabic shipping words, and no language model is set up to read Arabic.';
  const share = nonLatinShare(text);
  if (share > 0.4 && text.replace(/\s/g, '').length > 30) return 'It is written mostly in a script the rules cannot read (no language model is set up).';
  const place = ports.names.some((n) => n.length >= 4 && ` ${text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ')} `.includes(` ${n} `));
  const cargo = /\b\d{1,3}\s*[x×*]?\s*(?:20|40|45)\s*['’]?\s*(?:gp|dc|hc|hq|ft|rf|ot)\b|\b\d[\d,.]*\s*(?:kgs?|tons?|tonnes?|cbm|m3|teu|feu)\b|\b(?:fob|cif|exw|cfr|ddp|fcl|lcl)\b/i.test(text);
  if (place && cargo) return 'It names a place and cargo, but could not be read as an enquiry.';
  // Someone plainly asking for a price is never dropped because the rules could not place it: a port we do not have in our table (Santos, Mumbai),
  // a "40ft reefer" with no count, air freight. A false alarm costs a glance; a lost enquiry costs the customer.
  const asks = /\b(?:quot(?:e|es|ation|ing)|rfq|rate request|rates?\b[^.\n]{0,20}\b(?:for|from|to)|pls quote|please quote|can you ship|how much (?:to|for|would)|price for|cost (?:to|of) ship)/i.test(text);
  const cargoLoose = cargo || /\b(?:20|40|45)\s*['’]?\s*(?:ft|gp|dc|hc|hq|rf|ot|foot|footer)\b|\b(?:reefer|pallets?|cartons?|containers?|air ?freight|sea ?freight|cargo|shipment)\b/i.test(text);
  if (asks && (place || cargoLoose)) return place ? 'It asks for a price and names a place we know, but could not be read as an enquiry.' : 'It asks for a price, but names no port in our table (or the route could not be read).';
  return null;
}
