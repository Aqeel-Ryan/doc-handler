import type { Tx } from '@marsa/db';
import { visibleDepartments } from '@marsa/access';
import { archive } from '../rates/lifecycle.ts';
import { receivables } from '../accounts.ts';
import { customsMeasures } from '../customs-measures.ts';
import { agreementReport } from '../inbox/shadow.ts';
import { unmetRequests } from '../inbox/items.ts';
import { WorkflowError, type Actor } from '../jobs.ts';

/**
 * Insights: one report per module, computed from what the person may already see.
 *  - Jobs are limited to the departments the person works in (and jobs handed on from them); shipments and documents are filtered by the database's own row-level security
 *    (the request runs as the person), so a count never includes a shipment they cannot open.
 *  - Margin figures exist only in the `margin` report and only for people who may see margins (`mayMargin`); no other report carries cost or margin.
 *  - Every figure says what it counts. Nothing is an estimate unless it says so.
 */
/** The reports someone can ask to have made on a schedule (and that the assistant is told about): fixed, so that adding a report does not change what the assistant is asked. */
export const SCHEDULABLE_REPORTS = ['jobs', 'quotes', 'inbox', 'documents', 'automation', 'accounts', 'margin'] as const;
export const REPORTS = [...SCHEDULABLE_REPORTS, 'customs'] as const;
export type ReportKey = (typeof REPORTS)[number];
export interface Ctx { actor: Actor; now: Date; mayMargin: boolean; modules: string[]; month?: string; from?: string; to?: string }
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
const D = 86_400_000;

