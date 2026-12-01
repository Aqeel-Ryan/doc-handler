import type { Tx } from '@marsa/db';
import { etaOf } from '../timeline.ts';
import { rulesForJob } from '../customs-country.ts';
import { audit } from '@marsa/kernel';
import { composeFromTemplates } from '../email-templates/engine.ts';
import { senderVars } from '../email-templates/sender.ts';
import { composeDraft, customerLanguage, type Msg } from '../drafts/language.ts';
import { addEvent, type Actor } from '../jobs.ts';
import { companyName } from '../sales/sourcing.ts';
import { getThread } from '../thread.ts';
import { addWorkingDays, inSendWindow, localParts, scheduleNext, workingMorningAfter, zonedTime } from './calendar.ts';
import {
  calendarFor, docLabel, ensureChecklist, escalationPeople, FAR_FUTURE, jobFacts, jobPeople, loadSettings, nextCutoff, raiseTask, WAITING, type FollowupSettings,
} from './checklist.ts';
import type { DocReply } from './reply.ts';

/**
 * The follow-up engine. A minute-by-minute pass (the worker) and the few events that move the clock (a request or reminder sent, a person's own mail seen on the thread, a reply read).
 *  - Reconciling: documents on the job's file tick the checklist, from any channel (email, WhatsApp, upload). A document that failed reading or has problems is "received with a problem",
 *    is not counted as received and is still chased. A document that matches no item is noted; one that cannot be classified becomes a task, never a guess.
 *  - A reminder is a DRAFT reply on the customer thread, listing only what is still missing; it appears in Tasks on its due day and goes through the ApprovalGate like any message.
 *  - Never chases past a cut-off: at the cut-off a task is raised and chasing holds until a person decides. After the company's maximum, it escalates and stops.
 * Nothing in this file sends anything (apps/api/test/no-auto-send.unit.test.ts).
 */
export const FOLLOWUP_AUTOMATION: Actor = { label: 'service:followups', userId: null, role: 'staff', functions: ['documentation', 'operations'] };
const BAD = ['failed', 'match_conflict', 'rejected'];

const DOC_AR: Record<string, string> = {
  commercial_invoice: 'الفاتورة التجارية', packing_list: 'قائمة التعبئة', draft_bill_of_lading: 'مسودة بوليصة الشحن', final_bill_of_lading: 'بوليصة الشحن النهائية', certificate_of_origin: 'شهادة المنشأ',
  vgm_declaration: 'إقرار الوزن الإجمالي المتحقق (VGM)', shipping_instruction: 'تعليمات الشحن', booking_confirmation: 'تأكيد الحجز', dg_declaration: 'إقرار البضائع الخطرة', phytosanitary_certificate: 'الشهادة الصحية النباتية', saber_shipment_certificate: 'شهادة الشحنة (سابر)', saber_product_certificate: 'شهادة مطابقة المنتج (سابر)',
  health_certificate: 'الشهادة الصحية', supplier_invoice: 'فاتورة المورد', cmr: 'وثيقة CMR', air_waybill: 'بوليصة الشحن الجوي',
};

// ───────────────────────── the words of the draft (English and Arabic) ─────────────────────────
export interface ListItem { doc_type: string; problem: boolean }
interface Refs { reference: string; booking: string | null; bl: string | null; customer: string | null; company: string }
const refLine = (r: Refs) => [`${r.reference}`, r.booking ? `booking ${r.booking}` : null, r.bl ? `B/L ${r.bl}` : null].filter(Boolean).join(', ');
const refLineAr = (r: Refs) => [`${r.reference}`, r.booking ? `الحجز ${r.booking}` : null, r.bl ? `بوليصة الشحن ${r.bl}` : null].filter(Boolean).join('، ');

const docLineEn = (i: ListItem) => `  - ${docLabel(i.doc_type)}${i.problem ? ' (the copy we received could not be read: please send it again)' : ''}`;
const docLineAr = (i: ListItem) => `  - ${DOC_AR[i.doc_type] ?? docLabel(i.doc_type)}${i.problem ? ' (تعذّرت قراءة النسخة التي وصلتنا: يرجى إرسالها مرة أخرى)' : ''}`;
export const requestedDocumentsText = (items: ListItem[], l: 'en' | 'ar') => items.map(l === 'en' ? docLineEn : docLineAr).join('\n');
export function listMessage(kind: 'request' | 'followup', items: ListItem[], r: Refs, subject: string): { en: () => Msg; ar: () => Msg } {
  const en = docLineEn, ar = docLineAr;
  return {
    en: () => ({ subject, body: [`Dear ${r.customer ?? 'Sir/Madam'},`, '',
      kind === 'request' ? `To go ahead with ${refLine(r)} we need these documents:` : `We are still waiting for these documents for ${refLine(r)}:`, '',
      ...items.map(en), '', 'Please reply to this email with them attached.', ...(kind === 'followup' ? ['If you have already sent them, please ignore this note.'] : []), '', 'Best regards,', r.company].join('\n') }),
    ar: () => ({ subject, body: [`السيد/السيدة ${r.customer ?? 'الفاضل'}،`, '',
      kind === 'request' ? `لمتابعة ${refLineAr(r)} نحتاج إلى المستندات التالية:` : `ما زلنا بانتظار المستندات التالية الخاصة بـ ${refLineAr(r)}:`, '',
      ...items.map(ar), '', 'نرجو الرد على هذه الرسالة مع إرفاقها.', ...(kind === 'followup' ? ['وإن كنتم قد أرسلتموها بالفعل فنرجو تجاهل هذه الرسالة.'] : []), '', 'مع أطيب التحيات،', r.company].join('\n') }),
  };
}


