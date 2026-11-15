import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, JOB_FIELDS, jobRow, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { STAGES } from '../stages.ts';
import { blocks, FIELD_LABEL, missingFor, type Ambiguity, type Missing } from './ambiguity.ts';
import { readFields, type EnquiryContext } from './enquiry.ts';
import type { MailText } from './ports.ts';
import { stripQuoted } from './quotes.ts';
import { AUTOMATION, companyName, startSourcing } from './sourcing.ts';
import { countryName, parseLooseDate } from './text.ts';

/**
 * What the Sales flow does with the mail around an enquiry, all as DRAFTS and proposals a person confirms (nothing is sent or changed
 * silently):
 *   - questions: what is missing or could mean two things, as one reply the customer can answer;
 *   - the customer's answers, read and applied, after which the rate requests can start;
 *   - an amendment: the changes the customer asks for, shown side by side, applied with one click;
 *   - a status question: a drafted answer from where the job stands.
 */

export interface OpenQuestions { ambiguities: Ambiguity[] }
export interface PendingAmendment {
  mail_hash: string; from: string; at: string; reason: string;
  changes: Record<string, { from: unknown; to: unknown }>; ambiguities: Ambiguity[]; replaces_earlier?: boolean;
}

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
export const openQuestions = (job: Pick<JobRow, 'details'>): OpenQuestions => ({ ambiguities: (asObj(job.details).open_questions as OpenQuestions | undefined)?.ambiguities ?? [] });
export const pendingAmendment = (job: Pick<JobRow, 'details'>): PendingAmendment | null => (asObj(job.details).pending_amendment as PendingAmendment | undefined) ?? null;

async function setDetails(tx: Tx, jobId: string, patch: Record<string, unknown>): Promise<void> {
  await tx.query(`UPDATE job SET details = (details || $2::jsonb) - $3::text[], updated_at = now() WHERE id = $1`,
    [jobId, JSON.stringify(Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))), Object.entries(patch).filter(([, v]) => v === undefined).map(([k]) => k)]);
}

/** Which job columns to set from {field: value}. Only the shipment fields; never anything else. */
async function setFields(tx: Tx, jobId: string, fields: Record<string, unknown>): Promise<void> {
  const keys = Object.keys(fields).filter((k) => (JOB_FIELDS as readonly string[]).includes(k));
  if (!keys.length) return;
  await tx.query(`UPDATE job SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [jobId, ...keys.map((k) => fields[k])]);
}

const place = (c: string | null, p: string | null) => [p, countryName(c) ?? c].filter(Boolean).join(', ');

// ── the questions ──

export function clarificationMessage(job: JobRow, company: string, missing: Missing[], amb: Ambiguity[]): { subject: string; body: string } {
  const lines: string[] = [];
  for (const a of amb) {
    const what = FIELD_LABEL[a.field] ?? a.field;
    lines.push(a.options.length
      ? `You wrote “${a.said}” for the ${what}. Did you mean ${a.options.map((o) => o.label).join(', or ')}?`
      : `Please confirm the ${what} (you wrote “${a.said}”).`);
  }
  for (const m of missing) lines.push(m.question);
  return {
    subject: `[${job.reference}] A few questions about your enquiry`,
    body: [
      `Dear ${job.customer_name ?? 'Sir/Madam'},`, '',
      `Thank you for your enquiry (${job.reference}). So that we can ask our partners for the right rates, please help us with ${lines.length === 1 ? 'one point' : 'a few points'}:`, '',
      ...lines.map((l, i) => `${i + 1}. ${l}`), '',
      `You can answer in a line each. Please reply to this email and keep ${job.reference} in the subject.`, '',
      'Best regards,', company,
    ].join('\n'),
  };
}

/** Writes (or refreshes) the one open clarification draft for the job; withdraws it when nothing is left to ask. */
export async function refreshClarification(tx: Tx, actor: Actor, job: JobRow, missing: Missing[], amb: Ambiguity[]): Promise<'drafted' | 'updated' | 'withdrawn' | 'none'> {
  if (!missing.length && !amb.length) {
    const w = await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'enquiry_clarification' AND status = 'draft'`, [job.id]);
    return w.rowCount ? 'withdrawn' : 'none';
  }
  const m = clarificationMessage(job, await companyName(tx), missing, amb);
  const updated = await tx.query(`UPDATE job_message SET subject = $2, body = $3 WHERE job_id = $1 AND kind = 'enquiry_clarification' AND status = 'draft' RETURNING id`, [job.id, m.subject, m.body]);
  if (updated.rowCount) return 'updated';
  const r = await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'enquiry_clarification', $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [job.id, job.customer_email ? [job.customer_email] : [], m.subject, m.body, actor.label]);
  if (!r.rowCount) return 'none';
  await addEvent(tx, job.id, {
    department: 'sales', kind: 'enquiry.clarification_drafted', actor: actor.label,
    summary: `${amb.length ? `${amb.length} thing${amb.length === 1 ? ' is' : 's are'} unclear` : ''}${amb.length && missing.length ? ' and ' : ''}${missing.length ? `${missing.length} detail${missing.length === 1 ? ' is' : 's are'} missing` : ''}. A reply asking the customer is drafted${job.customer_email ? '' : ' (no customer email on the job: add one)'}. Review it and send it.`,
    data: { ambiguous: amb.map((a) => a.field), missing: missing.map((x) => x.field) },
  });
  return 'drafted';
}

