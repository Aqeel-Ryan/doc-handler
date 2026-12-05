import type { Tx } from '@spot/db';
import { workingMinutesBetweenByDay, type WorkingCalendar } from '@spot/kernel';

/**
 * The Owner's performance reports (docs/DECISIONS.md role definitions; docs/plans/ROLES.md section 6): per person, over a date range, AGGREGATES ONLY.
 * The answer holds counts, medians, averages and percentages by person, by lost reason and by partner. It holds no RFQ id or reference, no customer, no price of any one RFQ, no link and no text.
 * It reads the stored rows of the company the caller is signed in to (row-level security keeps every other company out), and it does not go through the RFQ visibility rule: the Owner sees no RFQ.
 * The product reports numbers and never advises on prices (docs/DECISIONS.md 19): nothing here says what a markup should be.
 *
 * What is counted, in one line each (the page shows the same words):
 *  - the range is the day the RFQ was TAKEN IN (rfq.created_at), in the company's time zone, first day to last day both included; every figure is about the RFQs taken in during the range and assigned to the person today;
 *  - taken in: those RFQs; handled: those that have had a quotation sent or have been closed (won, lost, expired or cancelled);
 *  - time to quote: from taken in to the first quotation sent, in WORKING hours (the company's working days, hours and holidays), the median and how many RFQs it covers;
 *  - win rate: won / (won + lost) of the RFQs that have been decided so far; expired and cancelled are not decisions;
 *  - lost reasons: how many lost RFQs gave each reason;
 *  - markup: the average markup on cost of the quotations that were sent (every sent version counts once), how many that is, and how many were below the company's minimum when made;
 *  - partner response: of the freight partners the person asked (the first request to a partner on an RFQ), how many answered at all, and the median WORKING hours from the request to the first answer.
 */
export const REPORT_MAX_DAYS = 366;

export interface RangeInput { from: string; to: string }
export interface ReportRange { from: string; to: string; timezone: string }
export interface PartnerFigure { asked: number; replied: number; replyRatePct: number | null; medianHours: number | null }
export interface PersonReport {
  id: string | null; name: string; active: boolean;
  taken: number; handled: number;
  timeToQuote: { count: number; medianHours: number | null };
  win: { won: number; lost: number; decided: number; ratePct: number | null };
  lostReasons: Array<{ code: string; count: number }>;
  markup: { count: number; averagePct: number | null; belowMinimum: number };
  partnerResponse: PartnerFigure;
}
export interface PartnerReport extends PartnerFigure { name: string }
export interface Reports { range: ReportRange; hours: 'working'; people: PersonReport[]; total: PersonReport; partners: PartnerReport[] }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (s: string): boolean => DAY.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export class ReportError extends Error { constructor(readonly code: 'invalid_range', message: string) { super(message); } }

/** The default range: the 30 days up to and including today (in the company's time zone). */
export async function defaultRange(tx: Tx, now: Date): Promise<RangeInput> {
  const r = (await tx.query(`SELECT to_char(($1::timestamptz AT TIME ZONE timezone)::date, 'YYYY-MM-DD') AS today, to_char((($1::timestamptz AT TIME ZONE timezone)::date - 29), 'YYYY-MM-DD') AS from FROM company_setting`, [now])).rows[0];
  return { from: r.from, to: r.today };
}

const median = (a: number[]): number | null => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const r1 = (n: number | null): number | null => (n == null ? null : Math.round(n * 10) / 10);
const pct = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const avg = (a: number[]): number | null => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const hoursBetween = (from: Date, to: Date, cal: WorkingCalendar): number => workingMinutesBetweenByDay(from, to, cal) / 60;

