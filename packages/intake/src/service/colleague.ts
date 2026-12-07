import type { Tx } from '@spot/db';
import { addTimeline, audit, loadInsideCheck, stampFooter, assertNoPlaceholder } from '@spot/kernel';
import type { FlagKindCargo } from '@spot/kernel/cargo';
export { loadInsideCheck };

/**
 * ASK A COLLEAGUE (decision 48). A coordinator asks a colleague INSIDE the company a question about an RFQ, by a mail MARSA only DRAFTS: an rfq_message of kind 'colleague_question' that a PERSON reads and sends through the ONE
 * Send route (every check there applies). This file never sends and cannot: it writes a draft and a row in colleague_question.
 *   - INSIDE ONLY: the address must be a registered (active) user of the company or an address on one of the company's own domains (company_domain; a public webmail domain never counts). Anything else is refused here,
 *     again when the draft is edited, and again at Send.
 *   - the colleague's reply links to the RFQ by its thread (rfq_mail_link / rfq_mail_ref, written by the intake as for every reply); `noteColleagueReply` is the one hook that marks the question as replied.
 *     The reply's TEXT is neither read nor stored. NO model reads it. The coordinator ENTERS the answer (at most 500 characters, plus a yes/no or a figure where the template has one), recorded with who, when and
 *     from which colleague mail (rfq_mail_ref).
 *   - a colleague mail MAY name the customer (it is inside the company): the partner "no customer" check is for partner kinds only.
 */
export const TEMPLATES = ['space_cutoff', 'cargo_acceptance', 'duty_estimate', 'customer_account', 'other'] as const;
export type ColleagueTemplate = (typeof TEMPLATES)[number];
/** What structured answer a template carries: a yes or no, a figure with its unit, or none. */
export const STRUCTURED: Record<ColleagueTemplate, 'yes_no' | 'figure' | null> = { space_cutoff: 'yes_no', cargo_acceptance: 'yes_no', duty_estimate: 'figure', customer_account: 'yes_no', other: null };
export const ANSWER_MAX = 500;
export const NOTE_MAX = 500;

export class ColleagueError extends Error {
  /** `message` may hold `{address}`: the screen fills it (in either language) from `params`. */
  constructor(readonly code: 'outside_address' | 'bad_address' | 'bad_template' | 'note_needed' | 'not_found' | 'not_sent' | 'already_answered' | 'bad_answer' | 'closed', message: string, readonly params: Record<string, string | number> = {}) { super(message); }
}

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
/** Throws ColleagueError unless every address is a well-formed INSIDE address. */
export async function mustBeInside(tx: Tx, addresses: string[]): Promise<void> {
  const inside = await loadInsideCheck(tx);
  for (const a of addresses) {
    if (!EMAIL.test(a)) throw new ColleagueError('bad_address', '“{address}” is not an email address.', { address: a });
    if (!inside(a)) throw new ColleagueError('outside_address', '{address} is not inside the company. A question to a colleague goes only to a person of the company or an address on its own domains.', { address: a });
  }
}

