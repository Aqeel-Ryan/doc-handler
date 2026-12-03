import { describe, expect, it } from 'vitest';
import { decideAssignment, type AssignmentFacts, type AssignmentRule } from '../src/service/assignment.ts';

const sara = 'u-sara', omar = 'u-omar', nadia = 'u-nadia';
const base: AssignmentFacts = {
  allot: { status: 'none' }, ownMailboxUserId: null, accountOwnerId: null, rules: [], mode: 'FCL', originCountry: 'CN', destCountry: 'QA',
  flags: { dangerousGoods: false, reefer: false, outOfGauge: false }, activeUserIds: new Set([sara, omar, nadia]),
};
const rule = (o: Partial<AssignmentRule> & { assigneeId: string; position: number }): AssignmentRule => ({ enabled: true, mode: null, originCountry: null, destCountry: null, cargoType: null, ...o });

describe('assignment: first match wins', () => {
  it('1. allotted in the mail beats everything below it', () => {
    const r = decideAssignment({ ...base, allot: { status: 'matched', userId: sara, by: 'handle' }, ownMailboxUserId: omar, accountOwnerId: nadia, rules: [rule({ position: 1, assigneeId: nadia })] });
    expect(r).toEqual({ assigneeId: sara, how: 'allotted', note: null });
  });
  it('2. arrived in a coordinator\'s own mailbox', () => {
    expect(decideAssignment({ ...base, ownMailboxUserId: omar, accountOwnerId: nadia })).toMatchObject({ assigneeId: omar, how: 'own_mailbox' });
  });
  it('3. the existing customer\'s account owner', () => {
    expect(decideAssignment({ ...base, accountOwnerId: nadia, rules: [rule({ position: 1, assigneeId: sara })] })).toMatchObject({ assigneeId: nadia, how: 'account_owner' });
  });
  it('4. lane rules: mode, origin, destination and cargo type; position order; a disabled rule is skipped', () => {
    const rules = [
      rule({ position: 3, assigneeId: nadia }),                                        // anything
      rule({ position: 1, assigneeId: sara, mode: 'AIR' }),
      rule({ position: 2, assigneeId: omar, mode: 'FCL', originCountry: 'CN', destCountry: 'QA' }),
    ];
    expect(decideAssignment({ ...base, rules })).toMatchObject({ assigneeId: omar, how: 'lane_rule' });
    expect(decideAssignment({ ...base, mode: 'AIR', rules })).toMatchObject({ assigneeId: sara });
    expect(decideAssignment({ ...base, mode: 'LTL', rules })).toMatchObject({ assigneeId: nadia });
    expect(decideAssignment({ ...base, rules: [rule({ position: 1, assigneeId: sara, enabled: false })] })).toMatchObject({ assigneeId: null });
    const dg = [rule({ position: 1, assigneeId: sara, cargoType: 'dangerous_goods' })];
    expect(decideAssignment({ ...base, rules: dg })).toMatchObject({ assigneeId: null });
    expect(decideAssignment({ ...base, rules: dg, flags: { dangerousGoods: true, reefer: false, outOfGauge: false } })).toMatchObject({ assigneeId: sara });
  });
  it('5. otherwise unassigned; a name that matches nobody or two people leaves it unassigned with the reason shown', () => {
    expect(decideAssignment(base)).toEqual({ assigneeId: null, how: null, note: null });
    const u = decideAssignment({ ...base, allot: { status: 'unknown', written: 'sarah' } });
    expect(u.assigneeId).toBeNull(); expect(u.note).toContain('"sarah" matches nobody');
    const a = decideAssignment({ ...base, allot: { status: 'ambiguous', written: 'ali', candidates: [sara, omar] } });
    expect(a.assigneeId).toBeNull(); expect(a.note).toContain('more than one person');
  });
  it('an unknown allot name still lets the next rule decide, and keeps the note only when nothing else assigned it', () => {
    expect(decideAssignment({ ...base, allot: { status: 'unknown', written: 'x' }, ownMailboxUserId: omar })).toEqual({ assigneeId: omar, how: 'own_mailbox', note: null });
  });
  it('a person who is not active is never assigned', () => {
    expect(decideAssignment({ ...base, allot: { status: 'matched', userId: 'u-gone', by: 'email' } }).assigneeId).toBeNull();
    expect(decideAssignment({ ...base, ownMailboxUserId: 'u-gone', accountOwnerId: nadia })).toMatchObject({ assigneeId: nadia });
  });
});
