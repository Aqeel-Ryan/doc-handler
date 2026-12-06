import type { Tx } from '@spot/db';
import { canEditRfq, rfqVisibleSql, workingMinutesBetween, type Viewer } from '@spot/kernel';
import { companyCalendar } from '@spot/sourcing/service';
import { OUTCOMES, type Outcome } from '../reasons.ts';

/**
 * The archive and the numbers read from it. Everything is computed from stored rows, and only over RFQs the viewer may see (the same rule as the board: rfqVisibleSql):
 * the Owner's numbers are the company's, a coordinator's are over what they may see. A period is [from, to] on the day the RFQ closed (closed_at; created_at for time to quote).
 */
export interface Range { from?: string | null; to?: string | null }
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (s: string | null | undefined): string | null => (s && DAY.test(s) ? s : null);
const closedAt = `coalesce(r.closed_at, r.updated_at)`;
/** from is the start of that day, to the end of it (UTC). */
function periodSql(col: string, range: Range, at: number): { sql: string; params: unknown[] } {
  const params: unknown[] = []; const parts: string[] = [];
  const f = day(range.from), t = day(range.to);
  if (f) { params.push(`${f}T00:00:00Z`); parts.push(`${col} >= $${at + params.length - 1}`); }
  if (t) { params.push(`${t}T23:59:59.999Z`); parts.push(`${col} <= $${at + params.length - 1}`); }
  return { sql: parts.length ? ` AND ${parts.join(' AND ')}` : '', params };
}