/** The merge fields of a request or reminder for one language. */
const fieldValues = (r: Refs, items: ListItem[], sender: { sender_name: string | null; sender_role: string | null }) => (l: 'en' | 'ar'): Record<string, string | null> => ({
  customer_name: r.customer ?? (l === 'en' ? 'Sir/Madam' : 'الفاضل'), job_number: r.reference, job_reference_line: l === 'en' ? refLine(r) : refLineAr(r), bl_number: r.bl, booking_number: r.booking,
  company_name: r.company, requested_documents: requestedDocumentsText(items, l), ...sender,
});

async function refsOf(tx: Tx, j: Awaited<ReturnType<typeof jobFacts>>): Promise<Refs> {
  const s = j.shipment_id ? (await tx.query(`SELECT booking_no, bl_no FROM shipment WHERE id = $1`, [j.shipment_id])).rows[0] : null;
  return { reference: j.reference, booking: s?.booking_no ?? null, bl: s?.bl_no ?? null, customer: j.customer_name, company: await companyName(tx) };
}

async function writeDraft(tx: Tx, actor: Actor, jobId: string, kind: 'document_request' | 'doc_followup', items: ListItem[]): Promise<string | null> {
  const j = await jobFacts(tx, jobId);
  if (!j.customer_email) return null;
  const lang = await customerLanguage(tx, j);
  const thread = await getThread(tx, jobId);
  const refs = await refsOf(tx, j);
  const subject = thread?.subject ? `Re: ${thread.subject}` : `[${j.reference}] ${kind === 'doc_followup' ? 'Documents still needed' : 'Documents needed'}`;
  // The words: the person's own template, else the company's, else the code's own wording (the system default, the same text as email-templates/kinds.ts).
  const fallback = listMessage(kind === 'doc_followup' ? 'followup' : 'request', items, refs, subject);
  const msg = await composeFromTemplates(tx, {
    kind: kind === 'doc_followup' ? 'document_followup' : 'document_request', lang, userId: actor.userId ?? null, threadSubject: thread?.subject ?? null, fallback,
    vars: fieldValues(refs, items, await senderVars(tx, actor.userId ?? null)),
  });
  const spec = JSON.stringify({ kind, docs: items.map((i) => i.doc_type), template: msg.used, ...(msg.empty.length ? { blocked_fields: msg.empty } : {}) });
  const r = await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by, language, spec) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT DO NOTHING RETURNING id`, [jobId, kind, [j.customer_email], msg.defaultCc, msg.subject, msg.body, actor.label, lang, spec]);
  return r.rows[0]?.id ?? null;
}

/** The first request: a draft listing what has not been asked for yet (a person reads it and sends it). */
export async function draftRequest(tx: Tx, actor: Actor, jobId: string): Promise<string | null> {
  await ensureChecklist(tx, jobId, actor.label);
  const items = (await tx.query(`SELECT doc_type FROM job_document_item WHERE job_id = $1 AND status = 'not_requested' ORDER BY created_at`, [jobId])).rows.map((r) => ({ doc_type: r.doc_type as string, problem: false }));
  if (!items.length) return null;
  if ((await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'document_request' AND status IN ('draft', 'sending') AND spec->>'kind' = 'document_request'`, [jobId])).rows[0]) return null;
  const id = await writeDraft(tx, actor, jobId, 'document_request', items);
  if (id) { await addEvent(tx, jobId, { department: null, kind: 'checklist.request_drafted', actor: actor.label, summary: `A request for ${items.length} document${items.length === 1 ? '' : 's'} is drafted. Read it and send it.`, data: { message_id: id } }); await audit(tx, { actor: actor.label, action: 'checklist.request_drafted', entity: 'job', entityId: jobId, data: { message_id: id, docs: items.map((i) => i.doc_type) } }); }
  return id;
}

