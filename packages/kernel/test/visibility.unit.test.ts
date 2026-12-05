import { describe, expect, it } from 'vitest';
import { canEditRfq, canPassOn, rfqVisibleSql, viewerWorks } from '../src/visibility.ts';

const sara = { userId: 'u-sara', role: 'coordinator' as const };
const mina = { userId: 'u-mina', role: 'manager' as const };
const mine = { assignee_id: 'u-sara', created_by_id: null, forwarded_by_id: null, requested_by_id: null, passed_from_id: null };
describe('who may see an RFQ', () => {
  it('there is no "all": the Owner and the Admin see none, the Owner too when the flag is missing', () => {
    expect(rfqVisibleSql({ userId: 'o', role: 'owner' }, 1)).toBe('(FALSE AND $1::uuid IS NOT NULL)');
    expect(rfqVisibleSql({ userId: 'a', role: 'admin' }, 1)).toBe('(FALSE AND $1::uuid IS NOT NULL)');
    expect(rfqVisibleSql({ userId: 'o', role: 'owner', alsoCoordinator: false }, 1)).toBe('(FALSE AND $1::uuid IS NOT NULL)');
    expect(rfqVisibleSql({ ...sara, visibility: 'all' } as never, 1)).not.toContain('FALSE');
    expect(rfqVisibleSql({ ...sara, visibility: 'all' } as never, 1)).toContain('assignee_id IS NULL');
  });
  it('a coordinator sees own and unassigned only; an Owner marked also a coordinator the same', () => {
    for (const v of [sara, { userId: 'o', role: 'owner' as const, alsoCoordinator: true }]) {
      const sql = rfqVisibleSql(v, 2, 'x');
      for (const col of ['assignee_id', 'created_by_id', 'forwarded_by_id', 'requested_by_id', 'passed_from_id']) expect(sql).toContain(`x.${col} = $2::uuid`);
      expect(sql).toContain('x.assignee_id IS NULL');
    }
  });
  it('a manager sees the RFQs of the coordinators they manage, and not unassigned ones, only while Managers is on', () => {
    const sql = rfqVisibleSql(mina, 1);
    expect(sql).toContain('mu.manager_id = $1::uuid');
    expect(sql).toContain('managers_enabled');
    expect(sql).not.toContain('IS NULL');
  });
  it('who works RFQs', () => {
    expect(viewerWorks(sara)).toBe(true);
    expect(viewerWorks({ role: 'owner', alsoCoordinator: true })).toBe(true);
    for (const role of ['owner', 'manager', 'admin'] as const) expect(viewerWorks({ role })).toBe(false);
  });
  it('the coordinator who passed it on may read but not edit; a manager, the Owner and the Admin never edit', () => {
    const r = { assignee_id: 'u-other', created_by_id: null, forwarded_by_id: null, requested_by_id: null, passed_from_id: 'u-sara' };
    expect(canEditRfq(sara, r)).toBe(false);
    expect(canEditRfq({ userId: 'u-other', role: 'coordinator' }, r)).toBe(true);
    expect(canEditRfq(sara, { ...r, assignee_id: null })).toBe(true);
    expect(canEditRfq({ userId: 'o', role: 'owner', alsoCoordinator: true }, { ...r, assignee_id: 'o' })).toBe(true);
    for (const role of ['owner', 'admin', 'manager'] as const) expect(canEditRfq({ userId: 'x', role }, { ...r, assignee_id: null }), role).toBe(false);
    expect(canEditRfq(mina, mine)).toBe(false);
  });
  it('only the assignee passes an RFQ on', () => {
    expect(canPassOn(sara, mine)).toBe(true);
    expect(canPassOn({ userId: 'u-omar', role: 'coordinator' }, mine)).toBe(false);
    expect(canPassOn({ userId: 'u-sara', role: 'coordinator' }, { assignee_id: null })).toBe(false);
    for (const role of ['owner', 'admin', 'manager'] as const) expect(canPassOn({ userId: 'u-sara', role }, mine), role).toBe(false);
  });
});
