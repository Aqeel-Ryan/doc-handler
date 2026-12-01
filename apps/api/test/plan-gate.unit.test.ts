import { describe, expect, it } from 'vitest';
import { gateChange, pastDueGraceDays } from '../src/common/plan-gate.ts';

const NOW = new Date('2026-12-10T00:00:00Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe('what billing state allows a company to change', () => {
  it('no plan row, a trial and an active plan are allowed', () => {
    for (const plan of [null, 'trial', 'active']) expect(gateChange({ company: 'active', plan, planChangedAt: null }, NOW, 7)).toEqual({ ok: true });
  });
  it('a cancelled plan refuses changes with 402 and a stable reason', () => {
    expect(gateChange({ company: 'active', plan: 'cancelled', planChangedAt: day(1) }, NOW, 7)).toMatchObject({ ok: false, status: 402, reason: 'plan_cancelled' });
  });
  it('past due works through the grace days, then refuses', () => {
    expect(gateChange({ company: 'active', plan: 'past_due', planChangedAt: day(6) }, NOW, 7)).toEqual({ ok: true });
    expect(gateChange({ company: 'active', plan: 'past_due', planChangedAt: day(7) }, NOW, 7)).toMatchObject({ ok: false, status: 402, reason: 'plan_past_due' });
    expect(gateChange({ company: 'active', plan: 'past_due', planChangedAt: day(30) }, NOW, 0)).toMatchObject({ ok: false, reason: 'plan_past_due' });
  });
  it('a suspended or closed company is refused with 403, whatever its plan', () => {
    expect(gateChange({ company: 'suspended', plan: 'active', planChangedAt: null }, NOW)).toMatchObject({ ok: false, status: 403, reason: 'company_suspended' });
    expect(gateChange({ company: 'closed', plan: 'active', planChangedAt: null }, NOW)).toMatchObject({ ok: false, status: 403, reason: 'company_closed' });
    expect(gateChange({ company: 'purged', plan: null, planChangedAt: null }, NOW)).toMatchObject({ reason: 'company_closed' });
  });
  it('the grace setting reads PAST_DUE_GRACE_DAYS and falls back to 7 for nonsense', () => {
    expect(pastDueGraceDays({ PAST_DUE_GRACE_DAYS: '3' } as never)).toBe(3);
    expect(pastDueGraceDays({ PAST_DUE_GRACE_DAYS: 'x' } as never)).toBe(7);
    expect(pastDueGraceDays({} as never)).toBe(7);
  });
});