// ───────────────────────── documents arriving ─────────────────────────

interface Doc { id: string; doc_type: string | null; status: string; created_at: Date; source: string | null; also: string[] }
/** Ticks the checklist from the documents on the job's file. */
export async function reconcileDocuments(tx: Tx, jobId: string, now: Date): Promise<string[]> {
  const j = await jobFacts(tx, jobId);
  if (!j.shipment_id) return [];
  const out: string[] = [];
  const docs: Doc[] = (await tx.query(
    `SELECT d.id, d.doc_type, d.status, d.created_at, e.source, COALESCE((SELECT array_agg(a.doc_type) FROM document_also a WHERE a.document_id = d.id), '{}') AS also
     FROM document d LEFT JOIN LATERAL (SELECT envelope_id FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true LEFT JOIN ingest_envelope e ON e.id = v.envelope_id WHERE d.shipment_id = $1 ORDER BY d.created_at`, [j.shipment_id])).rows;
  const items = (await tx.query(`SELECT * FROM job_document_item WHERE job_id = $1 AND status <> 'not_needed' FOR UPDATE`, [jobId])).rows as Array<Record<string, any>>;
  const typesOf = (d: Doc) => [...(d.doc_type ? [d.doc_type] : []), ...d.also];
  const via = (s: string | null) => (s === 'email' ? 'email' : s === 'whatsapp' ? 'WhatsApp' : s ? 'upload' : 'upload');
  for (const it of items) {
    const mine = docs.filter((d) => typesOf(d).includes(it.doc_type));
    const good = mine.find((d) => !BAD.includes(d.status));
    const bad = mine.find((d) => BAD.includes(d.status));
    if (good && (it.status !== 'received' || it.document_id !== good.id)) {
      await tx.query(`UPDATE job_document_item SET status = 'received', document_id = $2, received_at = $3, received_via = $4, next_followup_at = NULL, paused_until = NULL, paused_reason = NULL, updated_at = now() WHERE id = $1`, [it.id, good.id, good.created_at, via(good.source)]);
      await addEvent(tx, jobId, { department: null, kind: 'checklist.received', actor: FOLLOWUP_AUTOMATION.label, summary: `${docLabel(it.doc_type)} received${good.source ? ` (${via(good.source)})` : ''}.`, data: { document_id: good.id } });
      out.push(`${docLabel(it.doc_type)} received`);
    } else if (!good && bad && !(it.status === 'received_problem' && it.document_id === bad.id)) {
      await tx.query(`UPDATE job_document_item SET status = 'received_problem', document_id = $2, received_at = NULL, received_via = $3, next_followup_at = COALESCE(next_followup_at, $4), updated_at = now() WHERE id = $1`, [it.id, bad.id, via(bad.source), now]);
      await addEvent(tx, jobId, { department: null, kind: 'checklist.received_problem', actor: FOLLOWUP_AUTOMATION.label, summary: `${docLabel(it.doc_type)} arrived but could not be used (${bad.status === 'failed' ? 'it could not be read' : 'it has a problem'}). It still counts as missing.`, data: { document_id: bad.id } });
      out.push(`${docLabel(it.doc_type)} received with a problem`);
    } else if (!good && !bad && it.document_id && (it.status === 'received' || it.status === 'received_problem')) {
      // The file it was linked to is gone (rejected away or removed). An item a person marked received by hand has no file behind it and stays as they left it.
      await tx.query(`UPDATE job_document_item SET status = CASE WHEN requested_at IS NULL THEN 'not_requested' ELSE 'requested' END, document_id = NULL, received_at = NULL, next_followup_at = COALESCE(next_followup_at, $2), updated_at = now() WHERE id = $1`, [it.id, now]);
    }
  }
  // Documents that match nothing on the checklist: noted once. Documents that cannot be classified: a task, once.
  const known = new Set(items.flatMap((i) => [i.doc_type as string]));
  const noted = new Set((await tx.query(`SELECT data->>'document_id' AS d FROM job_event WHERE job_id = $1 AND kind IN ('checklist.unlisted', 'checklist.unclassified')`, [jobId])).rows.map((r) => r.d as string));
  for (const d of docs) {
    if (noted.has(d.id) || BAD.includes(d.status)) continue;
    if (!d.doc_type && ['triage', 'review', 'received'].includes(d.status)) {
      await addEvent(tx, jobId, { department: null, kind: 'checklist.unclassified', actor: FOLLOWUP_AUTOMATION.label, summary: 'A file arrived that could not be classified. A person has to say what it is.', data: { document_id: d.id } });
      await raiseTask(tx, await jobPeople(tx, j), `A file on ${j.reference} could not be classified`, 'It was not matched to any document on the checklist. Open the job and say what it is.', `/jobs/${jobId}`);
      out.push('unclassified file');
    } else if (d.doc_type && !typesOf(d).some((t) => known.has(t)) && d.doc_type !== 'quotation') {
      await addEvent(tx, jobId, { department: null, kind: 'checklist.unlisted', actor: FOLLOWUP_AUTOMATION.label, summary: `${docLabel(d.doc_type)} arrived. It is attached to the job, but it is not on the checklist.`, data: { document_id: d.id } });
      await raiseTask(tx, await jobPeople(tx, j), `${docLabel(d.doc_type)} arrived on ${j.reference} but is not on the checklist`, 'It is attached to the job. Add it to the checklist if it is needed.', `/jobs/${jobId}`);
      out.push(`${docLabel(d.doc_type)} not on the checklist`);
    }
  }
  return out;
}

