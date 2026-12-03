import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, JOB_FIELDS, jobRow, lockJob, WorkflowError, type Actor, type JobInput, type JobRow } from '../jobs.ts';
import { STAGES } from '../stages.ts';
import { blocks, FIELD_LABEL, missingFor, type Ambiguity, type Assumption, type Missing } from './ambiguity.ts';
import { readFields, type EnquiryContext } from './enquiry.ts';
import type { MailText } from './ports.ts';
import { isReplySubject, stripQuoted } from './quotes.ts';
import { pendingAmendment, type PendingAmendment } from './amendment-types.ts';
import { computeLate, currentLate, proposeLate } from './late.ts';
import { settleLateRequests } from './late-routing.ts';
import { AUTOMATION, companyName, startSourcing } from './sourcing.ts';
import { countryName, parseLooseDate } from './text.ts';
import { templateFor } from '../phase8/config.ts';
import { customerLanguage, DraftLanguageMissing, type DraftLanguage } from '../drafts/language.ts';
import { COUNTRY_CUSTOMS_ADJECTIVE, countryOfPort } from '@marsa/kernel';
import { clearanceCountry } from '../customs-country.ts';
import { composeFromTemplates, type Composed } from '../email-templates/engine.ts';
import { fieldValues, jobFactsForEmail } from '../email-templates/facts.ts';
import { senderVars } from '../email-templates/sender.ts';
import { alertDraft } from '../phase8/notices.ts';
import { noticePreferenceFor } from '../bookings/clients.ts';

/**
 * What the Sales flow does with the mail around an enquiry, all as DRAFTS and proposals a person confirms (nothing is sent or changed
 * silently):
 *   - questions: what is missing or could mean two things, as one reply the customer can answer;
 *   - the customer's answers, read and applied, after which the rate requests can start;
 *   - an amendment: the changes the customer asks for, shown side by side, applied with one click;
 *   - a status question: a drafted answer from where the job stands.
 */

export interface OpenQuestions { ambiguities: Ambiguity[]; assumptions: Assumption[] }
export { pendingAmendment, type PendingAmendment } from './amendment-types.ts';

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
export const openQuestions = (job: Pick<JobRow, 'details'>): OpenQuestions => {
  const q = asObj(job.details).open_questions as Partial<OpenQuestions> | undefined;
  return { ambiguities: q?.ambiguities ?? [], assumptions: q?.assumptions ?? [] };
};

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

export function clarificationMessage(job: JobRow, company: string, missing: Missing[], amb: Ambiguity[], assumed: Assumption[] = []): { subject: string; body: string } {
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
      lines.length
        ? `Thank you for your enquiry (${job.reference}). So that we can ask our partners for the right rates, please help us with ${lines.length === 1 ? 'one point' : 'a few points'}:`
        : `Thank you for your enquiry (${job.reference}). We are asking our partners for rates now.`,
      '',
      ...lines.map((l, i) => `${i + 1}. ${l}`), ...(lines.length ? [''] : []),
      ...(assumed.length ? ['So that we do not hold you up, we have taken the following as written below. Please tell us only if it is wrong:', ...assumed.map((a) => `   - ${assumptionLine(a)}`), ''] : []),
      lines.length ? `You can answer in a line each. Please reply to this email and keep ${job.reference} in the subject.` : `Reply to this email (keeping ${job.reference} in the subject) only if something above is wrong.`, '',
      'Best regards,', company,
    ].join('\n'),
  };
}

const assumptionLine = (a: Assumption) => `${FIELD_LABEL[a.field] ?? a.field}: ${a.taken.label}${a.note && /^“/.test(a.note) ? ` (you wrote “${a.said}”)` : ''}`;