interface Facts { reference: string; mode: string | null; origin: string; destination: string; equipment: string; ready: string | null; goods: string | null; customer: string | null; weight: number | null; volume: number | null }
async function factsOf(tx: Tx, rfqId: string): Promise<Facts> {
  const r = (await tx.query(
    `SELECT r.reference, r.goods, r.weight_kg, r.volume_cbm, to_char(r.ready_date, 'YYYY-MM-DD') AS ready, c.name AS customer,
            l.mode, coalesce(l.origin_text, l.origin_locode, '') AS origin, coalesce(l.dest_text, l.dest_locode, '') AS dest, l.equipment
       FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
       LEFT JOIN LATERAL (SELECT * FROM rfq_lane WHERE rfq_id = r.id ORDER BY seq LIMIT 1) l ON true WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) throw new ColleagueError('not_found', 'This RFQ could not be found.');
  const e = (r.equipment ?? {}) as Record<string, unknown>;
  const eq = [e.count && e.container_type ? `${e.count} x ${e.container_type}` : e.container_type, e.cbm ? `${e.cbm} cbm` : null, e.kg ? `${e.kg} kg` : null, e.pallets ? `${e.pallets} pallets` : null].filter(Boolean).join(', ');
  return { reference: r.reference, mode: r.mode ?? null, origin: r.origin, destination: r.dest, equipment: eq, ready: r.ready ?? null, goods: r.goods ?? null, customer: r.customer ?? null, weight: r.weight_kg == null ? null : Number(r.weight_kg), volume: r.volume_cbm == null ? null : Number(r.volume_cbm) };
}

/** The templated mail (English). A colleague mail may name the customer. The sender's own footer and signature are added by the usual machinery, not here. */
export function colleagueMail(template: ColleagueTemplate, f: Facts, note: string | null, context: string | null): { subject: string; body: string } {
  const lane = [f.origin && f.destination ? `${f.origin} to ${f.destination}` : null, f.mode, f.equipment || null].filter(Boolean).join(', ');
  const cargo = [f.goods, f.weight ? `${f.weight} kg` : null, f.volume ? `${f.volume} cbm` : null].filter(Boolean).join(', ');
  const head = `Hello,\n\nA question about ${f.reference}${lane ? ` (${lane})` : ''}.`;
  const ask: Record<ColleagueTemplate, [string, string]> = {
    space_cutoff: ['Space and cut-off', `Is there space for this shipment${f.ready ? `, ready ${f.ready}` : ''}, and what is the cut-off?${cargo ? `\nCargo: ${cargo}.` : ''}`],
    cargo_acceptance: ['Cargo acceptance', `Can we accept this cargo?${cargo ? `\nCargo: ${cargo}.` : ''}${context ? `\n${context}` : ''}`],
    duty_estimate: ['Duty estimate', `What duty and taxes should we expect at ${f.destination || 'destination'}${f.goods ? ` for ${f.goods}` : ''}?${cargo ? `\nCargo: ${cargo}.` : ''}`],
    customer_account: ['Customer account status', `What is the account status of ${f.customer ?? 'the customer'} (credit, anything overdue)?`],
    other: ['Question', ''],
  };
  const [title, line] = ask[template];
  const parts = [head, line, note ? note : null, 'Please reply to this mail. Thank you.'].filter((x) => x && x.length);
  return { subject: `[${f.reference}] ${title}`, body: parts.join('\n\n') };
}

/**
 * Makes the DRAFT. `toAddress` must be inside the company (else ColleagueError outside_address, nothing written). The person reads it on the RFQ page and sends it through the Send route.
 * `context` is the one plain fact line a cargo flag adds (the figure and its limit, from the flag the button sits beside).
 */
export async function draftColleagueQuestion(tx: Tx, a: { rfqId: string; userId: string; actor: string; template: ColleagueTemplate; toAddress: string; note?: string | null; flagKind?: FlagKindCargo | null; context?: string | null; mailboxId?: string | null }): Promise<{ questionId: string; messageId: string }> {
  if (!(TEMPLATES as readonly string[]).includes(a.template)) throw new ColleagueError('bad_template', 'Choose one of the questions.');
  const to = a.toAddress.trim().toLowerCase();
  await mustBeInside(tx, [to]);
  const note = (a.note ?? '').trim().slice(0, NOTE_MAX) || null;
  if (a.template === 'other' && !note) throw new ColleagueError('note_needed', 'Write your question.');
  const f = await factsOf(tx, a.rfqId);
  const mail = colleagueMail(a.template, f, note, (a.context ?? '').slice(0, 300) || null);
  assertNoPlaceholder('a draft', [mail.subject, mail.body]);   // name shield (decision 28)
  const made = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, mailbox_id, created_by)
     VALUES (app_current_tenant(), $1, 'colleague_question', 'draft', 'manual', $2, '{}', $3, $4, 'en', $5, $6) RETURNING id`,
    [a.rfqId, [to], mail.subject.slice(0, 300), mail.body, a.mailboxId ?? null, a.actor])).rows[0];
  await stampFooter(tx, made.id, 'rfq.colleague_question', a.userId);   // the sender's own footer is stored WITH the draft (migration 0043); the hash covers it
  const q = (await tx.query(
    `INSERT INTO colleague_question (tenant_id, rfq_id, message_id, template, flag_kind, to_addr, asked_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id`,
    [a.rfqId, made.id, a.template, a.flagKind ?? null, to, a.userId])).rows[0];
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'colleague.asked', data: { template: a.template, messageId: made.id } });
  await audit(tx, { actor: a.actor, action: 'colleague.asked', entity: 'colleague_question', entityId: q.id, data: { template: a.template, flag: a.flagKind ?? null } });
  return { questionId: q.id, messageId: made.id };
}