/** After an enquiry (or an answer or an amendment): what is unclear, what is missing, and whether the rate requests may start. */
export async function assessAndAsk(tx: Tx, actor: Actor, jobId: string, now: Date, opts: { startWhenReady?: boolean; round?: 'first' | 'again' } = {}): Promise<{ missing: Missing[]; ambiguities: Ambiguity[]; blocked: boolean; drafted: number; note: string | null; clarification: string }> {
  const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0] as JobRow);
  const ambiguities = openQuestions(job).ambiguities;
  const missing = missingFor(job, ambiguities.map((a) => a.field));
  const blocked = blocks(missing, ambiguities);
  // The first questions ask for everything missing; later rounds ask again only about what still blocks the job (no nagging for optional details).
  const toAsk = opts.round === 'again' ? missing.filter((m) => m.blocking) : missing;
  const clarification = await refreshClarification(tx, actor, job, toAsk, ambiguities);
  let drafted = 0;
  let note: string | null = null;
  if (!blocked && opts.startWhenReady !== false && job.current_department === 'sales' && job.status === 'open' && job.stage === 'enquiry') {
    try {
      const s = await startSourcing(tx, AUTOMATION, jobId, now);
      drafted = s.drafted;
      note = s.noPartners ? 'no partner on this route' : null;
    } catch (e) {
      if (!(e instanceof WorkflowError)) throw e;
      note = e.message;
    }
  } else if (blocked) {
    note = 'waiting for the customer to answer the questions';
    await addEvent(tx, jobId, { department: 'sales', kind: 'sourcing.held', actor: actor.label, summary: 'Rate requests are held until the route is clear. Nothing is guessed: the questions above ask the customer.' }).catch(() => undefined);
  }
  return { missing, ambiguities, blocked, drafted, note, clarification };
}

// ── the customer's answers ──

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const has = (text: string, phrase: string) => !!phrase && ` ${text} `.includes(` ${norm(phrase)} `);