export interface ArchiveFilter extends Range { status?: string | null; q?: string | null; before?: string | null; limit?: number }
export interface ArchiveRow {
  id: string; reference: string; customer: string | null; lane: string | null; mode: string | null; outcome: Outcome; closedAt: Date; reasonCode: string | null; reasonNote: string | null;
  sell: { amount: number; currency: string } | null; assignee: string | null; canEdit: boolean;
}
export async function listArchive(tx: Tx, v: Viewer, f: ArchiveFilter): Promise<{ items: ArchiveRow[]; next: string | null }> {
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
  const statuses = f.status && (OUTCOMES as readonly string[]).includes(f.status) ? [f.status] : [...OUTCOMES];
  const params: unknown[] = [v.userId, statuses];
  const where = [rfqVisibleSql(v, 1), `r.status = ANY($2)`];
  const p = periodSql(closedAt, f, 3); params.push(...p.params); where.push(`TRUE${p.sql}`);
  if (f.before && !Number.isNaN(Date.parse(f.before))) { params.push(new Date(f.before)); where.push(`${closedAt} < $${params.length}`); }
  const q = (f.q ?? '').trim().slice(0, 100);
  if (q) { params.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`); where.push(`(r.reference ILIKE $${params.length} OR c.name ILIKE $${params.length} OR r.customer_name_read ILIKE $${params.length})`); }
  params.push(limit + 1);
  const rows = (await tx.query(
    `SELECT r.id, r.reference, r.status, ${closedAt} AS closed_at, r.assignee_id, r.created_by_id, r.forwarded_by_id, r.requested_by_id, r.passed_from_id,
            coalesce(c.name, r.customer_name_read) AS customer, u.display_name AS assignee,
            (SELECT l.mode FROM rfq_lane l WHERE l.rfq_id = r.id ORDER BY l.seq LIMIT 1) AS mode,
            (SELECT string_agg(coalesce(l.origin_locode, l.origin_text, '?') || ' > ' || coalesce(l.dest_locode, l.dest_text, '?'), ', ' ORDER BY l.seq) FROM rfq_lane l WHERE l.rfq_id = r.id) AS lane,
            (SELECT o.reason_code FROM rfq_outcome o WHERE o.rfq_id = r.id AND o.reopened_at IS NULL ORDER BY o.recorded_at DESC LIMIT 1) AS reason_code,
            (SELECT o.reason_note FROM rfq_outcome o WHERE o.rfq_id = r.id AND o.reopened_at IS NULL ORDER BY o.recorded_at DESC LIMIT 1) AS reason_note,
            (SELECT cq.sell_amount FROM customer_quote cq WHERE cq.rfq_id = r.id AND cq.status = 'accepted' ORDER BY cq.version DESC LIMIT 1) AS sell,
            (SELECT cq.currency FROM customer_quote cq WHERE cq.rfq_id = r.id AND cq.status = 'accepted' ORDER BY cq.version DESC LIMIT 1) AS currency
     FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id LEFT JOIN app_user u ON u.id = r.assignee_id AND u.tenant_id = r.tenant_id
     WHERE ${where.join(' AND ')} ORDER BY ${closedAt} DESC, r.id DESC LIMIT $${params.length}`, params)).rows;
  const page = rows.slice(0, limit);
  return {
    items: page.map((r) => ({
      id: r.id, reference: r.reference, customer: r.customer, lane: r.lane, mode: r.mode, outcome: r.status, closedAt: r.closed_at, reasonCode: r.reason_code, reasonNote: r.reason_note,
      sell: r.status === 'won' && r.sell != null ? { amount: Number(r.sell), currency: String(r.currency).trim() } : null, assignee: r.assignee,
      canEdit: canEditRfq(v, { assignee_id: r.assignee_id, created_by_id: r.created_by_id, forwarded_by_id: r.forwarded_by_id, requested_by_id: r.requested_by_id, passed_from_id: r.passed_from_id }),
    })),
    next: rows.length > limit ? new Date(page[page.length - 1]!.closed_at).toISOString() : null,
  };
}

export interface WinRate { won: number; lost: number; expired: number; cancelled: number; decided: number; /** won / (won + lost + expired); cancelled is left out. null when nothing was decided. */ rate: number | null; ratePct: number | null }
export async function winRate(tx: Tx, v: Viewer, range: Range = {}): Promise<WinRate> {
  const p = periodSql(closedAt, range, 2);
  const rows = (await tx.query(`SELECT r.status, count(*)::int AS n FROM rfq r WHERE ${rfqVisibleSql(v, 1)} AND r.status = ANY($${p.params.length + 2}) ${p.sql} GROUP BY r.status`, [v.userId, ...p.params, [...OUTCOMES]])).rows;
  const n = (s: string) => Number(rows.find((r) => r.status === s)?.n ?? 0);
  const won = n('won'), lost = n('lost'), expired = n('expired'), cancelled = n('cancelled');
  const decided = won + lost + expired;
  return { won, lost, expired, cancelled, decided, rate: decided ? won / decided : null, ratePct: decided ? Math.round((won / decided) * 1000) / 10 : null };
}

/** The reasons RFQs were lost, most common first (ties by code). */
export async function lostReasons(tx: Tx, v: Viewer, range: Range = {}): Promise<Array<{ code: string; count: number }>> {
  const p = periodSql(closedAt, range, 2);
  const rows = (await tx.query(
    `SELECT coalesce(coalesce((SELECT o.reason_code FROM rfq_outcome o WHERE o.rfq_id = r.id AND o.reopened_at IS NULL ORDER BY o.recorded_at DESC, o.id DESC LIMIT 1), r.lost_reason), 'other') AS code, count(*)::int AS n FROM rfq r WHERE ${rfqVisibleSql(v, 1)} AND r.status = 'lost' ${p.sql} GROUP BY 1 ORDER BY n DESC, code`, [v.userId, ...p.params])).rows;
  return rows.map((r) => ({ code: r.code, count: r.n }));
}

const median = (a: number[]): number | null => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const avg = (a: number[]): number | null => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r1 = (n: number | null): number | null => (n == null ? null : Math.round(n * 10) / 10);

export interface TimeToQuote { count: number; avgHours: number | null; medianHours: number | null; avgWorkingHours: number | null }
/** From the RFQ's creation to the first quotation SENT, over RFQs created in the period that have one. */
export async function timeToQuote(tx: Tx, v: Viewer, range: Range = {}): Promise<TimeToQuote> {
  const p = periodSql('r.created_at', range, 2);
  const rows = (await tx.query(
    `SELECT r.created_at, (SELECT min(m.sent_at) FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'quotation' AND m.status = 'sent') AS first_sent FROM rfq r WHERE ${rfqVisibleSql(v, 1)} ${p.sql}`, [v.userId, ...p.params])).rows
    .filter((r) => r.first_sent);
  const cal = await companyCalendar(tx);
  const hours = rows.map((r) => (new Date(r.first_sent).getTime() - new Date(r.created_at).getTime()) / 3_600_000);
  const working = rows.map((r) => workingMinutesBetween(new Date(r.created_at), new Date(r.first_sent), cal) / 60);
  return { count: rows.length, avgHours: r1(avg(hours)), medianHours: r1(median(hours)), avgWorkingHours: r1(avg(working)) };
}

export interface PartnerResponse { partnerId: string; name: string; asked: number; answered: number; avgHours: number | null; medianHours: number | null }
/** Per partner: requests SENT in the period, and how long the first reply took after each (a request with no reply counts as asked, not answered). */
export async function partnerResponseTimes(tx: Tx, v: Viewer, range: Range = {}): Promise<PartnerResponse[]> {
  const p = periodSql('m.sent_at', range, 2);
  const rows = (await tx.query(
    `SELECT m.partner_id, p.name, m.sent_at, (SELECT min(pr.received_at) FROM partner_reply pr WHERE pr.rfq_id = m.rfq_id AND pr.partner_id = m.partner_id AND pr.received_at >= m.sent_at) AS replied
     FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id
     WHERE m.kind = 'partner_request' AND m.status = 'sent' AND m.sent_at IS NOT NULL AND ${rfqVisibleSql(v, 1)} ${p.sql}`, [v.userId, ...p.params])).rows;
  const by = new Map<string, { name: string; asked: number; hours: number[] }>();
  for (const r of rows) {
    const e = by.get(r.partner_id) ?? { name: r.name as string, asked: 0, hours: [] as number[] };
    e.asked++;
    if (r.replied) e.hours.push((new Date(r.replied).getTime() - new Date(r.sent_at).getTime()) / 3_600_000);
    by.set(r.partner_id, e);
  }
  return [...by].map(([partnerId, e]) => ({ partnerId, name: e.name, asked: e.asked, answered: e.hours.length, avgHours: r1(avg(e.hours)), medianHours: r1(median(e.hours)) })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The stats strip of the Archive page, all in one call. */
export async function archiveStats(tx: Tx, v: Viewer, range: Range = {}) {
  return { period: { from: day(range.from), to: day(range.to) }, winRate: await winRate(tx, v, range), lostReasons: await lostReasons(tx, v, range), timeToQuote: await timeToQuote(tx, v, range), partnerResponseTimes: await partnerResponseTimes(tx, v, range) };
}