export type ColleagueState = 'draft' | 'waiting' | 'replied' | 'answered' | 'closed';
export interface ColleagueQuestionView {
  id: string; messageId: string; template: ColleagueTemplate; flagKind: string | null; to: string; state: ColleagueState; askedBy: string | null; askedAt: string; repliedAt: string | null;
  structured: 'yes_no' | 'figure' | null;
  answer: { text: string; yesNo: 'yes' | 'no' | null; figure: number | null; unit: string | null; by: string | null; at: string; fromMail: boolean } | null;
}
const STATE_SQL = `CASE WHEN q.answered_at IS NOT NULL THEN 'answered' WHEN q.replied_at IS NOT NULL THEN 'replied' WHEN m.status = 'sent' THEN 'waiting' WHEN m.status IN ('draft', 'sending', 'failed') THEN 'draft' ELSE 'closed' END`;

/** The questions of one RFQ, newest first. Reads only. */
export async function colleagueQuestions(tx: Tx, rfqId: string): Promise<ColleagueQuestionView[]> {
  const rows = (await tx.query(
    `SELECT q.*, ${STATE_SQL} AS state, a.display_name AS asked_by_name, b.display_name AS answered_by_name
       FROM colleague_question q JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id
       LEFT JOIN app_user a ON a.id = q.asked_by AND a.tenant_id = q.tenant_id LEFT JOIN app_user b ON b.id = q.answered_by AND b.tenant_id = q.tenant_id
      WHERE q.rfq_id = $1 ORDER BY q.asked_at DESC, q.id`, [rfqId])).rows;
  return rows.map((r) => ({
    id: r.id, messageId: r.message_id, template: r.template, flagKind: r.flag_kind, to: r.to_addr, state: r.state as ColleagueState, askedBy: r.asked_by_name ?? null, askedAt: new Date(r.asked_at).toISOString(),
    repliedAt: r.replied_at ? new Date(r.replied_at).toISOString() : null, structured: STRUCTURED[r.template as ColleagueTemplate],
    answer: r.answered_at ? { text: r.answer_text, yesNo: r.answer_yes_no ?? null, figure: r.answer_figure == null ? null : Number(r.answer_figure), unit: r.answer_unit ?? null, by: r.answered_by_name ?? null, at: new Date(r.answered_at).toISOString(), fromMail: !!r.answer_ref_id } : null,
  }));
}

/** For the inbox rows and the to-do: per RFQ, how many questions wait on a colleague ('waiting') and how many have a reply the coordinator has not entered ('replied'). */
export async function colleagueCounts(tx: Tx, rfqIds: string[]): Promise<Map<string, { waiting: number; replied: number; since: string | null }>> {
  const out = new Map<string, { waiting: number; replied: number; since: string | null }>();
  if (!rfqIds.length) return out;
  const rows = (await tx.query(
    `SELECT q.rfq_id, count(*) FILTER (WHERE s.state = 'waiting')::int AS waiting, count(*) FILTER (WHERE s.state = 'replied')::int AS replied, min(q.asked_at) FILTER (WHERE s.state IN ('waiting', 'replied')) AS since
       FROM colleague_question q JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id,
            LATERAL (SELECT ${STATE_SQL} AS state) s
      WHERE q.rfq_id = ANY($1::uuid[]) GROUP BY q.rfq_id`, [rfqIds])).rows;
  for (const r of rows) if (r.waiting || r.replied) out.set(r.rfq_id, { waiting: r.waiting, replied: r.replied, since: r.since ? new Date(r.since).toISOString() : null });
  return out;
}

/**
 * The hook the intake calls when a mail that belongs to an RFQ came from someone INSIDE the company (role 'inside') and was linked to it by its thread. If a question of that RFQ is waiting for a reply, it is
 * marked replied (the identifiers of the mail are the rfq_mail_ref row `refId`; the text is not read) and the coordinator who holds the RFQ gets ONE alert. Which question: the one whose sent Message-ID the reply
 * answers (`headerHashes`), else the one addressed to the sender, else the only one waiting. A colleague who is not the one asked may answer too: it is the same RFQ's thread.
 */
export async function answersColleagueQuestion(tx: Tx, a: { rfqId: string; headerHashes: string[] }): Promise<boolean> {
  if (!a.headerHashes.length) return false;
  return (await tx.query(
    `SELECT 1 FROM colleague_question q JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id
      WHERE q.rfq_id = $1 AND m.status = 'sent' AND m.rfc_message_id_hash = ANY($2::text[]) LIMIT 1`, [a.rfqId, a.headerHashes])).rowCount! > 0;
}

