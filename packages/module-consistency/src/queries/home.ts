import { withTenant, type Tx } from '@marsa/db';
import { actorNames, dbEntitlements, DOC_TYPE_LABEL, findingVisible, type DocType } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { reviewItems } from './documents.ts';
import { today } from './today.ts';
import { arrivingWithin, trackingSettings } from '@marsa/module-tracking';
import { shipmentFile } from './shipments.ts';

/**
 * Read model for Today (docs/archive/UI-AND-ACCESS-FINDINGS.md §3). Built only from data that exists; nothing
 * here changes how problems are found. Every query runs under the caller's RLS scope (tenant, and
 * from S4 the visible-shipments policy), so a user only ever counts what they can open.
 *
 *   Needs you          open live problems due within 72 hours (or with no deadline) whose message has not
 *                      been approved or sent, plus documents waiting for a person to check them.
 *   Waiting on others  open problems whose message was copied (to send it yourself) or sent through MARSA.
 *   Clear today        shipments updated today (in the person's own time zone) that have no open problem,
 *                      nothing to review and nothing being read. Older quiet shipments are not listed.
 */

const docName = (t: string | null | undefined) => (t ? DOC_TYPE_LABEL[t as DocType] ?? t.replace(/_/g, ' ') : 'document').toLowerCase();