// ───────────────────────── the pass ─────────────────────────

const holdActive = (f: Record<string, any> | undefined, now: Date) => !!f?.hold_reason && (!f.hold_until || new Date(f.hold_until) > now);

/** One pass over the company. Returns what it did, for the log. */
export async function followupTick(tx: Tx, now: Date): Promise<string[]> {
  const out: string[] = [];
  const settings = await loadSettings(tx);
  const jobs = (await tx.query(
    `SELECT j.id FROM job j WHERE j.status = 'open' AND COALESCE((j.details->>'paused') IS NULL, true) AND EXISTS (SELECT 1 FROM job_document_item i WHERE i.job_id = j.id AND i.status <> 'not_needed')`)).rows; // also jobs whose items are all in: a file that later fails or goes away puts its item back
  for (const { id } of jobs) {
    const j = await jobFacts(tx, id);
    const cal = await calendarFor(tx, j, settings);
    for (const line of await reconcileDocuments(tx, id, now)) out.push(`${j.reference}: ${line}`);
    const fu = (await tx.query(`SELECT * FROM job_followup WHERE job_id = $1`, [id])).rows[0];
    if (fu?.stopped_reason || holdActive(fu, now)) continue;
    const items = (await tx.query(`SELECT * FROM job_document_item WHERE job_id = $1 AND status IN ('requested', 'promised', 'received_problem') ORDER BY created_at`, [id])).rows as Array<Record<string, any>>;
    const active = items.filter((i) => !(i.paused_until && new Date(i.paused_until) > now));
    if (!active.length) continue;
    const cutoff = await nextCutoff(tx, j);
    // At the cut-off nobody chases on: a person decides.
    if (cutoff && now >= cutoff.at) {
      if (fu?.cutoff_task_for && new Date(fu.cutoff_task_for).getTime() === cutoff.at.getTime()) continue;
      const names = active.map((i) => docLabel(i.doc_type)).join(', ');
      await raiseTask(tx, await escalationPeople(tx, j), `${j.reference}: the ${cutoff.kind.replace('_cutoff', '').toUpperCase()} cut-off has passed and these documents are still missing: ${names}`, 'MARSA has stopped chasing. Decide what to do: call the customer, ask for an extension from the carrier, or resume the reminders.', `/jobs/${j.id}`);
      await tx.query(`UPDATE job_followup SET cutoff_task_for = $2, hold_reason = 'cutoff', hold_until = NULL, updated_at = now() WHERE job_id = $1`, [id, cutoff.at]);
      await addEvent(tx, id, { department: null, kind: 'followup.cutoff', actor: FOLLOWUP_AUTOMATION.label, summary: `The ${cutoff.kind} has passed with documents still missing. Chasing stopped; a task was raised.`, data: { cutoff: cutoff.at.toISOString(), docs: active.map((i) => i.doc_type) } });
      await audit(tx, { actor: FOLLOWUP_AUTOMATION.label, action: 'followup.cutoff_task', entity: 'job', entityId: id, data: { cutoff: cutoff.at.toISOString(), docs: active.map((i) => i.doc_type) } });
      out.push(`${j.reference}: cut-off passed, task raised`);
      continue;
    }
    // A cut-off that came up after the reminder was planned brings it forward.
    if (cutoff) for (const it of active) {
      if (!it.next_followup_at || new Date(it.next_followup_at) <= now) continue;
      const base = it.last_followup_at ?? it.requested_at ?? now;
      const eff = scheduleNext(new Date(base), settings.repeatEveryDays, cutoff.at, cal);
      if (eff < new Date(it.next_followup_at) && eff > now) { await tx.query(`UPDATE job_document_item SET next_followup_at = $2 WHERE id = $1`, [it.id, eff]); it.next_followup_at = eff; }
    }
    // The arrival sets deadlines too: documents are wanted this many days before it (the country's profile), whichever is sooner than the usual rhythm; two days before it
    // anything still open goes to the job's owner and the Owners and Managers.
    const eta = await etaOf(tx, id);
    if (eta) {
      const rules = await rulesForJob(tx, id);
      const packDays = rules.status === 'ok' && typeof rules.profile.fields.document_pack_days_before_eta?.value === 'number' ? (rules.profile.fields.document_pack_days_before_eta.value as number) : null;
      if (packDays != null) {
        const wanted = new Date(eta.getTime() - packDays * 86_400_000);
        for (const it of active) if (!it.next_followup_at || new Date(it.next_followup_at) > (wanted > now ? wanted : now)) { const when = wanted > now ? wanted : now; await tx.query(`UPDATE job_document_item SET next_followup_at = $2 WHERE id = $1`, [it.id, when]); it.next_followup_at = when; }
      }
      const escalateDays = rules.status === 'ok' && typeof rules.profile.fields.document_escalation_days_before_eta?.value === 'number' ? (rules.profile.fields.document_escalation_days_before_eta.value as number) : null;
      if (escalateDays != null && now.getTime() >= eta.getTime() - escalateDays * 86_400_000 && now < eta) {
        await raiseTask(tx, await escalationPeople(tx, j), `${j.reference}: documents still missing ${escalateDays} day${escalateDays === 1 ? '' : 's'} before arrival`, `Still missing: ${active.map((i) => docLabel(i.doc_type)).join(', ')}. The vessel arrives on ${eta.toISOString().slice(0, 10)}.`, `/jobs/${id}`);
      }
    }
    const due = active.filter((i) => i.next_followup_at && new Date(i.next_followup_at) <= now);
    if (!due.length || !inSendWindow(now, cal)) { await refreshOpenDraft(tx, id, active); continue; }
    const exhausted = due.filter((i) => i.followup_count >= settings.maxFollowups);
    if (exhausted.length) {
      const names = exhausted.map((i) => docLabel(i.doc_type)).join(', ');
      await raiseTask(tx, await escalationPeople(tx, j), `${j.reference}: no answer after ${settings.maxFollowups} reminders for ${names}`, 'MARSA has stopped chasing. Call the customer or decide what happens next.', `/jobs/${j.id}`);
      await tx.query(`UPDATE job_document_item SET escalated_at = $2 WHERE id = ANY($1)`, [exhausted.map((i) => i.id), now]);
      await tx.query(`UPDATE job_followup SET stopped_reason = 'escalated', updated_at = now() WHERE job_id = $1`, [id]);
      await addEvent(tx, id, { department: null, kind: 'followup.escalated', actor: FOLLOWUP_AUTOMATION.label, summary: `No answer after ${settings.maxFollowups} reminders. Chasing stopped and the job's owner and managers were told.`, data: { docs: exhausted.map((i) => i.doc_type) } });
      await audit(tx, { actor: FOLLOWUP_AUTOMATION.label, action: 'followup.escalated', entity: 'job', entityId: id, data: { docs: exhausted.map((i) => i.doc_type), reminders: settings.maxFollowups } });
      out.push(`${j.reference}: escalated`);
      continue;
    }
    if (await refreshOpenDraft(tx, id, due)) continue;
    const mid = await writeDraft(tx, FOLLOWUP_AUTOMATION, id, 'doc_followup', due.map((i) => ({ doc_type: i.doc_type, problem: i.status === 'received_problem' })));
    if (mid) {
      await addEvent(tx, id, { department: null, kind: 'followup.drafted', actor: FOLLOWUP_AUTOMATION.label, summary: `A reminder for ${due.length} document${due.length === 1 ? '' : 's'} is drafted. Read it and approve it to send.`, data: { message_id: mid } });
      await audit(tx, { actor: FOLLOWUP_AUTOMATION.label, action: 'followup.drafted', entity: 'job', entityId: id, data: { message_id: mid, docs: due.map((i) => i.doc_type) } });
      out.push(`${j.reference}: reminder drafted`);
    }
  }
  return out;
}

