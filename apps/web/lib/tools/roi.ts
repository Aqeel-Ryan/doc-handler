/**
 * ROI calculator. Every number is the person's own; nothing here is a vendor price or a benchmark. The inputs live in the page address, so a result can be shared as a link.
 * Value = time saved x what that time costs; cost = what they pay for the tool; ROI = (value - cost) / cost.
 */
export interface RoiInput {
  requestsPerMonth: number;      // inbound emails or messages worked by hand each month
  minutesSavedPerRequest: number;
  hourlyCost: number;            // what an hour of the person's time costs the company
  errorsPerMonth: number;        // costly mistakes a month (wrong weight, wrong consignee…)
  costPerError: number;
  errorsAvoidedPct: number;      // 0 to 100
  monthlyCost: number;           // what the tool costs per month
  currency: string;
}
export interface RoiResult { hoursSavedPerMonth: number; timeValue: number; errorValue: number; monthlyValue: number; monthlyCost: number; monthlyNet: number; roiPct: number | null; paybackMonths: number | null; yearlyNet: number; currency: string }

const n = (x: number, lo: number, hi: number) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : 0);
const round2 = (x: number) => Math.round(x * 100) / 100;

export function computeRoi(i: RoiInput): RoiResult {
  const hours = (n(i.requestsPerMonth, 0, 1e7) * n(i.minutesSavedPerRequest, 0, 1e4)) / 60;
  const timeValue = hours * n(i.hourlyCost, 0, 1e6);
  const errorValue = n(i.errorsPerMonth, 0, 1e6) * n(i.costPerError, 0, 1e9) * (n(i.errorsAvoidedPct, 0, 100) / 100);
  const monthlyValue = timeValue + errorValue, cost = n(i.monthlyCost, 0, 1e9);
  const net = monthlyValue - cost;
  return { hoursSavedPerMonth: round2(hours), timeValue: round2(timeValue), errorValue: round2(errorValue), monthlyValue: round2(monthlyValue), monthlyCost: round2(cost), monthlyNet: round2(net), roiPct: cost > 0 ? round2((net / cost) * 100) : null, paybackMonths: net > 0 && cost > 0 ? round2(cost / net) : null, yearlyNet: round2(net * 12), currency: i.currency.toUpperCase().slice(0, 3) };
}

const KEYS: Array<[keyof RoiInput, string]> = [['requestsPerMonth', 'r'], ['minutesSavedPerRequest', 'm'], ['hourlyCost', 'h'], ['errorsPerMonth', 'e'], ['costPerError', 'c'], ['errorsAvoidedPct', 'p'], ['monthlyCost', 'k']];
/** The inputs as a query string, short and stable. */
export function toQuery(i: RoiInput): string {
  const p = new URLSearchParams();
  for (const [k, q] of KEYS) p.set(q, String(i[k]));
  p.set('u', i.currency.toUpperCase().slice(0, 3));
  return p.toString();
}
/** The inputs from a query string; anything missing, malformed or out of range falls back to the default. */
export function fromQuery(q: string | URLSearchParams, defaults: RoiInput): RoiInput {
  const p = typeof q === 'string' ? new URLSearchParams(q) : q;
  const out = { ...defaults };
  for (const [k, key] of KEYS) { const raw = p.get(key); if (raw != null && /^-?\d+(\.\d+)?$/.test(raw)) out[k] = Number(raw) as never; }
  const u = p.get('u');
  if (u && /^[A-Za-z]{3}$/.test(u)) out.currency = u.toUpperCase();
  return out;
}
/** The example numbers shown first. They are examples to be replaced, not claims about any company. */
export const EXAMPLE: RoiInput = { requestsPerMonth: 400, minutesSavedPerRequest: 6, hourlyCost: 25, errorsPerMonth: 4, costPerError: 300, errorsAvoidedPct: 50, monthlyCost: 500, currency: 'USD' };