interface Evidence { role: string; docType: string; raw: string | null }
interface FindingRow {
  id: string; shipment_id: string; shipment_reference: string; rule_id: string; title: string; detail: string;
  deadline_at: Date | null; owner_party_role: string; severity: string; evidence: Evidence[] | null;
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** The rule's own title (what differs) and, when the evidence names the documents, what each one says: "The commercial
 *  invoice says 171 kg. The packing list says 176 kg." Every other document that shows a value is named, grouped by what it says. */
export function plainProblem(f: Pick<FindingRow, 'title' | 'detail' | 'evidence' | 'rule_id'>): { title: string; text: string } {
  const ev = f.evidence ?? [];
  const subject = ev.find((e) => e.role === 'subject');
  const others = ev.filter((e) => e.role !== 'subject' && e.raw && e.docType !== subject?.docType);
  if (subject?.raw && others.length) {
    const b = docName(subject.docType);
    const byValue = new Map<string, string[]>();
    for (const e of others) byValue.set(e.raw!, [...new Set([...(byValue.get(e.raw!) ?? []), docName(e.docType)])]);
    const said = [...byValue].map(([raw, docs]) => `The ${list(docs)} ${docs.length > 1 ? 'say' : 'says'} ${raw}.`).join(' ');
    return { title: f.title, text: `${said} The ${b} says ${subject.raw}.` };
  }
  return { title: f.title, text: f.detail };
}

/** "Arrives in 3 days": in hours up to a day, then whole days. */
export function arrivesIn(hoursLeft: number): string {
  if (hoursLeft < 1) return 'Arrives within the hour';
  if (hoursLeft < 24) return `Arrives in ${Math.round(hoursLeft)} hour${Math.round(hoursLeft) === 1 ? '' : 's'}`;
  const d = Math.round(hoursLeft / 24);
  return `Arrives in ${d} day${d === 1 ? '' : 's'}`;
}

export interface Activity { kind: 'copied' | 'sent'; at: Date; actor: string }

export const DEFAULT_TZ = 'Asia/Qatar';

/** The zone is the person's own, saved from their browser; anything unknown falls back to Qatar time. */
export function validZone(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TZ;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { return DEFAULT_TZ; }
}

export async function homeData(deps: Deps, tenantId: string, now: Date, actor: string | null, timezone?: string | null) {
  const tz = validZone(timezone);
  const due = await today(deps.db, tenantId, now);
  return withTenant(deps.db, tenantId, async (tx) => {
    const open = (await tx.query<FindingRow>(
      `SELECT f.id, f.shipment_id, s.reference AS shipment_reference, f.rule_id, f.title, f.detail, f.deadline_at, f.owner_party_role, f.severity, f.evidence
       FROM finding f JOIN shipment s ON s.id = f.shipment_id
       WHERE f.state = 'open' AND f.mode = 'live' AND NOT s.is_retrospective AND s.archived_at IS NULL`)).rows;
    const readable = await dbEntitlements(tx, () => now).readable();
    for (let i = open.length - 1; i >= 0; i--) if (!findingVisible(open[i]!.rule_id, readable)) open.splice(i, 1);
    const latest = await latestMessageActivity(tx, open.map((f) => f.id));
    const names = await actorNames(tx, [...latest.values()].map((a) => a.actor));

    const waiting = open.filter((f) => latest.has(f.id)).map((f) => {
      const a = latest.get(f.id)!;
      const n = names.get(a.actor);
      const who = a.actor === actor ? 'You' : n && !n.unverified ? n.name : 'Someone on your team';
      const when = fmtDate(a.at, tz);
      return {
        finding_id: f.id, shipment_id: f.shipment_id, shipment_reference: f.shipment_reference,
        title: `${plainProblem(f).title} · ${f.shipment_reference}`,
        text: a.kind === 'sent'
          ? `Sent on ${when}. No reply yet.`
          : `${who === 'You' ? 'You' : who} copied this message on ${when}. The problem is still open.`,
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

    // Review items: the document, what is unresolved and where, from what is stored (see lib/words.ts in the web app).
    const docs = (await reviewItems(deps.db, tenantId)).map((i) => ({ ...i, filename: i.filename, since: i.since }));

    // Updated today = any activity on the shipment since local midnight: created, a document added, a problem
    // closed or commented, a message sent or copied, mail linked, details edited, restored.
    const ships = (await tx.query(
      `SELECT s.id, s.reference, s.created_at,
              (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id) AS documents,
              (SELECT count(*)::int FROM finding f WHERE f.shipment_id = s.id AND f.state = 'open' AND f.mode = 'live') AS open_findings,
              (SELECT count(*)::int FROM review_task t JOIN document d ON d.id = t.document_id WHERE d.shipment_id = s.id AND t.state = 'open') AS open_tasks,
              (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id AND d.status IN ('received', 'extracting')) AS reading,
              GREATEST(
                s.created_at,
                (SELECT max(v.created_at) FROM document d JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = s.id),
                (SELECT max(f.closed_at) FROM finding f WHERE f.shipment_id = s.id),
                (SELECT max(o.sent_at) FROM outbound_message o WHERE o.shipment_id = s.id AND o.status = 'sent'),
                (SELECT max(l.linked_at) FROM mail_link l WHERE l.shipment_id = s.id),
                (SELECT max(a.at) FROM audit_entry a WHERE a.entity = 'shipment' AND a.entity_id = s.id::text
                   AND a.action IN ('shipment.updated', 'shipment.created', 'shipment.unarchived', 'shipment.restored_after_delete')),
                (SELECT max(a.at) FROM audit_entry a JOIN finding f ON a.entity = 'finding' AND a.entity_id = f.id::text WHERE f.shipment_id = s.id)
              ) AS last_activity
       FROM shipment s WHERE s.archived_at IS NULL AND NOT s.is_retrospective ORDER BY s.created_at DESC`)).rows;
    const dayStart = (await tx.query(`SELECT (date_trunc('day', $1::timestamptz AT TIME ZONE $2) AT TIME ZONE $2) AS t`, [now, tz])).rows[0].t as Date;
    const clearToday = [];
    for (const s of ships.filter((x) => !x.open_findings && !x.open_tasks && !x.reading && new Date(x.last_activity) >= dayStart)) {
      clearToday.push({ id: s.id, reference: s.reference, documents: s.documents, updated_at: s.last_activity });
    }

    // Vessel tracking (company setting): a shipment arriving within 72 hours whose Documents checklist is not complete.
    const arrivals: Array<{ shipment_id: string; shipment_reference: string; text: string; arrival_at: Date; missing: number }> = [];
    if ((await trackingSettings(deps.db, tenantId)).enabled) {
      for (const a of await arrivingWithin(deps.db, tenantId, now, 72)) {
        const file = await shipmentFile(deps.db, tenantId, a.shipmentId, deps.rules);
        const missing = file?.checklist.rows.filter((r: { state: string }) => r.state === 'missing').length ?? 0;
        if (!missing) continue;
        arrivals.push({ shipment_id: a.shipmentId, shipment_reference: a.reference, arrival_at: a.arrival, missing,
          text: `${arrivesIn((a.arrival.getTime() - now.getTime()) / 3_600_000)} · ${missing} document${missing === 1 ? '' : 's'} missing` });
      }
    }

    return {
      problems, arrivals, later, documents: docs, waiting, clearToday, timezone: tz,
      counts: { needYou: problems.length + docs.length + arrivals.length, waiting: waiting.length, clearToday: clearToday.length, review: docs.length },
    };
  });
}

/** Latest approval (audit draft.approved) or send through MARSA (outbound_message, no reply yet) per finding. */
async function latestMessageActivity(tx: Tx, findingIds: string[]): Promise<Map<string, Activity>> {
  const out = new Map<string, Activity>();
  if (!findingIds.length) return out;
  const approvals = (await tx.query(
    `SELECT DISTINCT ON (entity_id) entity_id, at, actor FROM audit_entry
     WHERE entity = 'finding' AND action IN ('draft.approved', 'draft.copied') AND entity_id = ANY($1) ORDER BY entity_id, at DESC`, [findingIds])).rows;
  for (const a of approvals) out.set(a.entity_id, { kind: 'copied', at: a.at, actor: a.actor });
  {
    const sends = (await tx.query(
      `SELECT DISTINCT ON (fid) fid AS finding_id, sent_at AS at, created_by AS actor FROM (
         SELECT finding_id::text AS fid, sent_at, created_by FROM outbound_message WHERE status = 'sent' AND replied_at IS NULL AND finding_id::text = ANY($1)
         UNION ALL
         SELECT x::text AS fid, sent_at, created_by FROM outbound_message, unnest(also_finding_ids) AS x WHERE status = 'sent' AND replied_at IS NULL AND x::text = ANY($1)
       ) m ORDER BY fid, sent_at DESC`, [findingIds])).rows;
    for (const s of sends) {
      const prev = out.get(s.finding_id);
      // the later of a copy and a send wins
      if (!prev || prev.at < s.at) out.set(s.finding_id, { kind: 'sent', at: s.at, actor: s.actor });
    }
  }
  return out;
}

/** "14 Oct 2026", in the person's own time zone. */
const fmtDate = (d: Date, tz: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: tz }).format(new Date(d));