/** A reminder waiting for a person is kept in step with what is missing now (cancelled when nothing is). True when one exists. */
async function refreshOpenDraft(tx: Tx, jobId: string, items: Array<Record<string, any>>): Promise<boolean> {
  const d = (await tx.query(`SELECT id, spec FROM job_message WHERE job_id = $1 AND kind = 'doc_followup' AND status = 'draft'`, [jobId])).rows[0];
  if (!d) return (await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'doc_followup' AND status = 'sending'`, [jobId])).rows.length > 0;
  const listed = (d.spec?.docs ?? []) as string[];
  const missing = (await tx.query(`SELECT doc_type, status FROM job_document_item WHERE job_id = $1 AND status IN ('requested', 'promised', 'received_problem') AND doc_type = ANY($2)`, [jobId, listed])).rows;
  if (!missing.length) { await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE id = $1`, [d.id]); return false; }
  if (missing.length !== listed.length) {
    const j = await jobFacts(tx, jobId);
    const msg = composeDraft('doc_followup', await customerLanguage(tx, j), listMessage('followup', missing.map((m) => ({ doc_type: m.doc_type, problem: m.status === 'received_problem' })), await refsOf(tx, j), (await tx.query(`SELECT subject FROM job_message WHERE id = $1`, [d.id])).rows[0].subject));
    await tx.query(`UPDATE job_message SET body = $2, subject = $3, spec = $4 WHERE id = $1`, [d.id, msg.body, msg.subject, JSON.stringify({ kind: 'doc_followup', docs: missing.map((m) => m.doc_type) })]);
  }
  void items;
  return true;
}

