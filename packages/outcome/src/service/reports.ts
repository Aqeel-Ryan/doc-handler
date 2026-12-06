import type { Tx } from '@spot/db';
import { workingMinutesBetweenByDay, type WorkingCalendar } from '@spot/kernel';

/**
 * The Owner's performance reports (docs/DECISIONS.md role definitions and "Accepted details"; docs/plans/ROLES.md section 6): per person, over a date range, AGGREGATES ONLY.
 * The answer holds counts, medians, averages and percentages by person, by lost reason and by partner. It holds no RFQ id or reference, no customer, no price of any one RFQ, no link and no text.
 * It reads the stored rows of the company the caller is signed in to (row-level security keeps every other company out), and it does not go through the RFQ visibility rule: the Owner sees no RFQ.
 * The product reports numbers and never advises on prices (docs/DECISIONS.md 19): nothing here says what a markup should be.
 *
 * What is counted, in one line each (the page shows the same words):
 *  - the range is the day the RFQ was TAKEN IN (rfq.created_at), in the company's time zone, first day to last day both included;
 *  - EACH ACT IS CREDITED TO THE PERSON WHO DID IT: time to quote and markup to whoever SENT the quotation (rfq_message.approved_by, else the person who wrote it, else whoever held the RFQ then);
 *    won, lost and expired to whoever HELD the RFQ when it closed; a partner request to whoever sent it. An act nobody can be named for (an RFQ nobody held) is credited to nobody and is not in the company row either;
 *  - RFQs handled: a person is counted once for each RFQ they ever held;
 *  - time to quote: from taken in to the first quotation sent, as a median in WORKING hours (the company's working days, hours and holidays) and in CALENDAR hours, and how many RFQs it covers;
 *  - win rate: won / (won + lost) of the RFQs that have been decided so far; expired and cancelled are not decisions;
 *  - lost reasons: how many lost RFQs gave each reason;
 *  - markup: the average markup on cost of the quotations that were sent (every sent version counts once), how many that is, and how many were below the company's minimum when made;
 *  - partner response: of the freight partners asked (the first request to a partner on an RFQ), how many answered at all, and the median WORKING and CALENDAR hours from the request to the first answer;
 *  - sanctions matches OPENED, CLEARED (decided "not the same") and CONFIRMED in the range (by the day each happened): company-wide counts, and per reviewer the ones they cleared or confirmed. Counts only: no RFQ, party or list.
 *
 * WHO HELD AN RFQ, WHEN. The history is read from the RFQ's own timeline (timeline_event): 'rfq.assigned' (to), 'rfq.claimed' (by), 'rfq.passed_on' (to) start a holding; 'rfq.released' and 'rfq.unassigned' end it.
 * An RFQ with no such entry (it was written straight to the table, or is older than the timeline) falls back to its CURRENT assignee for every question above, held since it was taken in.
 */
export const REPORT_MAX_DAYS = 366;

export interface RangeInput { from: string; to: string }
export interface ReportRange { from: string; to: string; timezone: string }
/** Medians in both kinds of hour: working (the company's calendar) and calendar (the clock). */
export interface PartnerFigure { asked: number; replied: number; replyRatePct: number | null; medianHours: number | null; medianCalendarHours: number | null }
export interface SanctionsCounts { cleared: number; confirmed: number }
export interface PersonReport {
  id: string | null; name: string; active: boolean;
  /** RFQs handled: each RFQ the person ever held counts once. On the company row: the RFQs taken in that someone held. */
  handled: number;
  timeToQuote: { count: number; medianHours: number | null; medianCalendarHours: number | null };
  win: { won: number; lost: number; decided: number; expired: number; ratePct: number | null };
  lostReasons: Array<{ code: string; count: number }>;
  markup: { count: number; averagePct: number | null; belowMinimum: number };
  partnerResponse: PartnerFigure;
  /** Sanctions matches this person decided in the range. */
  sanctions: SanctionsCounts;
}
export interface PartnerReport extends PartnerFigure { name: string }
export interface Reports {
  range: ReportRange; hours: 'working_and_calendar'; people: PersonReport[]; total: PersonReport; partners: PartnerReport[];
  /** Company-wide, by the day each happened. */
  sanctions: SanctionsCounts & { opened: number };
}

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
const workingHours = (from: Date, to: Date, cal: WorkingCalendar): number => workingMinutesBetweenByDay(from, to, cal) / 60;
const calendarHours = (from: Date, to: Date): number => Math.max(0, to.getTime() - from.getTime()) / 3_600_000;

/** The person who sent a message: the one who approved the send, else the one who wrote it (`user:<uuid>`). SQL fragment over alias `m`. */
const SENDER_SQL = `coalesce(m.approved_by, CASE WHEN m.created_by ~ '^user:[0-9a-f-]{36}$' THEN substr(m.created_by, 6)::uuid END)`;

