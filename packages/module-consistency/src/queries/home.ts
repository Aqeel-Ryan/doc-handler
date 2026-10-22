import { withTenant, type Tx } from '@marsa/db';
import { actorNames, DOC_TYPE_LABEL, type DocType } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { requirementsFor } from '../reconcile/run.ts';
import { today } from './today.ts';

/**
 * Read model for Today (docs/archive/UI-AND-ACCESS-FINDINGS.md §3). Built only from data that exists; nothing
 * here changes how problems are found. Every query runs under the caller's RLS scope (tenant, and
 * from S4 the visible-shipments policy), so a user only ever counts what they can open.
 *
 *   Needs you          open live problems due within 72 hours (or with no deadline) whose message has not
 *                      been approved or sent, plus documents waiting for a person to check them.
 *   Waiting on others  open problems whose message was approved (copy-and-send) or sent through MARSA.
 *   No open problems   active shipments with no open problem, nothing to check and nothing being read.
 */

const docName = (t: string | null | undefined) => (t ? DOC_TYPE_LABEL[t as DocType] ?? t.replace(/_/g, ' ') : 'document').toLowerCase();

interface Evidence { role: string; docType: string; raw: string | null }
interface FindingRow {
  id: string; shipment_id: string; shipment_reference: string; rule_id: string; title: string; detail: string;
  deadline_at: Date | null; owner_party_role: string; severity: string; evidence: Evidence[] | null;
}

/** "The invoice and the packing list don't agree" when the evidence names two documents; the rule title otherwise. */
export function plainProblem(f: Pick<FindingRow, 'title' | 'detail' | 'evidence' | 'rule_id'>): { title: string; text: string } {
  const ev = f.evidence ?? [];
  const subject = ev.find((e) => e.role === 'subject');
  const other = ev.find((e) => e.role !== 'subject' && e.raw && e.docType !== subject?.docType);
  if (subject?.raw && other?.raw) {
    const a = docName(other.docType);
    const b = docName(subject.docType);
    return { title: `The ${a} and the ${b} don't agree`, text: `The ${a} says ${other.raw}. The ${b} says ${subject.raw}.` };
  }
  return { title: f.title, text: f.detail };
}

const TASK_TITLE: Record<string, string> = {
  classification_triage: 'What kind of document is this?',
  extraction_review: 'Some values need a person to check them',
  subtype_choice: 'Draft or final bill of lading?',
  match_conflict: 'This document may be on the wrong shipment',
  manual_verification: 'Please check this document',
};

/** Plain words for a review task. Stored technical reasons stay on the review screen behind "Show details". */
function taskWords(kind: string, reason: string | null, message: string | null): { title: string; message: string } {
  if (kind === 'extraction_review' && reason && (reason.startsWith('extraction_') || reason === 'ocr_unavailable')) {
    return { title: "We couldn't read one document", message: 'MARSA could not read it. You can type the values in, or try reading it again.' };
  }
  if (kind === 'extraction_review') return { title: TASK_TITLE[kind]!, message: 'MARSA was not sure about some values. A person needs to confirm them.' };
  if (kind === 'classification_triage') return { title: TASK_TITLE[kind]!, message: 'MARSA could not tell what kind of document this is.' };
  return { title: TASK_TITLE[kind] ?? 'Please check this document', message: message ?? 'A person needs to look at this document.' };
}

export interface Activity { kind: 'approved' | 'sent'; at: Date; actor: string }