// ───────────────────────── events that move the clock ─────────────────────────

/** A request or a reminder went out (called by the send route's success path). */
export async function onDocMessageSent(tx: Tx, messageId: string, now: Date = new Date()): Promise<void> {
  const m = (await tx.query(`SELECT id, job_id, kind, to_addrs, spec FROM job_message WHERE id = $1`, [messageId])).rows[0];
  if (!m || !['document_request', 'doc_followup'].includes(m.kind)) return;
  const j = await jobFacts(tx, m.job_id);
  const s = await loadSettings(tx);
  const cal = await calendarFor(tx, j, s);
  const cutoff = await nextCutoff(tx, j);
  const docs = (m.spec?.docs as string[] | undefined) ?? null;
  const rows = (await tx.query(`SELECT * FROM job_document_item WHERE job_id = $1 AND status <> 'not_needed' AND status <> 'received' AND ($2::text[] IS NULL OR doc_type = ANY($2))`, [m.job_id, docs])).rows;
  if (m.kind === 'document_request') {
    const next = scheduleNext(now, s.firstAfterDays, cutoff?.at ?? null, cal);
    for (const it of rows.filter((r) => r.status === 'not_requested' || r.status === 'received_problem'))
      await tx.query(`UPDATE job_document_item SET status = CASE WHEN status = 'received_problem' THEN status ELSE 'requested' END, requested_at = COALESCE(requested_at, $2), requested_to = $3, request_message_id = $4, next_followup_at = $5, updated_at = now() WHERE id = $1`, [it.id, now, m.to_addrs, m.id, next]);
    await tx.query(`UPDATE job_followup SET stopped_reason = NULL, updated_at = now() WHERE job_id = $1`, [m.job_id]);
  } else {
    const next = scheduleNext(now, s.repeatEveryDays, cutoff?.at ?? null, cal);
    for (const it of rows.filter((r) => WAITING.includes(r.status)))
      await tx.query(`UPDATE job_document_item SET followup_count = followup_count + 1, last_followup_at = $2, next_followup_at = $3, updated_at = now() WHERE id = $1`, [it.id, now, next]);
  }
  await audit(tx, { actor: FOLLOWUP_AUTOMATION.label, action: m.kind === 'doc_followup' ? 'followup.sent' : 'checklist.request_sent', entity: 'job', entityId: m.job_id, data: { message_id: m.id, docs: rows.map((r) => r.doc_type) } });
}

/** Any message to the customer on the job went out: a question the customer asked has now been answered. */
export async function onCustomerMessageSent(tx: Tx, jobId: string): Promise<void> {
  await tx.query(`UPDATE job_followup SET hold_reason = NULL, hold_until = NULL, updated_at = now() WHERE job_id = $1 AND hold_reason = 'question'`, [jobId]);
}

/** A person's own email on the customer thread (sent from their mailbox, not through MARSA) counts as a reminder and resets the clock. */
export async function onStaffMailSeen(tx: Tx, jobId: string, now: Date): Promise<boolean> {
  const rows = (await tx.query(`SELECT * FROM job_document_item WHERE job_id = $1 AND status IN ('requested', 'promised', 'received_problem')`, [jobId])).rows;
  await onCustomerMessageSent(tx, jobId);
  if (!rows.length) return false;
  const j = await jobFacts(tx, jobId);
  const s = await loadSettings(tx);
  const cal = await calendarFor(tx, j, s);
  const cutoff = await nextCutoff(tx, j);
  const next = scheduleNext(now, s.repeatEveryDays, cutoff?.at ?? null, cal);
  for (const it of rows) await tx.query(`UPDATE job_document_item SET followup_count = followup_count + 1, last_followup_at = $2, next_followup_at = GREATEST($3, COALESCE(paused_until, $3)), updated_at = now() WHERE id = $1`, [it.id, now, next]);
  await addEvent(tx, jobId, { department: null, kind: 'followup.manual_seen', actor: FOLLOWUP_AUTOMATION.label, summary: 'A reminder written by hand on the thread was seen. The clock was reset.', data: {} });
  await audit(tx, { actor: FOLLOWUP_AUTOMATION.label, action: 'followup.manual_seen', entity: 'job', entityId: jobId, data: { docs: rows.map((r) => r.doc_type) } });
  return true;
}