export async function ownerReports(tx: Tx, input: RangeInput): Promise<Reports> {
  if (!realDay(input.from) || !realDay(input.to)) throw new ReportError('invalid_range', 'Give the first and last day as dates (YYYY-MM-DD).');
  const days = Math.round((Date.parse(input.to) - Date.parse(input.from)) / 86_400_000) + 1;
  if (days < 1) throw new ReportError('invalid_range', 'The last day cannot be before the first day.');
  if (days > REPORT_MAX_DAYS) throw new ReportError('invalid_range', 'Choose a range of 366 days at most.');

  const s = (await tx.query(`SELECT working_days, working_start, working_end, timezone FROM company_setting`)).rows[0];
  const holidays = new Set((await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS d FROM company_holiday`)).rows.map((r) => r.d as string));
  const cal: WorkingCalendar = { workingDays: s.working_days, start: String(s.working_start).slice(0, 5), end: String(s.working_end).slice(0, 5), timeZone: s.timezone, holidays };
  // the first instant of the first day and the first instant after the last day, in the company's time zone
  const bounds = (await tx.query(`SELECT ($1::date)::timestamp AT TIME ZONE $3::text AS lo, (($2::date + 1))::timestamp AT TIME ZONE $3::text AS hi`, [input.from, input.to, s.timezone])).rows[0];
  const lo = bounds.lo as Date, hi = bounds.hi as Date;

  const rfqs = (await tx.query(
    `SELECT r.id, r.assignee_id, r.created_at, r.status, r.lost_reason,
            (SELECT min(m.sent_at) FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'quotation' AND m.status = 'sent') AS first_sent
       FROM rfq r WHERE r.assignee_id IS NOT NULL AND r.created_at >= $1 AND r.created_at < $2`, [lo, hi])).rows;
  const quotes = (await tx.query(
    `SELECT r.assignee_id, q.margin_pct, q.below_minimum FROM customer_quote q JOIN rfq r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id
      WHERE q.sent_at IS NOT NULL AND r.assignee_id IS NOT NULL AND r.created_at >= $1 AND r.created_at < $2`, [lo, hi])).rows;
  const asked = (await tx.query(
    `WITH first_ask AS (
       SELECT m.rfq_id, m.partner_id, min(m.sent_at) AS asked_at FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id
        WHERE m.kind = 'partner_request' AND m.status = 'sent' AND m.sent_at IS NOT NULL AND m.partner_id IS NOT NULL AND r.assignee_id IS NOT NULL AND r.created_at >= $1 AND r.created_at < $2
        GROUP BY m.rfq_id, m.partner_id)
     SELECT r.assignee_id, p.name AS partner, f.asked_at,
            (SELECT min(pr.received_at) FROM partner_reply pr WHERE pr.rfq_id = f.rfq_id AND pr.partner_id = f.partner_id AND pr.received_at >= f.asked_at) AS replied_at
       FROM first_ask f JOIN rfq r ON r.id = f.rfq_id JOIN freight_partner p ON p.id = f.partner_id AND p.tenant_id = r.tenant_id`, [lo, hi])).rows;
  // the people: everyone who works RFQs and is active, and anyone else an RFQ in the range is assigned to
  const users = (await tx.query(`SELECT id, display_name, status, role, also_coordinator FROM app_user`)).rows;
  const worker = (u: { role: string; also_coordinator: boolean }) => u.role === 'coordinator' || (u.role === 'owner' && u.also_coordinator);
  const withRfqs = new Set(rfqs.map((r) => r.assignee_id as string));
  const listed = users.filter((u) => (worker(u) && u.status === 'active') || withRfqs.has(u.id));

  const build = (id: string | null, name: string, active: boolean, mine: (assignee: string) => boolean): PersonReport => {
    const rs = rfqs.filter((r) => mine(r.assignee_id));
    const closed = (r: { status: string }) => ['won', 'lost', 'expired', 'cancelled'].includes(r.status);
    const times = rs.filter((r) => r.first_sent).map((r) => hoursBetween(new Date(r.created_at), new Date(r.first_sent), cal));
    const won = rs.filter((r) => r.status === 'won').length, lost = rs.filter((r) => r.status === 'lost');
    const reasons = new Map<string, number>();
    for (const r of lost) reasons.set(r.lost_reason ?? 'other', (reasons.get(r.lost_reason ?? 'other') ?? 0) + 1);
    const qs = quotes.filter((q) => mine(q.assignee_id));
    return {
      id, name, active, taken: rs.length, handled: rs.filter((r) => r.first_sent || closed(r)).length,
      timeToQuote: { count: times.length, medianHours: r1(median(times)) },
      win: { won, lost: lost.length, decided: won + lost.length, ratePct: pct(won, won + lost.length) },
      lostReasons: [...reasons].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
      markup: { count: qs.length, averagePct: r1(avg(qs.map((q) => Number(q.margin_pct)))), belowMinimum: qs.filter((q) => q.below_minimum).length },
      partnerResponse: partnerFigure(asked.filter((a) => mine(a.assignee_id))),
    };
  };
  const partnerFigure = (rows: Array<{ asked_at: Date; replied_at: Date | null }>): PartnerFigure => {
    const hours = rows.filter((a) => a.replied_at).map((a) => hoursBetween(new Date(a.asked_at), new Date(a.replied_at!), cal));
    return { asked: rows.length, replied: hours.length, replyRatePct: pct(hours.length, rows.length), medianHours: r1(median(hours)) };
  };

  const people = listed.map((u) => build(u.id, u.display_name, u.status === 'active', (a) => a === u.id)).sort((x, y) => y.taken - x.taken || x.name.localeCompare(y.name));
  const byPartner = new Map<string, Array<{ asked_at: Date; replied_at: Date | null }>>();
  for (const a of asked) byPartner.set(a.partner, [...(byPartner.get(a.partner) ?? []), a]);
  const partners = [...byPartner].map(([name, rows]) => ({ name, ...partnerFigure(rows) })).sort((x, y) => y.asked - x.asked || x.name.localeCompare(y.name));
  return { range: { from: input.from, to: input.to, timezone: s.timezone }, hours: 'working', people, total: build(null, '', true, () => true), partners };
}