export async function homeData(deps: Deps, tenantId: string, now: Date, actor: string | null) {
  const due = await today(deps.db, tenantId, now);
  return withTenant(deps.db, tenantId, async (tx) => {
    const open = (await tx.query<FindingRow>(
      `SELECT f.id, f.shipment_id, s.reference AS shipment_reference, f.rule_id, f.title, f.detail, f.deadline_at, f.owner_party_role, f.severity, f.evidence
       FROM finding f JOIN shipment s ON s.id = f.shipment_id
       WHERE f.state = 'open' AND f.mode = 'live' AND NOT s.is_retrospective AND s.archived_at IS NULL`)).rows;
    const latest = await latestMessageActivity(tx, open.map((f) => f.id));
    const names = await actorNames(tx, [...latest.values()].map((a) => a.actor));

    const waiting = open.filter((f) => latest.has(f.id)).map((f) => {
      const a = latest.get(f.id)!;
      const n = names.get(a.actor);
      const who = a.actor === actor ? 'You' : n && !n.unverified ? n.name : 'Someone on your team';
      const when = fmtDate(a.at);
      return {
        finding_id: f.id, shipment_id: f.shipment_id, shipment_reference: f.shipment_reference,
        title: `${plainProblem(f).title} · ${f.shipment_reference}`,
        text: a.kind === 'sent'
          ? `${who} sent a message on ${when}. No reply yet.`
          : `${who} approved a message on ${when}. The problem is still open.`,
        kind: a.kind, at: a.at,
      };
    });
    const waitingIds = new Set(waiting.map((w) => w.finding_id));
    const problems = due.filter((f) => !waitingIds.has(f.id)).map((f) => ({
      finding_id: f.id, shipment_id: f.shipment_id, shipment_reference: f.shipment_reference,
      ...plainProblem(f as FindingRow), deadline_at: f.deadline_at, owner_party_role: f.owner_party_role, severity: f.severity,
      subject_doc_type: f.subject_doc_type, rank: f.rank,
    }));
    const dueIds = new Set(due.map((f) => f.id));
    const later = open.filter((f) => !waitingIds.has(f.id) && !dueIds.has(f.id)).length;

    const docs = (await tx.query(
      `SELECT d.id AS document_id, d.shipment_id, s.reference AS shipment_reference, d.doc_type, v.filename,
              array_agg(t.kind ORDER BY t.created_at) AS kinds, min(t.created_at) AS since,
              (array_agg(t.reason->>'message' ORDER BY t.created_at))[1] AS message,
              (array_agg(t.reason->>'reason' ORDER BY t.created_at))[1] AS reason
       FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id
       JOIN LATERAL (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE t.state = 'open' AND s.archived_at IS NULL
       GROUP BY d.id, s.reference, v.filename ORDER BY min(t.created_at) DESC`)).rows.map((r) => ({
      document_id: r.document_id, shipment_id: r.shipment_id, shipment_reference: r.shipment_reference, doc_type: r.doc_type,
      filename: r.filename, kinds: r.kinds, since: r.since, ...taskWords(r.kinds[0], r.reason, r.message),
    }));

    const ships = (await tx.query(
      `SELECT s.id, s.reference, s.direction, s.mode, s.origin_country, s.destination_country, s.is_free_zone, s.created_at,
              (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id) AS documents,
              (SELECT count(*)::int FROM finding f WHERE f.shipment_id = s.id AND f.state = 'open' AND f.mode = 'live') AS open_findings,
              (SELECT count(*)::int FROM review_task t JOIN document d ON d.id = t.document_id WHERE d.shipment_id = s.id AND t.state = 'open') AS open_tasks,
              (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id AND d.status IN ('received', 'extracting')) AS reading
       FROM shipment s WHERE s.archived_at IS NULL AND NOT s.is_retrospective ORDER BY s.created_at DESC`)).rows;
    const noProblems = [];
    for (const s of ships.filter((x) => !x.open_findings && !x.open_tasks && !x.reading)) {
      const reqs = await requirementsFor(tx, tenantId, s);
      noProblems.push({
        id: s.id, reference: s.reference, documents: s.documents,
        note: !s.documents ? 'No documents yet' : reqs && reqs.length ? null : 'Required documents not checked',
      });
    }

    return {
      problems, later, documents: docs, waiting, noProblems,
      counts: { needYou: problems.length + docs.length, waiting: waiting.length, noProblems: noProblems.length, review: docs.length },
    };
  });
}

/** Latest approval (audit draft.approved) or send through MARSA (outbound_message, no reply yet) per finding. */
async function latestMessageActivity(tx: Tx, findingIds: string[]): Promise<Map<string, Activity>> {
  const out = new Map<string, Activity>();
  if (!findingIds.length) return out;
  const approvals = (await tx.query(
    `SELECT DISTINCT ON (entity_id) entity_id, at, actor FROM audit_entry
     WHERE entity = 'finding' AND action = 'draft.approved' AND entity_id = ANY($1) ORDER BY entity_id, at DESC`, [findingIds])).rows;
  for (const a of approvals) out.set(a.entity_id, { kind: 'approved', at: a.at, actor: a.actor });
  {
    const sends = (await tx.query(
      `SELECT DISTINCT ON (finding_id) finding_id::text, sent_at AS at, created_by AS actor FROM outbound_message
       WHERE status = 'sent' AND replied_at IS NULL AND finding_id::text = ANY($1) ORDER BY finding_id, sent_at DESC`, [findingIds])).rows;
    for (const s of sends) {
      const prev = out.get(s.finding_id);
      if (!prev || prev.at < s.at || prev.kind === 'approved') out.set(s.finding_id, { kind: 'sent', at: s.at, actor: s.actor });
    }
  }
  return out;
}

const fmtDate = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Qatar' }).format(new Date(d));
