/**
 * What a company's billing state allows, decided on every CHANGING request (a read is never blocked here: a company can always see and export its own data).
 *   company suspended or closed   changes refused (403, reason company_suspended / company_closed). Sign-in is refused for the same reason; this is the net for a session that outlived it.
 *   plan cancelled                changes refused (402, reason plan_cancelled).
 *   plan past_due                 works for PAST_DUE_GRACE_DAYS (default 7) from the day it was marked, then changes are refused (402, reason plan_past_due). Before that the company is told, not stopped.
 *   no plan row, trial, active    allowed (a company with no plan row is unmetered, as before billing existed; a trial's own end is handled by the trial and module rules).
 * `reason` is the stable identifier a client reads; `message` is English for a person.
 */
export interface CompanyState { company: string | null; plan: string | null; planChangedAt: Date | string | null }
export type Gate = { ok: true } | { ok: false; status: 402 | 403; reason: 'company_suspended' | 'company_closed' | 'plan_cancelled' | 'plan_past_due'; message: string };

const DAY = 86_400_000;
export const pastDueGraceDays = (env: NodeJS.ProcessEnv = process.env): number => { const n = Number(env.PAST_DUE_GRACE_DAYS ?? 7); return Number.isFinite(n) && n >= 0 ? n : 7; };

export function gateChange(s: CompanyState, now: Date, graceDays = pastDueGraceDays()): Gate {
  if (s.company === 'suspended') return { ok: false, status: 403, reason: 'company_suspended', message: 'This company account is suspended. Contact the MARSA team.' };
  if (s.company === 'closed' || s.company === 'purged') return { ok: false, status: 403, reason: 'company_closed', message: 'This company account has been closed. Contact the MARSA team if that is a mistake.' };
  if (s.plan === 'cancelled') return { ok: false, status: 402, reason: 'plan_cancelled', message: 'Your plan is cancelled, so changes are switched off. You can still read and export your data. Contact the MARSA team to start a plan again.' };
  if (s.plan === 'past_due') {
    const since = s.planChangedAt ? new Date(s.planChangedAt).getTime() : now.getTime();
    if (now.getTime() >= since + graceDays * DAY) return { ok: false, status: 402, reason: 'plan_past_due', message: 'Your payment is overdue, so changes are switched off. You can still read and export your data. Contact the MARSA team to settle the invoice.' };
  }
  return { ok: true };
}