/** Which one choice the reply names, or null when it names none or several. */
export function pickOption(a: Ambiguity, reply: string, today: Date): { value: string; label: string } | null {
  const text = norm(reply);
  const hit = a.options.filter((o) => {
    if (a.field === 'weight_kg') {
      const metric = o.label.includes('metric');
      if (/\b(metric|tonnes?|mt)\b/.test(text) && metric) return true;
      if (/\b(us|short|american)\b/.test(text) && !metric) return true;
      return has(text, o.value) || has(text, Number(o.value).toLocaleString('en-US'));
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(o.value)) {
      // A date with no year ("4 March") means the year of the option: the customer is answering the question we asked.
      return [...reply.matchAll(/\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}(?:,?\s+\d{4})?|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?/g)].some((m) => {
        const d = parseLooseDate(m[0], today);
        return d != null && (/\d{4}/.test(m[0]) ? d === o.value : d.slice(5) === o.value.slice(5));
      });
    }
    const name = o.label.replace(/\(.*?\)/g, '').trim();
    const code = /\(([A-Z0-9]{3,6})\)/.exec(o.label)?.[1];
    return has(text, o.value) || has(text, name) || (!!code && has(text, code));
  });
  return hit.length === 1 ? hit[0]! : null;
}

/**
 * The customer's reply to our questions: the choices they made are applied, anything else they stated that we were missing is filled in,
 * and what is still open is asked again. Never overwrites a value we already have. When nothing blocks any more the rate requests start.
 */
export async function applyAnswers(tx: Tx, jobId: string, mail: MailText, ctx: EnquiryContext, now: Date): Promise<{ set: string[]; stillOpen: number; drafted: number }> {
  const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0] as JobRow);
  const reply = stripQuoted(mail.body);
  const set: Record<string, unknown> = {};
  const open: Ambiguity[] = [];
  for (const a of openQuestions(job).ambiguities) {
    const pick = a.options.length ? pickOption(a, reply, ctx.today) : null;
    if (!pick) { open.push(a); continue; }
    set[a.field] = a.field === 'weight_kg' ? Number(pick.value) : pick.value;
  }
  // Whatever else they stated that we were missing (not what we already have, and not what is still in doubt).
  const read = await readFields({ ...mail, body: reply }, ctx);
  if (read) {
    const doubtful = new Set(open.map((a) => a.field));
    for (const [k, v] of Object.entries(read.fields)) {
      if (v != null && (job as unknown as Record<string, unknown>)[k] == null && !(k in set) && !doubtful.has(k)) set[k] = v;
    }
    for (const a of read.ambiguities) if (!open.some((x) => x.field === a.field) && !(a.field in set)) open.push(a);
  }
  // A port named for a country we did not have yet brings the country with it.
  if (Object.keys(set).length) await setFields(tx, jobId, set);
  await setDetails(tx, jobId, { open_questions: { ambiguities: open } });
  const names = Object.keys(set).map((k) => FIELD_LABEL[k] ?? k);
  await addEvent(tx, jobId, {
    department: 'sales', kind: 'enquiry.answered', actor: AUTOMATION.label,
    summary: names.length ? `The customer answered: ${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} now filled in.${open.length ? ` Still unclear: ${open.map((a) => FIELD_LABEL[a.field] ?? a.field).join(', ')}.` : ''}` : 'The customer replied, but nothing we asked about could be read from it. Please read their email.',
    data: { set: Object.keys(set), still_open: open.map((a) => a.field) },
  });
  await audit(tx, { actor: AUTOMATION.label, action: 'enquiry.answered', entity: 'job', entityId: jobId, data: { set: Object.keys(set) } });
  const r = await assessAndAsk(tx, AUTOMATION, jobId, now, { round: 'again' });
  return { set: Object.keys(set), stillOpen: r.ambiguities.length + r.missing.filter((m) => m.blocking).length, drafted: r.drafted };
}

// ── amendments ──

const same = (a: unknown, b: unknown) => (a == null || b == null ? a == b : typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : String(a).trim().toLowerCase() === String(b).trim().toLowerCase());
const TRACKED = JOB_FIELDS.filter((f) => !['customer_name', 'customer_email', 'direction'].includes(f));