// ───────────────────────── reading the customer's answer ─────────────────────────

const ymd = (d: Date, tz: string) => localParts(d, tz).ymd;
const prevDay = (day: string) => new Date(new Date(`${day}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);

/** Does this job have documents it is waiting for (so a customer's reply may be about them)? */
export async function waitingOn(tx: Tx, jobId: string): Promise<boolean> {
  return !!(await tx.query(`SELECT 1 FROM job_document_item WHERE job_id = $1 AND status IN ('requested', 'promised', 'received_problem') LIMIT 1`, [jobId])).rows[0];
}

/** What a read reply changes on the checklist (see the rules in docs/guides/document-followups.md). `now` = when the reply arrived. */
export async function applyDocReply(tx: Tx, jobId: string, r: DocReply, now: Date): Promise<string[]> {
  const out: string[] = [];
  const j = await jobFacts(tx, jobId);
  const s = await loadSettings(tx);
  const cal = await calendarFor(tx, j, s);
  const cutoff = await nextCutoff(tx, j);
  const all = (await tx.query(`SELECT * FROM job_document_item WHERE job_id = $1 AND status IN ('requested', 'promised', 'received_problem') ORDER BY created_at`, [jobId])).rows as Array<Record<string, any>>;
  const named = r.docs.length ? all.filter((i) => r.docs.includes(i.doc_type)) : [];
  const items = named.length ? named : all;
  const names = items.map((i) => docLabel(i.doc_type)).join(', ');
  const link = `/jobs/${jobId}`;
  const log = async (action: string, summary: string, extra: Record<string, unknown> = {}) => {
    await addEvent(tx, jobId, { department: null, kind: action, actor: FOLLOWUP_AUTOMATION.label, summary, data: { quote: r.quote, by: r.by, ...extra } });
    await audit(tx, { actor: FOLLOWUP_AUTOMATION.label, action, entity: 'job', entityId: jobId, data: { kind: r.kind, quote: r.quote, by: r.by, docs: items.map((i) => i.doc_type), ...extra } });
  };
  const people = await jobPeople(tx, j);
  const hold = async (reason: string, until: Date | null) => { await tx.query(`UPDATE job_followup SET hold_reason = $2, hold_until = $3, updated_at = now() WHERE job_id = $1`, [jobId, reason, until]); };

  if (r.kind === 'out_of_office') {
    if (!r.date) { await log('followup.out_of_office', 'An out-of-office reply came in. It gave no return date, so nothing was paused.'); return ['out of office, no date']; }
    const back = workingMorningAfter(prevDay(r.date), cal);
    await hold('out_of_office', back);
    await log('followup.out_of_office', `The customer is away until ${r.date}. Reminders are paused until then.`, { until: back.toISOString() });
    if (cutoff && back > cutoff.at) await raiseTask(tx, people, `${j.reference}: the customer is away until ${r.date}, after the ${cutoff.kind.replace('_cutoff', '').toUpperCase()} cut-off (${ymd(cutoff.at, cal.timezone)})`, 'Contact someone else at the customer, or decide what to do about the cut-off.', link);
    return ['out of office'];
  }
  if (!items.length) return out;
  switch (r.kind) {
    case 'promise': {
      if (!r.date) return out;
      const resume = workingMorningAfter(r.date, cal);
      for (const it of items) await tx.query(`UPDATE job_document_item SET status = 'promised', promised_by = $2, promise_quote = $3, promised_noted_at = $4, next_followup_at = $5, paused_until = NULL, paused_reason = NULL, updated_at = now() WHERE id = $1`, [it.id, r.date, r.quote, now, resume]);
      await log('followup.promise', `The customer promised ${names} by ${r.date}${r.quote ? ` (“${r.quote}”)` : ''}. No reminder before ${ymd(resume, cal.timezone)}.`, { date: r.date });
      if (cutoff && zonedTime(r.date, cal.businessEnd, cal.timezone) > cutoff.at) await raiseTask(tx, people, `${j.reference}: customer promised ${names} on ${r.date}, cut-off is ${ymd(cutoff.at, cal.timezone)}`, `The ${cutoff.kind.replace('_cutoff', '').toUpperCase()} cut-off comes before the promised date. Decide now: ask for it earlier, or ask the carrier for an extension.`, link);
      return [`promise ${r.date}`];
    }
    case 'vague': {
      const until = addWorkingDays(now, 2, cal);
      const suggest = ymd(addWorkingDays(now, 3, cal), cal.timezone);
      for (const it of items) await tx.query(`UPDATE job_document_item SET paused_until = $2, paused_reason = 'a vague promise', next_followup_at = $2, updated_at = now() WHERE id = $1`, [it.id, until]);
      await raiseTask(tx, people, `${j.reference}: confirm a date for ${names} with the customer`, `The customer said ${r.quote ? `“${r.quote}”` : 'they would send it'} without a date. Ask for one (suggested: ${suggest}) and enter it on the checklist. Reminders are paused for 2 working days.`, link);
      await log('followup.vague', `The customer gave no date${r.quote ? ` (“${r.quote}”)` : ''}. A task asks someone to confirm one; reminders are paused for 2 working days.`, { until: until.toISOString(), suggested: suggest });
      return ['vague promise'];
    }
    case 'already_sent': {
      const found = await findSent(tx, j, items, now);
      const missing = items.filter((i) => !found.includes(i.id));
      if (found.length) { await reconcileDocuments(tx, jobId, now); await log('followup.already_sent_found', 'The customer said it was already sent, and it was found and linked.', { items: found }); out.push('found'); }
      if (missing.length) {
        for (const it of missing) await tx.query(`UPDATE job_document_item SET paused_until = $2, paused_reason = 'the customer says it was sent', updated_at = now() WHERE id = $1`, [it.id, FAR_FUTURE]);
        await raiseTask(tx, people, `${j.reference}: customer says ${missing.map((i) => docLabel(i.doc_type)).join(', ')} was already sent, but it is not in the mailboxes`, 'Check with the customer or the other mailboxes. Reminders are paused until you decide.', link);
        await log('followup.already_sent_missing', 'The customer says it was already sent, but nothing matching was found. A task was raised; reminders are paused.', { items: missing.map((i) => i.id) });
        out.push('not found');
      }
      return out;
    }
    case 'cannot_provide': {
      for (const it of items) await tx.query(`UPDATE job_document_item SET paused_until = $2, paused_reason = 'the customer cannot provide it', updated_at = now() WHERE id = $1`, [it.id, FAR_FUTURE]);
      await raiseTask(tx, people, `${j.reference}: customer cannot provide ${names}`, `${r.quote ? `They wrote “${r.quote}”. ` : ''}Decide: mark it not needed, change the contact, or keep waiting. Reminders are paused until you decide.`, link);
      await log('followup.cannot_provide', `The customer says they cannot provide ${names}${r.quote ? ` (“${r.quote}”)` : ''}. A task asks someone to decide; reminders are paused.`);
      return ['cannot provide'];
    }
    case 'question': {
      await hold('question', null);
      await raiseTask(tx, people, `${j.reference}: the customer asked a question`, `${r.quote ? `“${r.quote}”. ` : ''}Reply to them. Reminders are paused until someone replies.`, link);
      await log('followup.question', 'The customer asked a question. A task was raised; reminders are paused until someone replies.');
      return ['question'];
    }
    default: return out;
  }
}

/** Looks for what the customer says they already sent: documents on the file, then mails linked to the file that carry a file of that kind. */
async function findSent(tx: Tx, j: Awaited<ReturnType<typeof jobFacts>>, items: Array<Record<string, any>>, now: Date): Promise<string[]> {
  if (!j.shipment_id) return [];
  const found: string[] = [];
  for (const it of items) {
    const doc = (await tx.query(`SELECT d.id FROM document d WHERE d.shipment_id = $1 AND (d.doc_type = $2 OR EXISTS (SELECT 1 FROM document_also a WHERE a.document_id = d.id AND a.doc_type = $2)) AND d.status NOT IN ('failed', 'match_conflict', 'rejected') LIMIT 1`, [j.shipment_id, it.doc_type])).rows[0];
    if (doc) { found.push(it.id); continue; }
    // A mail on the file whose attachment was filed as this type, within the last 60 days.
    const hit = (await tx.query(
      `SELECT a->>'document_id' AS id FROM mail_message m JOIN mail_link l ON l.mail_id = m.id, jsonb_array_elements(m.attachments) a
        WHERE l.shipment_id = $1 AND m.created_at > $3::timestamptz - interval '60 days' AND a->>'document_id' IS NOT NULL
          AND EXISTS (SELECT 1 FROM document d WHERE d.id = (a->>'document_id')::uuid AND d.doc_type = $2) LIMIT 1`, [j.shipment_id, it.doc_type, now])).rows[0];
    if (hit) found.push(it.id);
  }
  return found;
}

export type { FollowupSettings };