interface Holding { at: number; user: string | null }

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

  const rfqs = (await tx.query(`SELECT r.id, r.assignee_id, r.created_at, r.status, coalesce((SELECT o.reason_code FROM rfq_outcome o WHERE o.rfq_id = r.id AND o.reopened_at IS NULL ORDER BY o.recorded_at DESC, o.id DESC LIMIT 1), r.lost_reason) AS lost_reason, r.closed_at FROM rfq r WHERE r.created_at >= $1 AND r.created_at < $2`, [lo, hi])).rows;
  const ids = rfqs.map((r) => r.id as string);

  // who held each RFQ, and when (see the header)
  const events = (await tx.query(
    `SELECT rfq_id, kind, at, data FROM timeline_event WHERE rfq_id = ANY($1::uuid[]) AND kind IN ('rfq.assigned', 'rfq.claimed', 'rfq.passed_on', 'rfq.released', 'rfq.unassigned') ORDER BY at, id`, [ids])).rows;
  const history = new Map<string, Holding[]>();
  for (const e of events) {
    const user = e.kind === 'rfq.claimed' ? e.data?.by : e.kind === 'rfq.released' || e.kind === 'rfq.unassigned' ? null : e.data?.to;
    const list = history.get(e.rfq_id) ?? [];
    list.push({ at: new Date(e.at).getTime(), user: typeof user === 'string' ? user : null });
    history.set(e.rfq_id, list);
  }
  const everHeld = new Map<string, Set<string>>();
  const holderAt = (rfq: { id: string; assignee_id: string | null }, when: Date): string | null => {
    const list = history.get(rfq.id);
    if (!list || !list.some((h) => h.user)) return rfq.assignee_id;                       // no recorded holder: the current assignee
    let who: string | null = null;
    for (const h of list) if (h.at <= when.getTime()) who = h.user;
    return who;
  };
  for (const r of rfqs) {
    const held = new Set<string>();
    for (const h of history.get(r.id) ?? []) if (h.user) held.add(h.user);
    if (r.assignee_id) held.add(r.assignee_id);
    everHeld.set(r.id, held);
  }
  const byId = new Map(rfqs.map((r) => [r.id as string, r]));

  // quotations sent: the first one per RFQ (time to quote), and every sent version (markup), each with its sender
  const firstSent = (await tx.query(
    `SELECT DISTINCT ON (m.rfq_id) m.rfq_id, m.sent_at, ${SENDER_SQL} AS sender FROM rfq_message m
      WHERE m.rfq_id = ANY($1::uuid[]) AND m.kind = 'quotation' AND m.status = 'sent' AND m.sent_at IS NOT NULL ORDER BY m.rfq_id, m.sent_at, m.id`, [ids])).rows;
  const quotes = (await tx.query(
    `SELECT q.rfq_id, q.margin_pct, q.below_minimum, q.sent_at, ${SENDER_SQL} AS sender FROM customer_quote q LEFT JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id
      WHERE q.sent_at IS NOT NULL AND q.rfq_id = ANY($1::uuid[])`, [ids])).rows;
  const asked = (await tx.query(
    `WITH first_ask AS (
       SELECT DISTINCT ON (m.rfq_id, m.partner_id) m.rfq_id, m.partner_id, m.sent_at AS asked_at, ${SENDER_SQL} AS sender FROM rfq_message m
        WHERE m.rfq_id = ANY($1::uuid[]) AND m.kind = 'partner_request' AND m.status = 'sent' AND m.sent_at IS NOT NULL AND m.partner_id IS NOT NULL ORDER BY m.rfq_id, m.partner_id, m.sent_at, m.id)
     SELECT f.rfq_id, f.sender, p.name AS partner, f.asked_at,
            (SELECT min(pr.received_at) FROM partner_reply pr WHERE pr.rfq_id = f.rfq_id AND pr.partner_id = f.partner_id AND pr.received_at >= f.asked_at) AS replied_at
       FROM first_ask f JOIN rfq r ON r.id = f.rfq_id JOIN freight_partner p ON p.id = f.partner_id AND p.tenant_id = r.tenant_id`, [ids])).rows;
  const sanctions = (await tx.query(
    `SELECT h.decided_by, h.status, count(*)::int AS n FROM sanction_hit h WHERE h.decided_at >= $1 AND h.decided_at < $2 AND h.status IN ('not_same', 'confirmed') GROUP BY h.decided_by, h.status`, [lo, hi])).rows;
  const opened = Number((await tx.query(`SELECT count(*)::int AS n FROM sanction_hit WHERE created_at >= $1 AND created_at < $2`, [lo, hi])).rows[0].n);

  // every act, with the person it is credited to (null: nobody can be named; it still counts for the company)
  const closedAt = (r: { closed_at: Date | null }) => (r.closed_at ? new Date(r.closed_at) : new Date());
  const acts = {
    quoted: firstSent.map((f) => { const r = byId.get(f.rfq_id)!; return { who: (f.sender as string | null) ?? holderAt(r, new Date(f.sent_at)), working: workingHours(new Date(r.created_at), new Date(f.sent_at), cal), calendar: calendarHours(new Date(r.created_at), new Date(f.sent_at)) }; }),
    sent: quotes.map((q) => ({ who: (q.sender as string | null) ?? holderAt(byId.get(q.rfq_id)!, new Date(q.sent_at)), margin: Number(q.margin_pct), below: !!q.below_minimum })),
    closed: rfqs.filter((r) => ['won', 'lost', 'expired'].includes(r.status)).map((r) => ({ who: holderAt(r, closedAt(r)), status: r.status as string, reason: (r.lost_reason as string | null) ?? 'other' })),
    asked: asked.map((a) => { const r = byId.get(a.rfq_id)!; return { who: (a.sender as string | null) ?? holderAt(r, new Date(a.asked_at)), partner: a.partner as string, working: a.replied_at ? workingHours(new Date(a.asked_at), new Date(a.replied_at), cal) : null, calendar: a.replied_at ? calendarHours(new Date(a.asked_at), new Date(a.replied_at)) : null }; }),
  };

  // the people: everyone who works RFQs and is active, and anyone else who held, sent or decided something in the range
  const users = (await tx.query(`SELECT id, display_name, status, role, also_coordinator FROM app_user`)).rows;
  const worker = (u: { role: string; also_coordinator: boolean }) => u.role === 'coordinator' || (u.role === 'owner' && u.also_coordinator);
  const involved = new Set<string>();
  for (const set of everHeld.values()) for (const u of set) involved.add(u);
  for (const a of [...acts.quoted, ...acts.sent, ...acts.closed, ...acts.asked]) if (a.who) involved.add(a.who);
  for (const x of sanctions) if (x.decided_by) involved.add(x.decided_by as string);
  const listed = users.filter((u) => (worker(u) && u.status === 'active') || involved.has(u.id));

  const partnerFigure = (rows: typeof acts.asked): PartnerFigure => {
    const w = rows.filter((a) => a.working != null).map((a) => a.working!), c = rows.filter((a) => a.calendar != null).map((a) => a.calendar!);
    return { asked: rows.length, replied: w.length, replyRatePct: pct(w.length, rows.length), medianHours: r1(median(w)), medianCalendarHours: r1(median(c)) };
  };
  const build = (id: string | null, name: string, active: boolean, mine: (who: string | null) => boolean, heldCount: number): PersonReport => {
    const quoted = acts.quoted.filter((a) => mine(a.who)), sent = acts.sent.filter((a) => mine(a.who)), closed = acts.closed.filter((a) => mine(a.who));
    const won = closed.filter((c) => c.status === 'won').length, lost = closed.filter((c) => c.status === 'lost'), expired = closed.filter((c) => c.status === 'expired').length;
    const reasons = new Map<string, number>();
    for (const c of lost) reasons.set(c.reason, (reasons.get(c.reason) ?? 0) + 1);
    const decided = sanctions.filter((x) => id === null || x.decided_by === id);
    return {
      id, name, active, handled: heldCount,
      timeToQuote: { count: quoted.length, medianHours: r1(median(quoted.map((a) => a.working))), medianCalendarHours: r1(median(quoted.map((a) => a.calendar))) },
      win: { won, lost: lost.length, decided: won + lost.length, expired, ratePct: pct(won, won + lost.length) },
      lostReasons: [...reasons].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
      markup: { count: sent.length, averagePct: r1(avg(sent.map((q) => q.margin))), belowMinimum: sent.filter((q) => q.below).length },
      partnerResponse: partnerFigure(acts.asked.filter((a) => mine(a.who))),
      sanctions: { cleared: decided.filter((x) => x.status === 'not_same').reduce((n, x) => n + x.n, 0), confirmed: decided.filter((x) => x.status === 'confirmed').reduce((n, x) => n + x.n, 0) },
    };
  };

  const heldBy = (u: string) => rfqs.filter((r) => everHeld.get(r.id)!.has(u)).length;
  const people = listed.map((u) => build(u.id, u.display_name, u.status === 'active', (w) => w === u.id, heldBy(u.id))).sort((x, y) => y.handled - x.handled || x.name.localeCompare(y.name));
  const byPartner = new Map<string, typeof acts.asked>();
  for (const a of acts.asked) byPartner.set(a.partner, [...(byPartner.get(a.partner) ?? []), a]);
  const partners = [...byPartner].map(([name, rows]) => ({ name, ...partnerFigure(rows) })).sort((x, y) => y.asked - x.asked || x.name.localeCompare(y.name));
  const total = build(null, '', true, (who) => who !== null, rfqs.filter((r) => everHeld.get(r.id)!.size > 0).length);
  return {
    range: { from: input.from, to: input.to, timezone: s.timezone }, hours: 'working_and_calendar', people, total, partners,
    sanctions: { opened, cleared: total.sanctions.cleared, confirmed: total.sanctions.confirmed },
  };
}