/** The changes a customer's mail asks for, held for one click. Never applied silently: the partners may already have priced the old details. */
export async function proposeAmendment(tx: Tx, job: JobRow, mail: MailText, ctx: EnquiryContext, mailHash: string, from: string, reason: string, now: Date): Promise<'proposed' | 'no_change'> {
  const read = await readFields({ ...mail, body: stripQuoted(mail.body) }, ctx);
  const changes: PendingAmendment['changes'] = {};
  for (const f of TRACKED) {
    const to = (read?.fields as Record<string, unknown> | undefined)?.[f];
    const was = (job as unknown as Record<string, unknown>)[f];
    if (to != null && !same(was, to)) changes[f] = { from: was ?? null, to };
  }
  const ambiguities = read?.ambiguities ?? [];
  const dept = job.current_department;
  if (!Object.keys(changes).length && !ambiguities.length) {
    await addEvent(tx, job.id, { department: dept, kind: 'amendment.no_change', actor: AUTOMATION.label, summary: `The customer wrote about this job (${reason}), but nothing in it differs from the details we have. Please read their email.` });
    return 'no_change';
  }
  const earlier = pendingAmendment(job);
  const pending: PendingAmendment = { mail_hash: mailHash, from, at: now.toISOString(), reason, changes, ambiguities, ...(earlier ? { replaces_earlier: true } : {}) };
  await setDetails(tx, job.id, { pending_amendment: pending });
  const list = Object.entries(changes).map(([f, c]) => `${FIELD_LABEL[f] ?? f}: ${show(f, c.from)} → ${show(f, c.to)}`);
  await addEvent(tx, job.id, {
    department: dept, kind: 'amendment.proposed', actor: AUTOMATION.label,
    summary: `The customer asks for changes${list.length ? ` (${list.join('; ')})` : ''}${ambiguities.length ? `; ${ambiguities.length} point${ambiguities.length === 1 ? ' is' : 's are'} unclear` : ''}. Nothing is changed yet: review and apply or dismiss.${earlier ? ' This replaces their earlier request.' : ''}`,
    data: { changes, ambiguous: ambiguities.map((a) => a.field) },
  });
  return 'proposed';
}

function show(field: string, v: unknown): string {
  if (v == null || v === '') return 'not set';
  if (field.endsWith('_country')) return countryName(String(v)) ?? String(v);
  if (field === 'weight_kg') return `${Number(v).toLocaleString('en-US')} kg`;
  if (field === 'volume_cbm') return `${v} cbm`;
  return String(v);
}

/** One click: the proposed changes become the job's details. Only while the job is still in Sales; after that the file is changed by hand. */
export async function applyAmendment(tx: Tx, actor: Actor, jobId: string): Promise<JobRow> {
  const job = await lockJob(tx, actor, jobId);
  const p = pendingAmendment(job);
  if (!p) throw new WorkflowError('conflict', 'There is nothing to apply.');
  if (job.current_department !== 'sales' || job.status !== 'open') throw new WorkflowError('conflict', 'This job has moved on from Sales. Change the details by hand where it is now, then dismiss this.');
  await setFields(tx, jobId, Object.fromEntries(Object.entries(p.changes).map(([k, c]) => [k, c.to])));
  const stillAmbiguous = [...openQuestions(job).ambiguities.filter((a) => !(a.field in p.changes)), ...p.ambiguities.filter((a) => !(a.field in p.changes))];
  await setDetails(tx, jobId, { pending_amendment: undefined, open_questions: { ambiguities: stillAmbiguous } });
  const warn: string[] = [];
  if ((await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'rfq' AND status = 'sent' LIMIT 1`, [jobId])).rows[0]) warn.push('partners were already asked for rates with the old details: check whether to ask them again');
  if ((await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'customer_quote' AND status = 'sent' LIMIT 1`, [jobId])).rows[0]) warn.push('a quotation was already sent: it may need redrafting');
  await addEvent(tx, jobId, {
    department: 'sales', kind: 'amendment.applied', actor: actor.label,
    summary: `Applied the customer's changes: ${Object.entries(p.changes).map(([f, c]) => `${FIELD_LABEL[f] ?? f} ${show(f, c.from)} → ${show(f, c.to)}`).join('; ')}.${warn.length ? ` Note: ${warn.join('; ')}.` : ''}`,
    data: { changes: p.changes },
  });
  await audit(tx, { actor: actor.label, action: 'job.amendment_applied', entity: 'job', entityId: jobId, data: { changes: p.changes } });
  if (stillAmbiguous.length) await assessAndAsk(tx, actor, jobId, new Date(), { startWhenReady: false, round: 'again' });
  return jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0] as JobRow);
}

