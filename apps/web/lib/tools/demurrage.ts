/**
 * Demurrage and detention calculator: the person brings THEIR OWN rates (a carrier's tariff or contract); nothing here knows any carrier's price. Pure and client-side.
 * Days are counted from the first day after the free time starts. A tier covers a range of chargeable days at a daily rate per container.
 */
export interface Tier { fromDay: number; toDay: number | null; ratePerDay: number }
export interface DnDInput {
  /** The day the clock starts (discharge for demurrage, gate-out for detention), and the day it stops (gate-out / empty return). ISO dates, inclusive of the start day. */
  start: string; end: string;
  freeDays: number;
  /** 'calendar' counts every day; 'working' skips the weekend days given (0 Sunday … 6 Saturday), e.g. [5, 6] for Friday and Saturday. */
  countDays: 'calendar' | 'working'; weekend?: number[];
  containers: number;
  tiers: Tier[];
  currency: string;
}
export interface DnDResult {
  daysUsed: number; chargeableDays: number; perContainer: number; total: number; currency: string;
  breakdown: Array<{ fromDay: number; toDay: number; days: number; ratePerDay: number; amount: number }>;
  warnings: string[];
}
const DAY = 86_400_000;
const parse = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (!m) return null; const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)); return d.getUTCMonth() === +m[2]! - 1 ? d : null; };
const round2 = (n: number) => Math.round(n * 100) / 100;

export function countDays(start: Date, end: Date, mode: 'calendar' | 'working', weekend: number[] = [5, 6]): number {
  if (end < start) return 0;
  let n = 0;
  for (let t = start.getTime(); t <= end.getTime(); t += DAY) { if (mode === 'calendar' || !weekend.includes(new Date(t).getUTCDay())) n++; }
  return n;
}

export function computeDnD(i: DnDInput): { ok: true; result: DnDResult } | { ok: false; error: string } {
  const s = parse(i.start), e = parse(i.end);
  if (!s || !e) return { ok: false, error: 'dates' };
  if (e < s) return { ok: false, error: 'order' };
  if (!Number.isFinite(i.freeDays) || i.freeDays < 0 || !Number.isInteger(i.freeDays)) return { ok: false, error: 'free' };
  if (!Number.isInteger(i.containers) || i.containers < 1 || i.containers > 10_000) return { ok: false, error: 'containers' };
  if (!i.tiers.length) return { ok: false, error: 'tiers' };
  const sorted = [...i.tiers].sort((a, b) => a.fromDay - b.fromDay);
  for (const [k, t] of sorted.entries()) {
    if (!Number.isInteger(t.fromDay) || t.fromDay < 1 || !Number.isFinite(t.ratePerDay) || t.ratePerDay < 0 || (t.toDay != null && (!Number.isInteger(t.toDay) || t.toDay < t.fromDay))) return { ok: false, error: 'tier' };
    const prev = sorted[k - 1];
    if (prev && (prev.toDay == null || t.fromDay <= prev.toDay)) return { ok: false, error: 'overlap' };
  }
  const warnings: string[] = [];
  const used = countDays(s, e, i.countDays, i.weekend);
  const chargeable = Math.max(0, used - i.freeDays);
  if (sorted[0]!.fromDay !== 1) warnings.push('first_tier_not_1');
  const breakdown: DnDResult['breakdown'] = [];
  let perContainer = 0, covered = 0;
  for (const t of sorted) {
    if (chargeable < t.fromDay) break;
    const to = t.toDay == null ? chargeable : Math.min(t.toDay, chargeable);
    const days = to - t.fromDay + 1;
    const amount = round2(days * t.ratePerDay);
    breakdown.push({ fromDay: t.fromDay, toDay: to, days, ratePerDay: t.ratePerDay, amount });
    perContainer += amount; covered += days;
  }
  if (covered < chargeable) warnings.push('uncovered_days');
  perContainer = round2(perContainer);
  return { ok: true, result: { daysUsed: used, chargeableDays: chargeable, perContainer, total: round2(perContainer * i.containers), currency: i.currency.toUpperCase().slice(0, 3), breakdown, warnings } };
}