/** Writes (or refreshes) the one open clarification draft for the job; withdraws it when nothing is left to ask. */
export async function refreshClarification(tx: Tx, actor: Actor, job: JobRow, missing: Missing[], amb: Ambiguity[], assumed: Assumption[] = []): Promise<'drafted' | 'updated' | 'withdrawn' | 'none'> {
  if (!missing.length && !amb.length && !assumed.length) {
    const w = await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'enquiry_clarification' AND status = 'draft'`, [job.id]);
    return w.rowCount ? 'withdrawn' : 'none';
  }
  const m = clarificationMessage(job, await companyName(tx), missing, amb, assumed);
  const updated = await tx.query(`UPDATE job_message SET subject = $2, body = $3 WHERE job_id = $1 AND kind = 'enquiry_clarification' AND status = 'draft' RETURNING id`, [job.id, m.subject, m.body]);
  if (updated.rowCount) return 'updated';
  const r = await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'enquiry_clarification', $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [job.id, job.customer_email ? [job.customer_email] : [], m.subject, m.body, actor.label]);
  if (!r.rowCount) return 'none';
  await addEvent(tx, job.id, {
    department: 'sales', kind: 'enquiry.clarification_drafted', actor: actor.label,
    summary: `${[amb.length ? `${amb.length} thing${amb.length === 1 ? ' is' : 's are'} unclear` : '', missing.length ? `${missing.length} detail${missing.length === 1 ? ' is' : 's are'} missing` : '', assumed.length ? `${assumed.length} reading${assumed.length === 1 ? ' was' : 's were'} assumed (${assumed.map((a) => a.note ?? a.field).join('; ')})` : ''].filter(Boolean).join(', ')}. A reply to the customer is drafted${assumed.length ? ', stating what was assumed' : ''}${job.customer_email ? '' : ' (no customer email on the job: add one)'}. Review it and send it.`,
    data: { ambiguous: amb.map((a) => a.field), missing: missing.map((x) => x.field) },
  });
  return 'drafted';
}

/** After an enquiry (or an answer or an amendment): what is unclear, what is missing, and whether the rate requests may start. */
export async function assessAndAsk(tx: Tx, actor: Actor, jobId: string, now: Date, opts: { startWhenReady?: boolean; round?: 'first' | 'again' } = {}): Promise<{ missing: Missing[]; ambiguities: Ambiguity[]; blocked: boolean; drafted: number; note: string | null; clarification: string }> {
  const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0] as JobRow);
  const { ambiguities, assumptions } = openQuestions(job);
  const missing = missingFor(job, ambiguities.map((a) => a.field));
  const blocked = blocks(missing, ambiguities);
  // The first questions ask for everything missing; later rounds ask again only about what still blocks the job (no nagging for optional details).
  const toAsk = opts.round === 'again' ? missing.filter((m) => m.blocking) : missing;
  const clarification = await refreshClarification(tx, actor, job, toAsk, ambiguities, assumptions);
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
  const q = openQuestions(job);
  for (const a of q.ambiguities) {
    const pick = a.options.length ? pickOption(a, reply, ctx.today) : null;
    if (!pick) { open.push(a); continue; }
    set[a.field] = a.field === 'weight_kg' ? Number(pick.value) : pick.value;
  }
  // A reading we took: they confirm it, or name the other one (or a different value), and it is corrected. Silence leaves it as stated.
  const stillAssumed: Assumption[] = [];
  const corrected: string[] = [];
  const fresh = await readFields({ ...mail, subject: '', body: reply }, ctx);
  for (const a of q.assumptions) {
    const pick = a.alternatives.length ? pickOption({ field: a.field, said: a.said, options: [a.taken, ...a.alternatives] }, reply, ctx.today) : null;
    const stated = (fresh?.fields as Record<string, unknown> | undefined)?.[a.field];
    if (pick && pick.value !== a.taken.value) { set[a.field] = a.field === 'weight_kg' ? Number(pick.value) : pick.value; corrected.push(a.field); }
    else if (!pick && stated != null && String(stated) !== a.taken.value && !(a.field in set)) { set[a.field] = stated; corrected.push(a.field); }
    else if (!pick && stated == null) stillAssumed.push(a);
    // picked the reading we took: confirmed, no longer an assumption
  }
  // Whatever else they stated that we were missing (not what we already have, and not what is still in doubt).
  const doubtful = new Set(open.map((a) => a.field));
  const assumedFields = new Set(q.assumptions.map((a) => a.field));
  if (fresh) {
    for (const [k, v] of Object.entries(fresh.fields)) {
      if (v != null && (job as unknown as Record<string, unknown>)[k] == null && !(k in set) && !doubtful.has(k) && !assumedFields.has(k)) set[k] = v;
    }
    for (const a of fresh.ambiguities) if (!open.some((x) => x.field === a.field) && !(a.field in set)) open.push(a);
    for (const a of fresh.assumptions) if (!stillAssumed.some((x) => x.field === a.field) && !(a.field in set) && (job as unknown as Record<string, unknown>)[a.field] == null) stillAssumed.push(a);
  }
  if (Object.keys(set).length) await setFields(tx, jobId, set);
  await setDetails(tx, jobId, { open_questions: { ambiguities: open, assumptions: stillAssumed } });
  const names = Object.keys(set).map((k) => FIELD_LABEL[k] ?? k);
  await addEvent(tx, jobId, {
    department: 'sales', kind: 'enquiry.answered', actor: AUTOMATION.label,
    summary: names.length ? `The customer answered: ${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} now filled in${corrected.length ? ` (${corrected.map((f) => FIELD_LABEL[f] ?? f).join(', ')} corrected from what we had assumed)` : ''}.${open.length ? ` Still unclear: ${open.map((a) => FIELD_LABEL[a.field] ?? a.field).join(', ')}.` : ''}` : 'The customer replied, but nothing we asked about could be read from it. Please read their email.',
    data: { set: Object.keys(set), corrected, still_open: open.map((a) => a.field) },
  });
  await audit(tx, { actor: AUTOMATION.label, action: 'enquiry.answered', entity: 'job', entityId: jobId, data: { set: Object.keys(set) } });
  const r = await assessAndAsk(tx, AUTOMATION, jobId, now, { round: 'again' });
  return { set: Object.keys(set), stillOpen: r.ambiguities.length + r.missing.filter((m) => m.blocking).length, drafted: r.drafted };
}

// ── amendments ──

const same = (a: unknown, b: unknown) => (a == null || b == null ? a == b : typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : String(a).trim().toLowerCase() === String(b).trim().toLowerCase());
const TRACKED = JOB_FIELDS.filter((f) => !['customer_name', 'customer_email', 'direction'].includes(f));

/** The changes a customer's mail asks for, held for one click. Never applied silently: the partners may already have priced the old details. */
export async function proposeAmendment(tx: Tx, job: JobRow, mail: MailText, ctx: EnquiryContext, mailHash: string, from: string, reason: string, now: Date, linkNote = '', quiet = false): Promise<'proposed' | 'no_change'> {
  // Only what they wrote NEW: not the quoted history, and not the subject of a reply (it repeats the first mail's route).
  const read = await readFields({ ...mail, subject: isReplySubject(mail.subject) ? '' : mail.subject, body: stripQuoted(mail.body) }, ctx);
  return proposeFromRead(tx, job, read, mailHash, from, reason, now, linkNote, quiet);
}

/** The changes a reading of the customer's mail asks for, held for one click. (Also used when a person has said "it is a change" about a mail we kept.) */
export async function proposeFromRead(tx: Tx, job: JobRow, read: { fields: JobInput; extra?: Record<string, string | number>; ambiguities: Ambiguity[]; assumptions: Assumption[] } | null, mailHash: string, from: string, reason: string, now: Date, linkNote = '', quiet = false): Promise<'proposed' | 'no_change'> {
  const changes: PendingAmendment['changes'] = {};
  for (const f of TRACKED) {
    const to = (read?.fields as Record<string, unknown> | undefined)?.[f];
    const was = (job as unknown as Record<string, unknown>)[f];
    if (to != null && !same(was, to)) changes[f] = { from: was ?? null, to };
  }
  // What late changes are usually about, and are not job columns: the parties on the documents and the VGM, compared with what we hold.
  const current = await currentLate(tx, job);
  for (const [k, to] of Object.entries(read?.extra ?? {})) if (to != null && !same(current[k], to)) changes[k] = { from: current[k] ?? null, to };
  const ambiguities = read?.ambiguities ?? [];
  const assumptions = read?.assumptions ?? [];
  const dept = job.current_department;
  if (!Object.keys(changes).length && !ambiguities.length) {
    if (!quiet) await addEvent(tx, job.id, { department: dept, kind: 'amendment.no_change', actor: AUTOMATION.label, summary: `The customer wrote about this job (${reason}), but nothing in it differs from the details we have. Please read their email.` });
    return 'no_change';
  }
  const earlier = pendingAmendment(job);
  const pending: PendingAmendment = { mail_hash: mailHash, from, at: now.toISOString(), reason, changes, ambiguities, assumptions, ...(earlier ? { replaces_earlier: true } : {}) };
  await setDetails(tx, job.id, { pending_amendment: pending });
  const list = Object.entries(changes).map(([f, c]) => `${FIELD_LABEL[f] ?? f}: ${show(f, c.from)} → ${show(f, c.to)}`);
  await addEvent(tx, job.id, {
    department: dept, kind: 'amendment.proposed', actor: AUTOMATION.label,
    summary: `The customer asks for changes${list.length ? ` (${list.join('; ')})` : ''}${ambiguities.length ? `; ${ambiguities.length} point${ambiguities.length === 1 ? ' is' : 's are'} unclear` : ''}. Nothing is changed yet: review and apply or dismiss.${earlier ? ' This replaces their earlier request.' : ''}${linkNote}`,
    data: { changes, ambiguous: ambiguities.map((a) => a.field) },
  });
  // Past Sales the same change costs differently (a fee, a missed vessel, a penalty): show what it touches and draft the carrier's message.
  if (dept !== 'sales') await proposeLate(tx, job, pending, now);
  return 'proposed';
}

function show(field: string, v: unknown): string {
  if (v == null || v === '') return 'not set';
  if (field.endsWith('_country')) return countryName(String(v)) ?? String(v);
  if (field === 'weight_kg') return `${Number(v).toLocaleString('en-US')} kg`;
  if (field === 'volume_cbm') return `${v} cbm`;
  return String(v);
}

/** What partners price. A change to any of these makes the quotes already received worthless (dates alone do not: the comparison re-checks them). */
export const PRICED_FIELDS = ['origin_country', 'origin_port', 'destination_country', 'destination_port', 'mode', 'container_type', 'container_count', 'weight_kg', 'volume_cbm', 'commodity', 'incoterm'] as const;

/**
 * The partners priced the OLD details. Quotes received on them are set aside (they stay on record, but never take part in a comparison), the
 * requests they answered are superseded, an unsent or unaccepted quotation is withdrawn, and REVISED requests are drafted for every partner
 * on the route, saying the details changed. A person still sends them.
 */
export async function reviseRequests(tx: Tx, actor: Actor, jobId: string, changed: string[], now: Date): Promise<{ stale: number; superseded: number; drafted: number; quotationSent: boolean }> {
  const why = `Received on the earlier details; ${changed.map((f) => FIELD_LABEL[f] ?? f).join(', ')} changed.`;
  const stale = (await tx.query(`UPDATE partner_quote SET status = 'stale', stale_reason = $2 WHERE job_id = $1 AND purpose = 'freight' AND status <> 'stale'`, [jobId, why])).rowCount ?? 0;
  const superseded = (await tx.query(`UPDATE job_message SET status = 'superseded' WHERE job_id = $1 AND kind = 'rfq' AND status = 'sent'`, [jobId])).rowCount ?? 0;
  await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'rfq' AND status = 'draft'`, [jobId]);
  const quotationSent = !!(await tx.query(`SELECT 1 FROM customer_quote WHERE job_id = $1 AND status IN ('sent', 'accepted') LIMIT 1`, [jobId])).rows[0];
  await tx.query(`UPDATE customer_quote SET status = 'superseded' WHERE job_id = $1 AND status IN ('draft', 'sent')`, [jobId]);
  await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'customer_quote' AND status = 'draft'`, [jobId]);
  await tx.query(`UPDATE job SET selected_quote_id = NULL, rfq_deadline = NULL, stage = CASE WHEN stage IN ('sourcing', 'compare', 'quote', 'awaiting') THEN 'enquiry' ELSE stage END, updated_at = now() WHERE id = $1`, [jobId]);
  const r = await startSourcing(tx, actor, jobId, now, { revised: true }).catch((e) => { if (e instanceof WorkflowError) return null; throw e; });
  await addEvent(tx, jobId, {
    department: 'sales', kind: 'sourcing.revised', actor: actor.label,
    summary: `The details the partners priced have changed (${changed.map((f) => FIELD_LABEL[f] ?? f).join(', ')}). ${stale ? `${stale} quote${stale === 1 ? '' : 's'} received on the old details ${stale === 1 ? 'was' : 'were'} set aside and no longer count. ` : ''}${r?.drafted ? `${r.drafted} revised request${r.drafted === 1 ? '' : 's'} drafted for the partners: review and send ${r.drafted === 1 ? 'it' : 'them'}.` : 'No revised request could be drafted (check that a partner covers the route).'}${quotationSent ? ' A quotation had already gone to the customer on the old details: it is withdrawn here, so tell them a revised one is coming.' : ''}`,
    data: { changed, stale, superseded, drafted: r?.drafted ?? 0 },
  });
  return { stale, superseded, drafted: r?.drafted ?? 0, quotationSent };
}

/**
 * Applying a late change (the job is past Sales) updates OUR record only: the job's details, and what we hold for the parties and the VGM. It does
 * not change a bill of lading, a manifest or a declaration: those are amended with the carrier and customs, and the documents to amend are listed
 * on the timeline. Never revises the partner requests (the cargo has been booked); the carrier's request stays a draft for a person to send.
 */
async function applyLate(tx: Tx, actor: Actor, job: JobRow, p: PendingAmendment): Promise<JobRow> {
  const columns = Object.fromEntries(Object.entries(p.changes).filter(([k]) => (JOB_FIELDS as readonly string[]).includes(k)).map(([k, c]) => [k, c.to]));
  const parties = Object.fromEntries(Object.entries(p.changes).filter(([k]) => !(JOB_FIELDS as readonly string[]).includes(k)).map(([k, c]) => [k, c.to]));
  await setFields(tx, job.id, columns);
  if (Object.keys(parties).length) await tx.query(`UPDATE job SET details = jsonb_set(details, '{parties}', coalesce(details -> 'parties', '{}'::jsonb) || $2::jsonb), updated_at = now() WHERE id = $1`, [job.id, JSON.stringify(parties)]);
  await setDetails(tx, job.id, { pending_amendment: undefined });
  const fresh = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [job.id])).rows[0] as JobRow);
  const v = await computeLate(tx, fresh, p, new Date());
  await addEvent(tx, job.id, {
    department: job.current_department, kind: 'amendment.applied_late', actor: actor.label,
    summary: `Our record now has the customer's change: ${Object.entries(p.changes).map(([f, c]) => `${FIELD_LABEL[f] ?? f.replace(/_/g, ' ')} ${show(f, c.from)} → ${show(f, c.to)}`).join('; ')}. This does NOT change the documents: ${v.documents.length ? v.documents.map((d) => `${d.label} (${d.action.toLowerCase()})`).join('; ') : 'none identified'}. ${v.label}: ${v.consequence} ${v.cost}. The request to the carrier is a draft until you send it.`,
    data: { changes: p.changes, level: v.level },
  });
  await audit(tx, { actor: actor.label, action: 'job.late_amendment_applied', entity: 'job', entityId: job.id, data: { changes: p.changes, level: v.level } });
  await settleLateRequests(tx, actor, job.id, 'record updated');
  return fresh;
}