export async function noteColleagueReply(tx: Tx, a: { rfqId: string; fromAddress: string; headerHashes: string[]; refId: string | null; /** Not from an inside address: only a reply that names the sent question's Message-ID counts. */ strict?: boolean; now?: Date }): Promise<{ questionId: string } | null> {
  const open = (await tx.query(
    `SELECT q.id, q.to_addr, m.rfc_message_id_hash FROM colleague_question q JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id
      WHERE q.rfq_id = $1 AND q.replied_at IS NULL AND q.answered_at IS NULL AND m.status = 'sent' ORDER BY q.asked_at FOR UPDATE OF q`, [a.rfqId])).rows;
  if (!open.length) return null;
  const from = a.fromAddress.toLowerCase();
  const hit = open.find((q) => q.rfc_message_id_hash && a.headerHashes.includes(String(q.rfc_message_id_hash).trim())) ?? (a.strict ? null : open.find((q) => q.to_addr === from) ?? (open.length === 1 ? open[0] : null));
  if (!hit) return null;
  const now = a.now ?? new Date();
  await tx.query(`UPDATE colleague_question SET replied_at = $2, reply_ref_id = $3 WHERE id = $1`, [hit.id, now, a.refId]);
  const rfq = (await tx.query(`SELECT reference, assignee_id FROM rfq WHERE id = $1`, [a.rfqId])).rows[0];
  const who = rfq?.assignee_id ?? (await tx.query(`SELECT asked_by FROM colleague_question WHERE id = $1`, [hit.id])).rows[0]?.asked_by;
  if (who) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'colleague_answered', $2, $3)`, [who, a.rfqId, `${rfq.reference}: a colleague replied. Enter the answer on the RFQ.`]);
  await addTimeline(tx, { rfqId: a.rfqId, actor: 'system:intake', kind: 'colleague.replied', data: {} });
  await audit(tx, { actor: 'system:intake', action: 'colleague.replied', entity: 'colleague_question', entityId: hit.id, data: {} });
  return { questionId: hit.id };
}

/** The coordinator ENTERS the answer. Only for a question whose mail was sent; once. `yesNo` for a yes/no template, `figure` and `unit` for the duty estimate; the text is always needed (at most 500 characters). */
export async function enterAnswer(tx: Tx, a: { rfqId: string; questionId: string; userId: string; actor: string; text: string; yesNo?: 'yes' | 'no' | null; figure?: number | null; unit?: string | null; now?: Date }): Promise<ColleagueQuestionView> {
  const q = (await tx.query(
    `SELECT q.*, m.status AS message_status FROM colleague_question q JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id WHERE q.id = $1 AND q.rfq_id = $2 FOR UPDATE OF q`, [a.questionId, a.rfqId])).rows[0];
  if (!q) throw new ColleagueError('not_found', 'This question could not be found.');
  if (q.answered_at) throw new ColleagueError('already_answered', 'This question was answered already.');
  if (q.message_status !== 'sent') throw new ColleagueError('not_sent', 'The question has not been sent yet. Send it first.');
  const text = a.text.replace(/\s+/g, ' ').trim();
  if (!text) throw new ColleagueError('bad_answer', 'Write the answer in a few words.');
  if (Array.from(text).length > ANSWER_MAX) throw new ColleagueError('bad_answer', 'The answer is at most 500 characters.');
  const kind = STRUCTURED[q.template as ColleagueTemplate];
  if (a.yesNo && kind !== 'yes_no') throw new ColleagueError('bad_answer', 'This question has no yes or no.');
  if ((a.figure != null || a.unit) && kind !== 'figure') throw new ColleagueError('bad_answer', 'This question has no figure.');
  if (a.figure != null && !(Number.isFinite(a.figure) && a.figure >= 0 && a.figure < 1e9)) throw new ColleagueError('bad_answer', 'The figure is not a valid number.');
  const unit = (a.unit ?? '').trim();
  if (unit && !/^[A-Za-z%/ ]{1,12}$/.test(unit)) throw new ColleagueError('bad_answer', 'The unit is up to 12 letters (for example USD or %).');
  const now = a.now ?? new Date();
  await tx.query(
    `UPDATE colleague_question SET answer_text = $2, answer_yes_no = $3, answer_figure = $4, answer_unit = $5, answered_by = $6, answered_at = $7, answer_ref_id = $8 WHERE id = $1`,
    [q.id, text, a.yesNo ?? null, a.figure ?? null, unit || null, a.userId, now, q.reply_ref_id ?? null]);
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'colleague.answered', data: { template: q.template, fromMail: !!q.reply_ref_id } });
  await audit(tx, { actor: a.actor, action: 'colleague.answered', entity: 'colleague_question', entityId: q.id, data: { template: q.template, fromMail: !!q.reply_ref_id } });
  return (await colleagueQuestions(tx, a.rfqId)).find((x) => x.id === q.id)!;
}
