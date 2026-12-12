import { describe, expect, it } from 'vitest';
import { accessState, accessText, addDays, dayOf, daysBetween, isOpenState, mayReadMail, maySignIn, mayWrite, reminderDue, type AccessPeriod } from '../src/access-period.ts';

// Decision 74: ONE pure function says what a company may do on a given day. Every consumer (worker, API guard, sign-in, reminders) reads it.
const P: AccessPeriod = { start: '2026-01-01', end: '2026-06-30', suspended: false };

describe('accessState: today, the dates and the suspended flag give the state', () => {
  it('no access period at all (a company made before round 7.1): always active', () => {
    expect(accessState(null, '2030-01-01')).toBe('active');
  });
  it('active from the start date up to, not including, the end date', () => {
    expect(accessState(P, '2026-01-01')).toBe('active');
    expect(accessState(P, '2026-03-15')).toBe('active');
    expect(accessState(P, '2026-06-29')).toBe('active');
  });
  it('before the start date: not started (nothing created, no mail read)', () => {
    expect(accessState(P, '2025-12-31')).toBe('not_started');
  });
  it('on the end date: read only, and it stays so for 30 days', () => {
    expect(accessState(P, '2026-06-30')).toBe('read_only');
    expect(accessState(P, '2026-07-01')).toBe('read_only');
    expect(accessState(P, '2026-07-29')).toBe('read_only');   // day 29 after the end: still readable
  });
  it('30 days after the end date the account is closed, and stays closed', () => {
    expect(accessState(P, '2026-07-30')).toBe('closed');
    expect(accessState(P, '2027-01-01')).toBe('closed');
  });
  it('a suspended company behaves like an ended one until it is lifted: not active, not closed while the 30 days have not passed', () => {
    const s = { ...P, suspended: true };
    expect(accessState(s, '2026-03-15')).toBe('suspended');
    expect(accessState(s, '2026-06-30')).toBe('suspended');
    expect(accessState(s, '2026-07-29')).toBe('suspended');
    expect(accessState({ ...s, suspended: false }, '2026-03-15')).toBe('active');   // lifting puts it back
  });
  it('suspension does not keep an account open past its closing day', () => {
    expect(accessState({ ...P, suspended: true }, '2026-07-30')).toBe('closed');
  });
  it('the operator ending access today: read only from today', () => {
    expect(accessState({ start: '2026-01-01', end: '2026-03-15', suspended: false }, '2026-03-15')).toBe('read_only');
  });
  it('a one-day period starting and ending on the same day is read only on that day (it has no active day)', () => {
    expect(accessState({ start: '2026-03-15', end: '2026-03-15', suspended: false }, '2026-03-15')).toBe('read_only');
  });
});

describe('what each state allows', () => {
  const all = ['active', 'not_started', 'read_only', 'suspended', 'closed'] as const;
  it('only an active company reads mail or creates anything', () => {
    for (const s of all) { expect(mayWrite(s), s).toBe(s === 'active'); expect(mayReadMail(s), s).toBe(s === 'active'); }
  });
  it('everyone but a closed company can sign in', () => {
    for (const s of all) expect(maySignIn(s), s).toBe(s !== 'closed');
  });
  it('every state but active has a plain sentence, and active has none', () => {
    expect(accessText('active')).toBeNull();
    for (const s of all.filter((x) => x !== 'active')) expect(accessText(s)?.length, s).toBeGreaterThan(30);
    expect(isOpenState('active')).toBe(true);
  });
});

describe('reminders: 14, 7 and 1 days before the end, the nearest step reached', () => {
  const end = '2026-06-30';
  it('exactly 14, 7 and 1 days before', () => {
    expect(reminderDue(end, '2026-06-16')).toBe(14);
    expect(reminderDue(end, '2026-06-23')).toBe(7);
    expect(reminderDue(end, '2026-06-29')).toBe(1);
  });
  it('between the steps it stays on the step already reached, so a missed day is made up once', () => {
    expect(reminderDue(end, '2026-06-17')).toBe(14);
    expect(reminderDue(end, '2026-06-22')).toBe(14);
    expect(reminderDue(end, '2026-06-24')).toBe(7);
    expect(reminderDue(end, '2026-06-28')).toBe(7);
  });
  it('more than 14 days before, and on or after the end date: none', () => {
    expect(reminderDue(end, '2026-06-15')).toBeNull();
    expect(reminderDue(end, '2026-06-30')).toBeNull();
    expect(reminderDue(end, '2026-07-02')).toBeNull();
  });
  it('a company added 5 days before its end gets the 7-day reminder once, not three at once', () => {
    expect(reminderDue(end, '2026-06-25')).toBe(7);
  });
});

describe('days', () => {
  it('are calendar dates on the UTC clock', () => {
    expect(dayOf(new Date('2026-12-13T23:59:59Z'))).toBe('2026-12-13');
    expect(dayOf(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-06-30', 30)).toBe('2026-07-30');
    expect(daysBetween('2026-02-27', '2026-03-01')).toBe(2);
  });
  it('refuse something that is not a date', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow();
    expect(() => addDays('tomorrow', 1)).toThrow();
  });
});
