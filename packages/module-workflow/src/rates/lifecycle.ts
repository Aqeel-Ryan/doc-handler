import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent } from '../jobs.ts';

/**
 * What happens to rates and quotations over time.
 *  - Contract-rate expiry: a rate sheet whose end date (its own, else the latest of its lines) is within the company's warning window (14 days unless changed) or has passed alerts the
 *    sales people and the Owners and Managers, once per sheet and date.
 *  - A quotation that was sent and whose validity passed without an answer becomes EXPIRED (it is kept, with the date), and says so on the job.
 *  - The archive and the win rate: won (accepted), lost (declined), expired. Win rate = won / (won + lost + expired) over quotations that were decided or ran out; quotations still open
 *    are not counted either way.
 */
const DAY = 86_400_000;

export async function rateExpiryTick(db: Db, tenantId: string, now: Date = new Date()): Promise<number> {
  return withTenant(db, tenantId, async (tx) => {
    const warn = Number((await tx.query(`SELECT rate_expiry_warn_days AS d FROM company_setting`)).rows[0]?.d ?? 14);
    const today = now.toISOString().slice(0, 10);
    const sheets = (await tx.query(
      `SELECT s.id, s.name, s.label, p.name AS partner, to_char(COALESCE(s.valid_to, (SELECT max(valid_to) FROM rate_line l WHERE l.sheet_id = s.id)), 'YYYY-MM-DD') AS ends,
              (SELECT count(*) FROM rate_line l WHERE l.sheet_id = s.id AND COALESCE(l.valid_to, s.valid_to) <= ($1::date + $2::int)) AS lines_ending
       FROM rate_sheet s JOIN freight_partner p ON p.id = s.partner_id WHERE s.status = 'active'`, [today, warn])).rows;
    let n = 0;
    for (const s of sheets) {
      if (!s.ends) continue;
      const ends = s.ends as string;
      const days = Math.round((Date.parse(ends) - Date.parse(today)) / DAY);
      if (days > warn) continue;
      const state = days < 0 ? 'expired' : 'expiring';
      const ids = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (role IN ('owner', 'manager', 'sales_manager', 'sales_coordinator') OR department = 'sales')`)).rows.map((r) => r.id as string);
      for (const id of ids) {
        if ((await tx.query(`SELECT 1 FROM user_alert WHERE user_id = $1 AND kind = 'rate_expiring' AND data->>'sheet_id' = $2 AND data->>'ends' = $3 AND data->>'state' = $4`, [id, s.id, ends, state])).rows[0]) continue;
        await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, data, created_at) VALUES (app_current_tenant(), $1, 'rate_expiring', $2, $3)`, [id, JSON.stringify({ sheet_id: s.id, sheet: s.name, label: s.label, partner: s.partner, ends, days, state, lines: Number(s.lines_ending) }), now]);
        n++;
      }
    }
    return n;
  });
}

/** Sent quotations whose validity has passed become expired. Returns how many. */
export async function expireQuotes(db: Db, tenantId: string, now: Date = new Date()): Promise<number> {
  return withTenant(db, tenantId, async (tx) => {
    const rows = (await tx.query(`UPDATE customer_quote SET status = 'expired', closed_at = $1 WHERE status = 'sent' AND valid_until IS NOT NULL AND valid_until < $2::date RETURNING id, job_id, to_char(valid_until, 'YYYY-MM-DD') AS valid_until`, [now, now.toISOString().slice(0, 10)])).rows;
    for (const r of rows) {
      await addEvent(tx, r.job_id, { department: 'sales', kind: 'quote.expired', actor: 'system:quotes', summary: `The quotation expired on ${r.valid_until} without an answer. Revise it with a current rate, or close the job.` });
      await audit(tx, { actor: 'system:quotes', action: 'quote.expired', entity: 'job', entityId: r.job_id, data: { quote_id: r.id } });
    }
    return rows.length;
  });
}

export interface ArchiveRow { id: string; job_id: string; job_reference: string; customer: string | null; status: 'accepted' | 'rejected' | 'expired'; currency: string; sell_amount: number; margin_pct?: number; valid_until: string | null; closed_at: Date | null; accepted_at: Date | null; lost_reason: string | null; source: string }
export interface Stats { won: number; lost: number; expired: number; open: number; decided: number; winRatePct: number | null; wonValue: Array<{ currency: string; total: number }>; byMonth: Array<{ month: string; won: number; lost: number; expired: number }>; lostReasons: Array<{ reason: string; n: number }> }

/** The archive (won, lost, expired) with filters, and the win rate over it. `withMargin` is true only for people who may see margins. */
export async function archive(tx: Tx, o: { from?: string; to?: string; status?: string; limit?: number; withMargin: boolean }): Promise<{ rows: ArchiveRow[]; stats: Stats }> {
  const from = o.from ?? '1970-01-01', to = o.to ?? '2999-12-31';
  const stamp = `COALESCE(q.accepted_at, q.closed_at, q.created_at)`;
  const rows = (await tx.query(
    `SELECT q.id, q.job_id, j.reference AS job_reference, j.customer_name AS customer, q.status, trim(q.currency) AS currency, q.sell_amount::float8 AS sell_amount, q.margin_pct::float8 AS margin_pct, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.closed_at, q.accepted_at, q.lost_reason, q.source
     FROM customer_quote q JOIN job j ON j.id = q.job_id WHERE q.status IN ('accepted', 'rejected', 'expired') AND ${stamp}::date BETWEEN $1 AND $2 AND ($3::text IS NULL OR q.status = $3) ORDER BY ${stamp} DESC LIMIT $4`,
    [from, to, o.status ?? null, o.limit ?? 200])).rows.map((r) => { if (!o.withMargin) delete r.margin_pct; return r as ArchiveRow; });
  const all = (await tx.query(`SELECT q.status, trim(q.currency) AS currency, q.sell_amount::float8 AS sell_amount, q.lost_reason, to_char(${stamp}, 'YYYY-MM') AS month FROM customer_quote q WHERE ${stamp}::date BETWEEN $1 AND $2`, [from, to])).rows;
  const count = (s: string) => all.filter((r) => r.status === s).length;
  const won = count('accepted'), lost = count('rejected'), expired = count('expired'), open = all.filter((r) => ['draft', 'sent'].includes(r.status)).length;
  const decided = won + lost + expired;
  const wonValue = new Map<string, number>();
  for (const r of all.filter((x) => x.status === 'accepted')) wonValue.set(r.currency, Math.round(((wonValue.get(r.currency) ?? 0) + r.sell_amount) * 100) / 100);
  const months = new Map<string, { won: number; lost: number; expired: number }>();
  for (const r of all.filter((x) => ['accepted', 'rejected', 'expired'].includes(x.status))) { const m = months.get(r.month) ?? { won: 0, lost: 0, expired: 0 }; if (r.status === 'accepted') m.won++; else if (r.status === 'rejected') m.lost++; else m.expired++; months.set(r.month, m); }
  const reasons = new Map<string, number>();
  for (const r of all.filter((x) => x.status === 'rejected')) reasons.set(r.lost_reason ?? 'No reason recorded', (reasons.get(r.lost_reason ?? 'No reason recorded') ?? 0) + 1);
  return { rows, stats: { won, lost, expired, open, decided, winRatePct: decided ? Math.round((won / decided) * 1000) / 10 : null, wonValue: [...wonValue].map(([currency, total]) => ({ currency, total })), byMonth: [...months].sort().map(([month, v]) => ({ month, ...v })), lostReasons: [...reasons].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n) } };
}
