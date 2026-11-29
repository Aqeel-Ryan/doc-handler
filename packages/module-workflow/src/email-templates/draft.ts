import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { customerLanguage } from '../drafts/language.ts';
import { handoverLine, introMessage } from '../handover.ts';
import { DEPARTMENT_INFO, type Department } from '@marsa/access';
import { listMessage, requestedDocumentsText, type ListItem } from '../followups/engine.ts';
import { getThread } from '../thread.ts';
import { lockJob, WorkflowError, type Actor } from '../jobs.ts';
import { etaOf } from '../timeline.ts';
import { companyName } from '../sales/sourcing.ts';
import { composeFromTemplates } from './engine.ts';
import { EMAIL_KINDS } from './kinds.ts';
import { sampleVars } from './render.ts';
import { senderVars } from './sender.ts';

const DEPT_AR: Record<string, string> = { sales: 'المبيعات', documentation: 'المستندات', operations: 'العمليات', customs: 'التخليص الجمركي', transport: 'النقل', accounts: 'الحسابات' };
export interface JobFacts { reference: string; customer: string | null; booking: string | null; bl: string | null; company: string; port: string | null; eta: string | null; containers: string | null }

/** What MARSA already holds about the job, nothing more: the merge fields are filled from this and from the sender. */
export async function jobFactsForEmail(tx: Tx, jobId: string): Promise<JobFacts> {
  const j = (await tx.query(`SELECT j.reference, j.customer_name, j.destination_port, j.shipment_id FROM job j WHERE j.id = $1`, [jobId])).rows[0];
  if (!j) throw new WorkflowError('not_found', 'Not found.');
  const s = j.shipment_id ? (await tx.query(`SELECT booking_no, bl_no, (SELECT string_agg(DISTINCT container_no, ', ') FROM leg_container c WHERE c.shipment_id = shipment.id) AS containers FROM shipment WHERE id = $1`, [j.shipment_id])).rows[0] : null;
  const eta = await etaOf(tx, jobId).catch(() => null);
  return { reference: j.reference, customer: j.customer_name, booking: s?.booking_no ?? null, bl: s?.bl_no ?? null, company: await companyName(tx), port: j.destination_port ?? null, eta: eta ? eta.toISOString().slice(0, 10) : null, containers: s?.containers ?? null };
}

const refLine = (f: JobFacts, l: 'en' | 'ar') => [f.reference, f.booking ? (l === 'en' ? `booking ${f.booking}` : `الحجز ${f.booking}`) : null, f.bl ? (l === 'en' ? `B/L ${f.bl}` : `بوليصة الشحن ${f.bl}`) : null].filter(Boolean).join(l === 'en' ? ', ' : '، ');

export async function openItems(tx: Tx, jobId: string): Promise<ListItem[]> {
  return (await tx.query(`SELECT doc_type, status = 'received_problem' AS problem FROM job_document_item WHERE job_id = $1 AND status IN ('requested', 'promised', 'received_problem') ORDER BY created_at`, [jobId])).rows as ListItem[];
}

/** The merge fields of an email type for one job and one language, filled from the job and the sender. */
export function fieldValues(f: JobFacts, sender: { sender_name: string | null; sender_role: string | null }, extra: Record<string, string | null> = {}) {
  return (l: 'en' | 'ar'): Record<string, string | null> => ({
    customer_name: f.customer ?? (l === 'en' ? 'Sir/Madam' : 'الفاضل'), job_number: f.reference, job_reference_line: refLine(f, l), bl_number: f.bl, booking_number: f.booking, container_numbers: f.containers,
    eta: f.eta, port_of_discharge: f.port, company_name: f.company, ...sender, ...extra,
  });
}

/** A preview of a template (the text being edited, or the saved layer) with a real job's data, or sample data when no job is chosen. Only a job the person may see is read. */
export async function previewTemplate(tx: Tx, actor: Actor, a: { kind: string; lang: 'en' | 'ar'; subject: string; body: string; jobId?: string | null }) {
  const def = EMAIL_KINDS[a.kind];
  if (!def) throw new WorkflowError('not_found', 'Not found.');
  const { renderMsg } = await import('./render.ts');
  if (!a.jobId) return { ...renderMsg(a.kind, a, sampleVars(a.kind, a.lang)), sample: true };
  await lockJob(tx, actor, a.jobId).catch(() => { throw new WorkflowError('not_found', 'Not found.'); });
  const f = await jobFactsForEmail(tx, a.jobId);
  const items = await openItems(tx, a.jobId);
  const extra: Record<string, string | null> = { requested_documents: items.length ? requestedDocumentsText(items, a.lang) : sampleVars(a.kind, a.lang).requested_documents ?? null };
  const sender = await senderVars(tx, actor.userId ?? null);
  return { ...renderMsg(a.kind, a, { ...fieldValues(f, sender, extra)(a.lang), ...(a.kind === 'handover_intro' ? { handover_line: sampleVars(a.kind, a.lang).handover_line, handed_to: sampleVars(a.kind, a.lang).handed_to, team_name: sampleVars(a.kind, a.lang).team_name } : {}) }), sample: false };
}