/** One click: the proposed changes become the job's details. Only while the job is still in Sales; after that the file is changed by hand. */
export async function applyAmendment(tx: Tx, actor: Actor, jobId: string): Promise<JobRow> {
  const job = await lockJob(tx, actor, jobId);
  const p = pendingAmendment(job);
  if (!p) throw new WorkflowError('conflict', 'There is nothing to apply.');
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  if (job.current_department !== 'sales') return applyLate(tx, actor, job, p);
  await setFields(tx, jobId, Object.fromEntries(Object.entries(p.changes).map(([k, c]) => [k, c.to])));
  const q = openQuestions(job);
  const stillAmbiguous = [...q.ambiguities.filter((a) => !(a.field in p.changes)), ...p.ambiguities.filter((a) => !(a.field in p.changes))];
  const assumptions = [...q.assumptions.filter((a) => !(a.field in p.changes)), ...(p.assumptions ?? []).filter((a) => !(a.field in p.changes))];
  await setDetails(tx, jobId, { pending_amendment: undefined, open_questions: { ambiguities: stillAmbiguous, assumptions } });
  await addEvent(tx, jobId, {
    department: 'sales', kind: 'amendment.applied', actor: actor.label,
    summary: `Applied the customer's changes: ${Object.entries(p.changes).map(([f, c]) => `${FIELD_LABEL[f] ?? f} ${show(f, c.from)} → ${show(f, c.to)}`).join('; ')}.`,
    data: { changes: p.changes },
  });
  await audit(tx, { actor: actor.label, action: 'job.amendment_applied', entity: 'job', entityId: jobId, data: { changes: p.changes } });
  const priced = Object.keys(p.changes).filter((f) => (PRICED_FIELDS as readonly string[]).includes(f));
  const asked = !!(await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'rfq' AND status IN ('sent', 'draft', 'sending') UNION ALL SELECT 1 FROM partner_quote WHERE job_id = $1 AND status <> 'stale' LIMIT 1`, [jobId])).rows[0];
  if (priced.length && asked && job.stage !== 'booked') await reviseRequests(tx, actor, jobId, priced, new Date());
  else if (job.stage === 'booked' && priced.length) await addEvent(tx, jobId, { department: 'sales', kind: 'amendment.after_booking', actor: actor.label, summary: 'The booking confirmation had already gone out on the old details: the carrier booking needs to be changed by hand.' });
  else if (Object.keys(p.changes).some((f) => f === 'ready_date' || f === 'required_by')) await addEvent(tx, jobId, { department: 'sales', kind: 'amendment.dates', actor: actor.label, summary: 'The dates changed: the comparison re-checks every quote against them.' });
  if (stillAmbiguous.length) await assessAndAsk(tx, actor, jobId, new Date(), { startWhenReady: false, round: 'again' });
  return jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0] as JobRow);
}

export async function dismissAmendment(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  const job = await lockJob(tx, actor, jobId);
  if (!pendingAmendment(job)) throw new WorkflowError('conflict', 'There is nothing to dismiss.');
  await setDetails(tx, jobId, { pending_amendment: undefined });
  await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'amendment_request' AND status = 'draft'`, [jobId]); // the drafted request to the carrier is withdrawn with it
  if (job.current_department !== 'sales') await settleLateRequests(tx, actor, jobId, 'proposal dismissed');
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

/** What we hold about the shipment's journey, for the answer to "where is it?": only what is there, with how recent it is and where it came from. */
export interface LiveStatus { legs: Array<{ vessel: string | null; voyage: string | null; from: string | null; to: string | null; departure: string | null; departureMoved: boolean; arrival: string | null; arrivalMoved: boolean }>; updatedAt: string | null; source: string | null; booking: string | null; bl: string | null }

export async function liveStatus(tx: Tx, job: Pick<JobRow, 'shipment_id'>): Promise<LiveStatus | null> {
  if (!job.shipment_id) return null;
  const s = (await tx.query(`SELECT booking_no, bl_no FROM shipment WHERE id = $1`, [job.shipment_id])).rows[0];
  const legs = (await tx.query(`SELECT * FROM shipment_leg WHERE shipment_id = $1 ORDER BY sequence`, [job.shipment_id])).rows;
  if (!s || !legs.length) return null;
  const day = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);
  const stamp = legs.map((l) => l.last_update_at).filter(Boolean).sort().at(-1) ?? null;
  return {
    legs: legs.map((l) => ({
      vessel: l.vessel, voyage: l.voyage, from: l.load_port, to: l.discharge_port, departure: day(l.actual_departure ?? l.latest_departure ?? l.scheduled_departure), arrival: day(l.actual_arrival ?? l.latest_arrival ?? l.scheduled_arrival),
      departureMoved: !!l.latest_departure && !!l.scheduled_departure && day(l.latest_departure) !== day(l.scheduled_departure),
      arrivalMoved: !!l.latest_arrival && !!l.scheduled_arrival && day(l.latest_arrival) !== day(l.scheduled_arrival),
    })),
    updatedAt: stamp ? day(stamp) : null, source: legs.find((l) => l.update_source)?.update_source ?? null, booking: s.booking_no, bl: s.bl_no,
  };
}

const longDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const SOURCE_WORDS: Record<string, string> = { aisstream: 'live vessel tracking', carrier_email: "the carrier's email", manual: 'our own update', documents: 'the shipping documents' };

/** The lines of the answer that come from live data. Empty when nothing is held: the answer then says only where the job stands, and nothing is made up. */
export function liveStatusLines(live: LiveStatus | null, today: Date): string[] {
  if (!live) return [];
  const out = ['What we hold about the journey:'];
  for (const l of live.legs) {
    const ship = [l.vessel, l.voyage].filter(Boolean).join(' ');
    const route = l.from && l.to ? `${l.from} to ${l.to}` : l.to ? `to ${l.to}` : '';
    const parts: string[] = [];
    if (l.departure) parts.push(`${l.departure <= today.toISOString().slice(0, 10) ? 'sailed' : 'sails'} ${longDay(l.departure)}${l.departureMoved ? ' (changed from the first schedule)' : ''}`);
    if (l.arrival) parts.push(`${l.arrival <= today.toISOString().slice(0, 10) ? 'arrived' : 'expected to arrive'} ${longDay(l.arrival)}${l.arrivalMoved ? ' (changed from the first schedule)' : ''}`);
    const head = [ship, route].filter(Boolean).join(', ');
    if (head || parts.length) out.push(`- ${[head, parts.join('; ')].filter(Boolean).join(': ')}`);
  }
  if (live.bl) out.push(`- Bill of lading ${live.bl}`); else if (live.booking) out.push(`- Booking ${live.booking}`);
  if (out.length === 1) return [];
  if (live.updatedAt) out.push(`(Last updated ${longDay(live.updatedAt)}${live.source ? `, from ${SOURCE_WORDS[live.source] ?? live.source}` : ''}. Dates can still move.)`);
  return out;
}