export async function insight(tx: Tx, key: ReportKey, c: Ctx): Promise<Record<string, unknown>> {
  const need = (m: string) => { if (!c.modules.includes(m)) throw new WorkflowError('not_found', 'Not found.'); };
  switch (key) {
    case 'jobs': {
      const depts = [...visibleDepartments({ role: c.actor.role, functions: c.actor.functions })];
      if (!depts.length) return { counts: { open: 0, closed: 0 }, byDepartment: [], byMonth: [], ageing: [], idle: [], avgDaysToClose: null, definitions: {} };
      const rows = (await tx.query(
        `SELECT j.status, j.current_department AS dept, j.created_at, j.updated_at FROM job j
         WHERE j.current_department = ANY($1) OR EXISTS (SELECT 1 FROM job_handoff h WHERE h.job_id = j.id AND h.from_department = ANY($1))`, [depts])).rows;
      const open = rows.filter((r) => r.status === 'open'), closed = rows.filter((r) => r.status !== 'open');
      const age = (r: { created_at: Date }) => Math.floor((c.now.getTime() - new Date(r.created_at).getTime()) / D);
      const bucket = (lo: number, hi: number) => open.filter((r) => age(r) >= lo && age(r) <= hi).length;
      const idleDays = (r: { updated_at: Date }) => Math.floor((c.now.getTime() - new Date(r.updated_at).getTime()) / D);
      const byDept = new Map<string, { open: number; closed: number }>();
      for (const r of rows) { const e = byDept.get(r.dept) ?? { open: 0, closed: 0 }; if (r.status === 'open') e.open++; else e.closed++; byDept.set(r.dept, e); }
      const byMonth = new Map<string, number>();
      for (const r of rows) { const m = new Date(r.created_at).toISOString().slice(0, 7); byMonth.set(m, (byMonth.get(m) ?? 0) + 1); }
      const days = closed.map((r) => (new Date(r.updated_at).getTime() - new Date(r.created_at).getTime()) / D);
      return {
        counts: { open: open.length, closed: closed.length },
        byDepartment: [...byDept].map(([department, v]) => ({ department, ...v })),
        byMonth: [...byMonth].sort().map(([month, created]) => ({ month, created })),
        ageing: [{ bucket: '0-7 days', n: bucket(0, 7) }, { bucket: '8-14 days', n: bucket(8, 14) }, { bucket: '15-30 days', n: bucket(15, 30) }, { bucket: 'over 30 days', n: bucket(31, 100000) }],
        idle: [3, 7, 14].map((d) => ({ overDays: d, n: open.filter((r) => idleDays(r) > d).length })),
        avgDaysToClose: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null,
        definitions: { ageing: 'days since the job was created, open jobs only', idle: 'open jobs with no change for more than N days (the service level we watch)', avgDaysToClose: 'created to last change, for jobs that are no longer open' },
      };
    }
    case 'quotes': {
      need('sales');
      const a = await archive(tx, { from: c.from, to: c.to, withMargin: false, limit: 1 });
      const made = (await tx.query(`SELECT to_char(created_at, 'YYYY-MM') AS month, count(*)::int AS n FROM customer_quote GROUP BY 1 ORDER BY 1`)).rows;
      const decided = (await tx.query(`SELECT avg(extract(epoch FROM (COALESCE(accepted_at, closed_at) - created_at)) / 86400)::float8 AS d FROM customer_quote WHERE status IN ('accepted', 'rejected', 'expired') AND COALESCE(accepted_at, closed_at) IS NOT NULL`)).rows[0]?.d as number | null;
      return { stats: a.stats, quotationsMade: made, avgDaysToDecision: decided == null ? null : Math.round(decided * 10) / 10, definitions: { winRate: 'won / (won + lost + expired); quotations still open are not counted' } };
    }
    case 'inbox': {
      const month = c.month ?? c.now.toISOString().slice(0, 7);
      const unmet = await unmetRequests(tx, month);
      const items = (await tx.query(`SELECT status, closed_reason, count(*)::int AS n FROM inbound_triage WHERE kind = 'inbox' GROUP BY 1, 2`)).rows;
      const agreement = await agreementReport(tx, 30);
      return { month, unmet, items, agreement, definitions: { unmet: 'mail people closed as "not something MARSA does", by kind', agreement: 'how often the mail sorter and the rules agree (shadow mode, last 30 days)' } };
    }
    case 'documents': {
      need('ops_docs');
      const rows = (await tx.query(
        `SELECT coalesce(d.doc_type, 'unknown') AS doc_type, count(*)::int AS fields,
                count(*) FILTER (WHERE f.superseded_by IS NOT NULL AND EXISTS (SELECT 1 FROM extracted_field h WHERE h.id = f.superseded_by AND h.source = 'human'))::int AS corrected
         FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id WHERE f.source = 'llm' GROUP BY 1 ORDER BY 2 DESC`)).rows;
      const total = rows.reduce((a, r) => a + r.fields, 0), corrected = rows.reduce((a, r) => a + r.corrected, 0);
      return { fields: total, corrected, accuracyPct: total ? pct(total - corrected, total) : null, byType: rows.map((r) => ({ docType: r.doc_type, fields: r.fields, corrected: r.corrected, accuracyPct: pct(r.fields - r.corrected, r.fields) })), definitions: { accuracy: 'fields read by the model that no person later changed, over all fields read; a field nobody looked at counts as right, so this is a floor on errors, not proof of accuracy' } };
    }
    case 'automation': {
      const r = (await tx.query(
        `SELECT kind, count(*)::int AS made, count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'cancelled')::int AS discarded, count(*) FILTER (WHERE status IN ('draft', 'failed', 'sending'))::int AS waiting
         FROM job_message WHERE created_by LIKE 'service:%' GROUP BY kind ORDER BY made DESC`)).rows;
      const made = r.reduce((a, x) => a + x.made, 0), sent = r.reduce((a, x) => a + x.sent, 0), disc = r.reduce((a, x) => a + x.discarded, 0);
      return { made, sent, discarded: disc, waiting: made - sent - disc, usedPct: pct(sent, sent + disc), byKind: r, definitions: { used: 'drafts the automation wrote that a person then sent, over those sent or discarded; an edit before sending is not tracked' } };
    }
    case 'customs': {
      need('customs');
      return customsMeasures(tx);
    }
    case 'accounts': {
      need('accounts');
      const rec = await receivables(tx, c.now);
      const b = (lo: number, hi: number) => rec.filter((x) => x.days_overdue >= lo && x.days_overdue <= hi);
      const sum = (rs: typeof rec) => { const m = new Map<string, number>(); for (const x of rs) m.set(x.currency, Math.round(((m.get(x.currency) ?? 0) + x.outstanding) * 100) / 100); return [...m].map(([currency, total]) => ({ currency, total })); };
      const buckets = [['not yet due', -100000, 0], ['1-30 days late', 1, 30], ['31-60 days late', 31, 60], ['over 60 days late', 61, 100000]] as const;
      const pi = (await tx.query(`SELECT status, count(*)::int AS n, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM purchase_invoice_line l WHERE l.invoice_id = i.id AND l.result IN ('over', 'under', 'unexpected')))::int AS with_differences FROM purchase_invoice i GROUP BY 1`)).rows;
      return { receivables: buckets.map(([label, lo, hi]) => ({ bucket: label, invoices: b(lo, hi).length, outstanding: sum(b(lo, hi)) })), purchaseInvoices: pi, definitions: { ageing: 'days past the invoice due date, issued and unpaid invoices' } };
    }
    case 'margin': {
      if (!c.mayMargin) throw new WorkflowError('not_found', 'Not found.');
      need('sales');
      const byMonth = (await tx.query(`SELECT to_char(accepted_at, 'YYYY-MM') AS month, count(*)::int AS won, avg(margin_pct)::float8 AS avg_margin_pct FROM customer_quote WHERE status = 'accepted' AND accepted_at IS NOT NULL GROUP BY 1 ORDER BY 1`)).rows;
      const byCustomer = (await tx.query(`SELECT j.customer_name AS customer, count(*)::int AS won, avg(q.margin_pct)::float8 AS avg_margin_pct FROM customer_quote q JOIN job j ON j.id = q.job_id WHERE q.status = 'accepted' GROUP BY 1 ORDER BY 2 DESC LIMIT 20`)).rows;
      const r1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);
      return { byMonth: byMonth.map((r) => ({ ...r, avg_margin_pct: r1(r.avg_margin_pct) })), byCustomer: byCustomer.map((r) => ({ ...r, avg_margin_pct: r1(r.avg_margin_pct) })), definitions: { margin: 'the margin Sales confirmed on accepted quotations, averaged' } };
    }
  }
}