/** The "Template" dropdown on a draft: write the draft again from the layer chosen (their own, the company's or the default). Only a draft, only for the types that have templates. The draft's recipients are not touched. */
export async function redraftWithLayer(tx: Tx, actor: Actor, messageId: string, layer: 'user' | 'company' | 'default'): Promise<{ subject: string; body: string; used: unknown }> {
  const m = (await tx.query(`SELECT id, job_id, kind, status, language, spec FROM job_message WHERE id = $1 FOR UPDATE`, [messageId])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  await lockJob(tx, actor, m.job_id);
  if (m.status !== 'draft') throw new WorkflowError('conflict', 'Only a draft can be written again.');
  const spec = (m.spec ?? {}) as { kind?: string; docs?: string[]; to?: Department };
  const key = m.kind === 'document_request' && spec.docs ? 'document_request' : m.kind === 'doc_followup' ? 'document_followup' : m.kind === 'handover_intro' && spec.kind === 'handover_intro' ? 'handover_intro' : null;
  if (!key) throw new WorkflowError('invalid', 'This email has no templates: it is written by MARSA’s own wording.');
  const lang = (await customerLanguage(tx, (await tx.query(`SELECT customer_email, customer_name FROM job WHERE id = $1`, [m.job_id])).rows[0])) ?? 'en';
  const f = await jobFactsForEmail(tx, m.job_id);
  const sender = await senderVars(tx, actor.userId ?? null);
  const thread = await getThread(tx, m.job_id);
  const subject = thread?.subject ? `Re: ${thread.subject}` : `[${f.reference}] ${key === 'document_followup' ? 'Documents still needed' : key === 'document_request' ? 'Documents needed' : 'Your shipment'}`;
  let fallback; let extra: Record<string, string | null> = {};
  if (key === 'handover_intro') {
    const h = (await tx.query(`SELECT to_department, handed_to_user_id FROM job_handover WHERE message_id = $1`, [messageId])).rows[0];
    const dept = (h?.to_department ?? spec.to) as Department;
    const person = h?.handed_to_user_id ? ((await tx.query(`SELECT display_name FROM app_user WHERE id = $1`, [h.handed_to_user_id])).rows[0]?.display_name as string | undefined) ?? null : null;
    const facts = { reference: f.reference, customer: f.customer, person, dept, company: f.company, subject };
    fallback = introMessage(facts);
    extra = { handed_to: person };
    const base = fieldValues(f, sender);
    const out = await composeFromTemplates(tx, { kind: key, lang, userId: actor.userId ?? null, threadSubject: thread?.subject ?? null, fallback, only: layer,
      vars: (l) => ({ ...base(l), ...extra, team_name: l === 'en' ? DEPARTMENT_INFO[dept].short : DEPT_AR[dept], handover_line: handoverLine(facts, l) }) });
    return store(tx, actor, messageId, out);
  }
  const items: ListItem[] = (spec.docs ?? []).map((d) => ({ doc_type: d, problem: false }));
  const refs = { reference: f.reference, booking: f.booking, bl: f.bl, customer: f.customer, company: f.company };
  fallback = listMessage(key === 'document_followup' ? 'followup' : 'request', items, refs, subject);
  const base = fieldValues(f, sender);
  const out = await composeFromTemplates(tx, { kind: key, lang, userId: actor.userId ?? null, threadSubject: thread?.subject ?? null, fallback, only: layer, vars: (l) => ({ ...base(l), requested_documents: requestedDocumentsText(items, l) }) });
  return store(tx, actor, messageId, out);
}

async function store(tx: Tx, actor: Actor, messageId: string, out: { subject: string; body: string; used: unknown; empty: string[]; defaultCc: string[] }) {
  await tx.query(`UPDATE job_message SET subject = $2, body = $3, spec = (coalesce(spec, '{}'::jsonb) - 'blocked_fields' || $4::jsonb) WHERE id = $1`,
    [messageId, out.subject, out.body, JSON.stringify({ template: out.used, ...(out.empty.length ? { blocked_fields: out.empty } : {}) })]);
  await audit(tx, { actor: actor.label, action: 'email_template.draft_rewritten', entity: 'job_message', entityId: messageId, data: { used: out.used } });
  return { subject: out.subject, body: out.body, used: out.used };
}