/** The same, for a customer who is written to in Arabic (D-64). */
const FOR_CUSTOMER_AR: Record<string, string> = {
  enquiry: 'استلمنا استفساركم ونحصل على الأسعار له.', sourcing: 'طلبنا الأسعار من شركائنا وننتظر ردودهم.',
  compare: 'لدينا الأسعار ونعدّ عرض السعر لكم.', quote: 'نعدّ عرض السعر لكم.', awaiting: 'أُرسل إليكم عرض سعرنا وننتظر قراركم.',
  booked: 'تم تأكيد حجزكم ويجري فتح ملف الشحنة.',
  file_opened: 'نجمع مستندات الشحن ونفحصها.', documents: 'مستندات الشحن سليمة.',
  awaiting_departure: 'المستندات سليمة وننتظر إبحار السفينة.', in_transit: 'بضاعتكم في الطريق.',
  arrival_notice: 'السفينة على وشك الوصول وقد صدر إشعار الوصول.', delivery_order: 'صدر أمر التسليم.',
  declaration_prep: 'نعدّ البيان الجمركي.', submitted: 'قُدّم البيان الجمركي.', inspection: 'تراجع الجمارك الشحنة.',
  duty_paid: 'دُفعت الرسوم الجمركية.', released: 'أفرجت الجمارك عن البضاعة.',
  planning: 'نرتّب الشاحنة للتسليم.', port_appointment: 'تم حجز موعد الميناء.', in_delivery: 'بضاعتكم في الطريق إليكم للتسليم.',
  delivered: 'تم تسليم بضاعتكم.', empty_return: 'تم تسليم بضاعتكم وإعادة الحاوية.',
  charges: 'سُلّمت بضاعتكم ونعدّ الفاتورة.', invoiced: 'صدرت الفاتورة.', payment_pending: 'صدرت الفاتورة وننتظر الدفع.', paid: 'سُدّدت الفاتورة وأُغلق الملف. شكراً لكم.',
};
const longDayAr = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('ar-QA-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const SOURCE_WORDS_AR: Record<string, string> = { aisstream: 'تتبّع السفن المباشر', carrier_email: 'بريد الناقل', manual: 'تحديثنا اليدوي', documents: 'مستندات الشحن' };

export function liveStatusLinesAr(live: LiveStatus | null, today: Date): string[] {
  if (!live) return [];
  const out = ['ما لدينا عن الرحلة:'];
  const now = today.toISOString().slice(0, 10);
  for (const l of live.legs) {
    const ship = [l.vessel, l.voyage].filter(Boolean).join(' ');
    const route = l.from && l.to ? `من ${l.from} إلى ${l.to}` : l.to ? `إلى ${l.to}` : '';
    const parts: string[] = [];
    if (l.departure) parts.push(`${l.departure <= now ? 'أبحرت' : 'تبحر'} ${longDayAr(l.departure)}${l.departureMoved ? ' (تغيّر عن الجدول الأول)' : ''}`);
    if (l.arrival) parts.push(`${l.arrival <= now ? 'وصلت' : 'يُتوقع وصولها'} ${longDayAr(l.arrival)}${l.arrivalMoved ? ' (تغيّر عن الجدول الأول)' : ''}`);
    const head = [ship, route].filter(Boolean).join('، ');
    if (head || parts.length) out.push(`- ${[head, parts.join('؛ ')].filter(Boolean).join(': ')}`);
  }
  if (live.bl) out.push(`- بوليصة الشحن ${live.bl}`); else if (live.booking) out.push(`- الحجز ${live.booking}`);
  if (out.length === 1) return [];
  if (live.updatedAt) out.push(`(آخر تحديث ${longDayAr(live.updatedAt)}${live.source ? `، من ${SOURCE_WORDS_AR[live.source] ?? live.source}` : ''}. قد تتغير التواريخ.)`);
  return out;
}

export function statusMessageAr(job: JobRow, company: string, live: LiveStatus | null = null, today = new Date()): { subject: string; body: string } {
  const where = FOR_CUSTOMER_AR[job.stage] ?? 'قيد المتابعة';
  return {
    subject: `[${job.reference}] تحديث بشأن شحنتكم`,
    body: [
      `السيد/السيدة ${job.customer_name ?? 'الفاضل'}،`, '',
      `شكراً لرسالتكم بشأن ${job.reference} (${place(job.origin_country, job.origin_port)} ← ${place(job.destination_country, job.destination_port)}).`, '',
      `الوضع الآن: ${where}`, '',
      ...(liveStatusLinesAr(live, today).length ? [...liveStatusLinesAr(live, today), ''] : []),
      'سنكتب إليكم مرة أخرى عند الخطوة التالية. وإن احتجتم إلى شيء قبل ذلك فيكفي أن تردّوا على هذه الرسالة.', '',
      'مع أطيب التحيات،', company,
    ].join('\n'),
  };
}

export function statusMessage(job: JobRow, company: string, live: LiveStatus | null = null, today = new Date()): { subject: string; body: string } {
  const where = FOR_CUSTOMER[job.stage] ?? (STAGES[job.current_department]?.find((s) => s.key === job.stage)?.label ?? 'being handled');
  return {
    subject: `[${job.reference}] Update on your shipment`,
    body: [
      `Dear ${job.customer_name ?? 'Sir/Madam'},`, '',
      `Thank you for your message about ${job.reference} (${place(job.origin_country, job.origin_port)} → ${place(job.destination_country, job.destination_port)}).`, '',
      `Where it stands: ${where}`, '',
      ...(liveStatusLines(live, today).length ? [...liveStatusLines(live, today), ''] : []),
      'We will write again at the next step. If you need anything sooner, just reply to this email.', '',
      'Best regards,', company,
    ].join('\n'),
  };
}

/** Where the job stands, in the customer's language (the stage's own sentence). */
const whereItStands = (job: JobRow, l: 'en' | 'ar') => l === 'en' ? (FOR_CUSTOMER[job.stage] ?? (STAGES[job.current_department]?.find((x) => x.key === job.stage)?.label ?? 'being handled')) : (FOR_CUSTOMER_AR[job.stage] ?? 'قيد المتابعة');
const CUSTOMS_KINDS = new Set(['customs_held', 'customs_inspection', 'customs_released']);
const KIND_OF_LABEL: Record<string, string> = { 'held by customs': 'customs_held', 'customs inspection': 'customs_inspection', 'released by customs': 'customs_released', arrived: 'arrived', discharged: 'discharged', delivered: 'delivered', 'gate-out': 'gate_out', departed: 'departed' };
/** What a milestone draft remembers about the fact, so it can be written again (another language, another template) with the same words. `place` is where it happened as typed, `country` the country of that place when it is known. */
export interface MilestoneSpec { label: string; at: string; container?: string | null; kind?: string | null; place?: string | null; country?: string | null; legMode?: string | null }
const kindOf = (m: { label: string; kind?: string | null }): string | null => m.kind ?? KIND_OF_LABEL[m.label.toLowerCase()] ?? null;
export const isCustomsMilestone = (m: { label: string; kind?: string | null }) => CUSTOMS_KINDS.has(kindOf(m) ?? '');

/**
 * The sentence the customer reads about a milestone, and the label of the line "Latest: ...". A customs fact names whose customs and where: "released by UAE customs at Fujairah for transit". The plain
 * "Customs has released your cargo" is only said when the release is in the job's own customs country, or when no place was recorded at all (nothing is claimed about another country then).
 * `clearance` is the job's customs country. A place that is named but whose country is not known is named without a country, and never called the job's customs.
 */
export function milestoneWords(m: { label: string; kind?: string | null; place?: string | null; country?: string | null; legMode?: string | null }, clearance: string | null): { said: { en: string; ar: string } | undefined; label: { en: string; ar: string } } {
  const k = kindOf(m), place = m.place?.trim() || null;
  const plain = MILESTONE_FOR_CUSTOMER[m.label.toLowerCase()] ?? (k ? MILESTONE_FOR_CUSTOMER[k] : undefined);
  if ((k === 'customs_released' || k === 'customs_held') && place) {
    const here = !!m.country && !!clearance && m.country === clearance;
    if (!here) {
      const adj = m.country ? COUNTRY_CUSTOMS_ADJECTIVE[m.country] : undefined;
      const foreign = !!m.country && !!clearance && m.country !== clearance;   // another country's customs, and the cargo goes on: a transit
      if (k === 'customs_released') {
        const en = `released by ${adj ? `${adj.en} customs` : 'customs'} at ${place}${foreign ? ' for transit' : ''}`;
        const ar = `${adj ? `أفرجت الجمارك ${adj.ar}` : 'أفرجت الجمارك'} عن بضاعتكم في ${place}${foreign ? ' للعبور' : ''}`;
        return { said: { en: `Your cargo has been ${en}.`, ar: `${ar}.` }, label: { en: en[0]!.toUpperCase() + en.slice(1), ar } };
      }
      const en = `held by ${adj ? `${adj.en} customs` : 'customs'} at ${place}`;
      const ar = `${adj ? `تحتجز الجمارك ${adj.ar}` : 'تحتجز الجمارك'} بضاعتكم في ${place}`;
      return { said: { en: `Your cargo is ${en} for checks and we are following it up.`, ar: `${ar} للفحص ونتابع الأمر.` }, label: { en: en[0]!.toUpperCase() + en.slice(1), ar } };
    }
  }
  // the cargo reached its place of delivery by road: it did not arrive at a port, and a truck did not sail
  if ((k === 'arrived' || k === 'discharged') && (m.legMode === 'road' || m.legMode === 'rail')) return { said: { en: 'Your cargo has arrived at its place of delivery.', ar: 'وصلت بضاعتكم إلى مكان التسليم.' }, label: { en: m.label, ar: m.label } };
  if (k === 'departed' && (m.legMode === 'road' || m.legMode === 'rail')) return { said: { en: 'Your cargo has left the port by road and is on its way.', ar: 'غادرت بضاعتكم الميناء بالشاحنة وهي في الطريق.' }, label: { en: m.label, ar: m.label } };
  return { said: plain, label: { en: m.label, ar: m.label } };
}

/** The wording the code has for a milestone status update, in both languages: the status update with the latest milestone put in front of "where it stands". */
export function milestoneMessages(job: JobRow, company: string, live: LiveStatus | null, m: { label: string; at: Date; container?: string | null; kind?: string | null; place?: string | null; country?: string | null; legMode?: string | null }, clearance: string | null = null) {
  const day = m.at.toISOString().slice(0, 10);
  const w = milestoneWords(m, clearance);
  const line = `${w.label.en}${m.container ? ` (container ${m.container})` : ''} on ${day}.`;
  const lineAr = `${w.label.ar} ${m.container ? `(الحاوية ${m.container}) ` : ''}بتاريخ ${day}.`;
  const en = statusMessage(job, company, live, m.at), ar = statusMessageAr(job, company, live, m.at);
  const said = w.said;
  if (said) {
    en.body = en.body.replace(/Where it stands: [^\n]*/, `Where it stands: ${said.en}`);
    ar.body = ar.body.replace(/الوضع الآن: [^\n]*/, `الوضع الآن: ${said.ar}`);
  }
  return {
    en: { subject: en.subject, body: en.body.replace('Where it stands:', `Latest: ${line}\n\nWhere it stands:`) },
    ar: { subject: ar.subject, body: ar.body.replace('الوضع الآن:', `آخر مستجد: ${lineAr}\n\nالوضع الآن:`) },
    said, line, lineAr,
  };
}

/** The merge fields of a status update in one language, from what MARSA holds about the job. */
export function statusFields(job: JobRow, live: LiveStatus | null, today: Date, l: 'en' | 'ar', o: { status?: string; latest?: string | null } = {}): Record<string, string | null> {
  const arrow = l === 'en' ? '→' : '←';
  return {
    route: `${place(job.origin_country, job.origin_port)} ${arrow} ${place(job.destination_country, job.destination_port)}`,
    status_line: o.status ?? whereItStands(job, l),
    journey_lines: (l === 'en' ? liveStatusLines(live, today) : liveStatusLinesAr(live, today)).join('\n'),
    latest_update: o.latest ?? null,
  };
}

/**
 * The words of a status update for a customer, from what the draft is about (`spec`: a plain answer, a milestone, a transshipment notice): the person's own template, else the company's, else the code's
 * own wording. A milestone about customs (held, released) uses the customs status template; every other status update uses the status update template. `only` is the Template dropdown.
 */
export async function composeStatusEmail(tx: Tx, job: JobRow, spec: Record<string, any>, o: { lang: DraftLanguage; userId: string | null; only?: 'user' | 'company' | 'default'; company?: string; live?: LiveStatus | null }): Promise<Composed> {
  const company = o.company ?? await companyName(tx);
  const live = o.live !== undefined ? o.live : await liveStatus(tx, job);
  let en: { subject: string; body: string }, ar: { subject: string; body: string };
  let kind = 'status_update', today = new Date();
  const status: { en?: string; ar?: string } = {}, latest: { en?: string; ar?: string } = {};
  if (spec.kind === 'transshipment_notice') {
    const m = transshipmentMessage(job, company, live, spec as TransshipmentSpec); en = m.en; ar = m.ar;
    const t = transshipmentSentence(spec as TransshipmentSpec); status.en = t.en; status.ar = t.ar;
  } else if (spec.milestone) {
    const ms = { ...(spec.milestone as MilestoneSpec), at: new Date(spec.milestone.at), container: (spec.milestone.container as string | null) ?? null };
    const m = milestoneMessages(job, company, live, ms, (await clearanceCountry(tx, job.id)).country); en = m.en; ar = m.ar; today = ms.at;
    if (isCustomsMilestone(ms)) kind = 'customs_status';
    if (m.said) { status.en = m.said.en; status.ar = m.said.ar; }
    latest.en = `Latest: ${m.line}`; latest.ar = `آخر مستجد: ${m.lineAr}`;
  } else {
    // the company-wide notification wording (Settings > Notifications) keeps working underneath the email templates
    const custom = async (l: 'en' | 'ar', std: { subject: string; body: string }) => (await templateFor(tx, 'status_update', l, { customer: job.customer_name ?? '', reference: job.reference, company, status: std.body.split(l === 'en' ? 'Where it stands: ' : 'الوضع الآن: ')[1]?.split('\n')[0] ?? '' })) ?? std;
    en = await custom('en', statusMessage(job, company, live)); ar = await custom('ar', statusMessageAr(job, company, live));
  }
  const facts = { ...(await jobFactsForEmail(tx, job.id)), reference: job.reference, customer: job.customer_name };   // the job given is the truth
  const base = fieldValues(facts, await senderVars(tx, o.userId));
  return composeFromTemplates(tx, {
    kind, lang: o.lang, userId: o.userId, only: o.only, fallback: { en: () => en, ar: () => ar },
    vars: (l) => ({ ...base(l), ...statusFields(job, live, today, l, { status: status[l], latest: latest[l] }) }),
  });
}
const templateSpec = (spec: Record<string, unknown>, c: Composed) => JSON.stringify({ ...spec, template: c.used, ...(c.empty.length ? { blocked_fields: c.empty } : {}) });

/** A drafted answer to "where is my shipment?". One open draft per job; a person reviews it and sends it. */
export async function draftStatusReply(tx: Tx, job: JobRow): Promise<boolean> {
  const lang = await customerLanguage(tx, job);
  const spec = { kind: 'status_update' };
  const m = await composeStatusEmail(tx, job, spec, { lang, userId: null });
  const r = await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by, language, spec) VALUES (app_current_tenant(), $1, 'status_update', $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING id`,
    [job.id, job.customer_email ? [job.customer_email] : [], m.defaultCc, m.subject, m.body, AUTOMATION.label, lang, templateSpec(spec, m)]);
  if (r.rowCount) await alertDraft(tx, { id: job.id, reference: job.reference, assignee_user_id: (job as { assignee_user_id?: string | null }).assignee_user_id ?? null }, { id: r.rows[0].id, kind: 'status_update' });
  return !!r.rowCount;
}

// ───────────────────────── transshipment notices ─────────────────────────

/** What a transshipment notice is about. Kept on the draft (job_message.spec) so it can be written again in another language. Dates are ISO days. */
export interface TransshipmentSpec { kind: 'transshipment_notice'; what: 'hub' | 'rollover' | 'later_connection' | 'hub_changed'; container?: string | null; location?: string | null; from?: string | null; to?: string | null; at?: string | null }
const dayEn = (d: string | null | undefined) => (d ? longDay(d.slice(0, 10)) : null);
const dayAr = (d: string | null | undefined) => (d ? longDayAr(d.slice(0, 10)) : null);

/** The one sentence the customer reads, in each language. A rollover and a hub change are DELAYS: they say so, and that the arrival date is being checked. */
export function transshipmentSentence(s: TransshipmentSpec): { en: string; ar: string } {
  const box = s.container ? ` (container ${s.container})` : '', boxAr = s.container ? ` (الحاوية ${s.container})` : '';
  const where = s.location ?? 'the transshipment port', whereAr = s.location ?? 'ميناء إعادة الشحن';
  const to = dayEn(s.to), toAr = dayAr(s.to);
  if (s.what === 'hub') return { en: `Your cargo${box} has been discharged at ${where} and will continue on a connecting vessel to the destination.`, ar: `تم تفريغ بضاعتكم${boxAr} في ${whereAr} وستتابع رحلتها على سفينة ناقلة إلى الوجهة.` };
  if (s.what === 'rollover') return { en: `Your cargo${box} did not make its connection at ${where} and has moved to a later vessel, so the arrival will be delayed${to ? `. It is now expected on ${to}` : ''}.`, ar: `لم تلحق بضاعتكم${boxAr} بسفينة الربط في ${whereAr} وانتقلت إلى سفينة لاحقة، لذا سيتأخر الوصول${toAr ? `. الموعد المتوقع الآن ${toAr}` : ''}.` };
  if (s.what === 'later_connection') return { en: `The connecting vessel for your cargo${box} has changed and it will arrive later than planned${to ? `: now expected on ${to}` : ''}.`, ar: `تغيّرت السفينة الناقلة لبضاعتكم${boxAr} وستصل لاحقاً عمّا كان مخططاً${toAr ? `: الموعد المتوقع الآن ${toAr}` : ''}.` };
  return { en: `Your cargo${box} is being transshipped at ${where}, not at the port first planned, which may delay the arrival. We are checking the connection with the carrier and will confirm the new date.`, ar: `يتم إعادة شحن بضاعتكم${boxAr} في ${whereAr} وليس في الميناء المخطط له أولاً، وقد يتأخر الوصول. نتحقق من الربط مع الناقل وسنؤكد الموعد الجديد.` };
}
export function transshipmentMessage(job: JobRow, company: string, live: LiveStatus | null, s: TransshipmentSpec): { en: { subject: string; body: string }; ar: { subject: string; body: string } } {
  const t = transshipmentSentence(s), en = statusMessage(job, company, live), ar = statusMessageAr(job, company, live);
  en.body = en.body.replace(/Where it stands: [^\n]*/, `Where it stands: ${t.en}`);
  ar.body = ar.body.replace(/الوضع الآن: [^\n]*/, `الوضع الآن: ${t.ar}`);
  return { en, ar };
}

/**
 * A draft status update about the journey's connection, for a person to read and send (never sent here). Two kinds:
 *   a DELAY (a rolled container, a changed connecting vessel, a changed hub): always drafted;
 *   a HUB event (discharged at the hub): only for a customer who asked for these (client.transshipment_updates, default off).
 * One open draft per job, like every status update.
 */
export async function draftTransshipmentNotice(tx: Tx, shipmentId: string, spec: TransshipmentSpec): Promise<boolean> {
  const row = (await tx.query(`SELECT * FROM job WHERE shipment_id = $1 AND status = 'open' AND customer_email IS NOT NULL ORDER BY created_at LIMIT 1`, [shipmentId])).rows[0];
  if (!row) return false;
  const job = jobRow(row);
  if (spec.what === 'hub') {
    const pref = await noticePreferenceFor(tx, job.customer_email);
    const on = pref ? !!(await tx.query(`SELECT transshipment_updates FROM client WHERE id = $1`, [pref.clientId])).rows[0]?.transshipment_updates : false;
    if (!on) return false;
  }
  const lang = await customerLanguage(tx, job);
  const base = await composeStatusEmail(tx, job, spec as unknown as Record<string, unknown>, { lang, userId: null });
  const made = (await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by, channel, language, spec) VALUES (app_current_tenant(), $1, 'status_update', $2, $3, $4, $5, $6, 'email', $7, $8) ON CONFLICT DO NOTHING RETURNING id`,
    [job.id, [job.customer_email], base.defaultCc, base.subject, base.body, AUTOMATION.label, lang, templateSpec(spec as unknown as Record<string, unknown>, base)])).rowCount ?? 0;
  // one literal per sentence: each is a message template with an Arabic entry, so the timeline shows it in the reader's language
  if (made && spec.what === 'hub') await addEvent(tx, job.id, { department: null, kind: 'tracking.notice_drafted', actor: AUTOMATION.label, summary: `The cargo was discharged at a transshipment port: a status update to the customer is drafted for you to review and send.` });
  if (made && spec.what !== 'hub') await addEvent(tx, job.id, { department: null, kind: 'tracking.notice_drafted', actor: AUTOMATION.label, summary: `The connection changed: a status update to the customer is drafted for you to review and send.` });
  return made > 0;
}

