import { describe, expect, it } from 'vitest';
import { canEditRfq, rfqVisibleSql } from '../src/visibility.ts';

const sara = { userId: 'u-sara', role: 'coordinator' as const, visibility: 'own_and_unassigned' as const };
describe('who may see an RFQ', () => {
  it('the Owner and the "all" setting see everything', () => {
    expect(rfqVisibleSql({ ...sara, role: 'owner' }, 1)).toBe('($1::uuid IS NOT NULL)');
    expect(rfqVisibleSql({ ...sara, visibility: 'all' }, 1)).toBe('($1::uuid IS NOT NULL)');
  });
  it('by default a coordinator sees own and unassigned only', () => {
    const sql = rfqVisibleSql(sara, 2, 'x');
    for (const col of ['assignee_id', 'created_by_id', 'forwarded_by_id', 'requested_by_id', 'passed_from_id']) expect(sql).toContain(`x.${col} = $2::uuid`);
    expect(sql).toContain('x.assignee_id IS NULL');
  });
  it('the coordinator who passed it on may read but not edit', () => {
    const r = { assignee_id: 'u-other', created_by_id: null, forwarded_by_id: null, requested_by_id: null, passed_from_id: 'u-sara' };
    expect(canEditRfq(sara, r)).toBe(false);
    expect(canEditRfq({ userId: 'u-other', role: 'coordinator' }, r)).toBe(true);
    expect(canEditRfq({ userId: 'o', role: 'owner' }, r)).toBe(true);
    expect(canEditRfq(sara, { ...r, assignee_id: null })).toBe(true);
  });
});