export async function dismissAmendment(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  const job = await lockJob(tx, actor, jobId);
  if (!pendingAmendment(job)) throw new WorkflowError('conflict', 'There is nothing to dismiss.');
  await setDetails(tx, jobId, { pending_amendment: undefined });
  await addEvent(tx, jobId, { department: job.current_department, kind: 'amendment.dismissed', actor: actor.label, summary: 'The customer’s requested changes were dismissed. Nothing was changed.' });
}

// ── a status question ──

/** Where the job stands, in words for the customer (the stage names and hints on the screen are for our own staff). */
const FOR_CUSTOMER: Record<string, string> = {
  enquiry: 'We have your enquiry and are getting rates for it.', sourcing: 'We have asked our partners for rates and are waiting for their answers.',
  compare: 'We have the rates and are preparing your quotation.', quote: 'We are preparing your quotation.', awaiting: 'Our quotation has been sent to you and we are waiting for your decision.',
  booked: 'Your booking is confirmed and the shipment file is being opened.',
  file_opened: 'We are collecting and checking the shipping documents.', documents: 'The shipping documents are in order.',
  awaiting_departure: 'The documents are in order and we are waiting for the vessel to sail.', in_transit: 'Your cargo is on its way.',
  arrival_notice: 'The vessel is arriving and the arrival notice has been issued.', delivery_order: 'The delivery order has been released.',
  declaration_prep: 'We are preparing the customs declaration.', submitted: 'The customs declaration has been submitted.', inspection: 'Customs is reviewing the shipment.',
  duty_paid: 'Customs duty has been paid.', released: 'Customs has released the cargo.',
  planning: 'We are arranging the truck for delivery.', port_appointment: 'The port appointment is booked.', in_delivery: 'Your cargo is out for delivery.',
  delivered: 'Your cargo has been delivered.', empty_return: 'Your cargo has been delivered and the container returned.',
  charges: 'Your cargo is delivered and we are preparing the invoice.', invoiced: 'The invoice has been issued.', payment_pending: 'The invoice has been issued and we are waiting for payment.', paid: 'The shipment is complete.',
};

export function statusMessage(job: JobRow, company: string): { subject: string; body: string } {
  const where = FOR_CUSTOMER[job.stage] ?? (STAGES[job.current_department]?.find((s) => s.key === job.stage)?.label ?? 'being handled');
  return {
    subject: `[${job.reference}] Update on your shipment`,
    body: [
      `Dear ${job.customer_name ?? 'Sir/Madam'},`, '',
      `Thank you for your message about ${job.reference} (${place(job.origin_country, job.origin_port)} → ${place(job.destination_country, job.destination_port)}).`, '',
      `Where it stands: ${where}`, '',
      'We will write again at the next step. If you need anything sooner, just reply to this email.', '',
      'Best regards,', company,
    ].join('\n'),
  };
}

/** A drafted answer to "where is my shipment?". One open draft per job; a person reviews it and sends it. */
export async function draftStatusReply(tx: Tx, job: JobRow): Promise<boolean> {
  const m = statusMessage(job, await companyName(tx));
  const r = await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'status_update', $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [job.id, job.customer_email ? [job.customer_email] : [], m.subject, m.body, AUTOMATION.label]);
  return !!r.rowCount;
}