/** What the customer is told is the state of the cargo when a milestone has just been recorded: the milestone is newer than the job's stage, so it wins ("Arrived", not "on its way"). */
const MILESTONE_FOR_CUSTOMER: Record<string, { en: string; ar: string }> = {
  departed: { en: 'Your cargo has sailed and is on its way.', ar: 'أبحرت بضاعتكم وهي في الطريق.' },
  arrived: { en: 'Your cargo has arrived at the port of discharge.', ar: 'وصلت بضاعتكم إلى ميناء التفريغ.' },
  discharged: { en: 'Your cargo has been discharged from the vessel.', ar: 'تم تفريغ بضاعتكم من السفينة.' },
  'held by customs': { en: 'Customs is holding your cargo for checks and we are following it up.', ar: 'الجمارك تحتجز بضاعتكم للفحص ونتابع الأمر.' },
  'released by customs': { en: 'Customs has released your cargo.', ar: 'أفرجت الجمارك عن بضاعتكم.' },
  'gate-out': { en: 'Your cargo has left the port.', ar: 'خرجت بضاعتكم من الميناء.' },
  delivered: { en: 'Your cargo has been delivered.', ar: 'تم تسليم بضاعتكم.' },
};

/**
 * A milestone on a shipment (arrived, discharged, released by customs, delivered) is told to the customer as a DRAFT status update, with what we hold about the
 * journey, for a person to read and send. One open draft per job: a milestone that comes while a draft is waiting adds nothing, so a customer is never sent a stack.
 * Returns true when a draft was made.
 */
export async function draftMilestoneNotice(tx: Tx, shipmentId: string, milestone: { label: string; at: Date; container?: string | null; kind?: string | null; location?: string | null; locationCode?: string | null; legMode?: string | null }): Promise<boolean> {
  const row = (await tx.query(`SELECT * FROM job WHERE shipment_id = $1 AND status = 'open' AND customer_email IS NOT NULL ORDER BY created_at LIMIT 1`, [shipmentId])).rows[0];
  if (!row) return false;
  const job = jobRow(row);
  const company = await companyName(tx);
  const lang = await customerLanguage(tx, job);
  // what the draft says about where it happened and whose customs it was: the place as typed, and its country when the port table knows it
  const place = milestone.location?.trim() || null;
  const country = milestone.locationCode ? countryOfPort(milestone.locationCode) : null;
  const words = milestoneWords({ label: milestone.label, kind: milestone.kind, place, country, legMode: milestone.legMode }, (await clearanceCountry(tx, job.id)).country);
  const line = `${words.label.en}${milestone.container ? ` (container ${milestone.container})` : ''} on ${milestone.at.toISOString().slice(0, 10)}.`;
  // How this customer wants notices: email (the default), WhatsApp, or both. Telegram is never a customer channel. A WhatsApp preference with no usable number falls back to email.
  const pref = await noticePreferenceFor(tx, job.customer_email);
  const wantsWa = !!pref && pref.channel !== 'email' && !!pref.whatsapp;
  const wantsEmail = !pref || pref.channel !== 'whatsapp' || !wantsWa;
  let made = 0;
  if (wantsEmail) {
    const spec = { kind: 'status_update', milestone: { label: milestone.label, at: milestone.at.toISOString(), container: milestone.container ?? null, kind: milestone.kind ?? null, place, country, legMode: milestone.legMode ?? null } satisfies MilestoneSpec };
    const base = await composeStatusEmail(tx, job, spec, { lang, userId: null, company });
    made += (await tx.query(
      `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by, channel, language, spec) VALUES (app_current_tenant(), $1, 'status_update', $2, $3, $4, $5, $6, 'email', $7, $8) ON CONFLICT DO NOTHING`,
      [job.id, [job.customer_email], base.defaultCc, base.subject, base.body, AUTOMATION.label, lang, templateSpec(spec, base)])).rowCount ?? 0;
  }
  if (wantsWa) {
    // The WhatsApp text is built from the English milestone name and has no Arabic template: it is not made in another language (D-64), never sent in English instead.
    if (lang !== 'en') throw new DraftLanguageMissing('status update on WhatsApp', 'ar', lang);
    // Short, plain text: it goes out as written inside WhatsApp's 24-hour window, or as the approved template's one parameter outside it. A person approves it either way.
    const body = `${company}: ${job.reference ?? ''} — ${line}`.replace(/\s+/g, ' ').trim();
    made += (await tx.query(
      `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, channel, to_whatsapp) VALUES (app_current_tenant(), $1, 'status_update', '{}', $2, $3, $4, 'whatsapp', $5) ON CONFLICT DO NOTHING`,
      [job.id, 'WhatsApp status update', body, AUTOMATION.label, pref!.whatsapp])).rowCount ?? 0;
  } else if (pref && pref.channel !== 'email') {
    await addEvent(tx, job.id, { department: null, kind: 'tracking.notice_channel', actor: AUTOMATION.label, summary: 'The customer prefers WhatsApp but no valid number is on file, so the update is drafted as an email.' });
  }
  if (made) await addEvent(tx, job.id, { department: null, kind: 'tracking.notice_drafted', actor: AUTOMATION.label, summary: `${milestone.label}: a status update to the customer is drafted for you to review and send${wantsWa && wantsEmail ? ' (email and WhatsApp)' : wantsWa ? ' (WhatsApp)' : ''}.` });
  return made > 0;
}
