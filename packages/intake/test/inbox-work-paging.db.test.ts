import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser } from '../../../tools/dev/testkit.ts';
import { loadWorkList } from '../src/inbox/index.ts';

/**
 * "Needs me" (decision 62; it replaced the To do list) never cuts silently at 100: the count is the TRUE number of RFQs whose tag says "Needs you", the list is given a page at a time (cursor),
 * newest change first, no RFQ twice.
 */
afterAll(async () => { await closeDbs(); });

describe('Needs me: the true count and pages beyond 100', () => {
  it('130 RFQs needing one person: the count is 130, the first page 100, the next 30, none twice, newest change first; another person sees none of them', async () => {
    const t = await makeCompany('Needs Me Paging Co');
    const { sara, omar, ids } = await withTenant(appDb(), t, async (tx) => {
      const sara = await makeUser(tx), omar = await makeUser(tx);
      const ids: string[] = [];
      for (let i = 0; i < 130; i++) ids.push(await makeRfq(tx, { assignee: sara, createdBy: sara }));
      // every change time is different, spread over 130 minutes (the oldest first made), so the order is known
      for (let i = 0; i < ids.length; i++) await tx.query(`UPDATE rfq SET updated_at = timestamptz '2026-12-01 00:00:00+00' + ($2 || ' minutes')::interval WHERE id = $1`, [ids[i], String(i)]);
      return { sara, omar, ids };
    });
    const as = (userId: string) => ({ userId, role: 'coordinator' as const });
    const load = (userId: string, o: { cursor?: string | null; limit?: number } = {}) => withTenant(appDb(), t, (tx) => loadWorkList(tx, as(userId), { folder: 'needs_me', ...o }));
    const first = await load(sara);
    expect(first.counts.needs_me).toBe(130);
    expect(first.items).toHaveLength(100);
    expect(first.items.every((i) => i.work.needsMe && i.work.tag.code === 'needs_check' && i.work.step === 'check_request')).toBe(true);
    expect(first.nextCursor).not.toBeNull();
    const second = await load(sara, { cursor: first.nextCursor });
    expect(second.counts.needs_me).toBe(130);   // the true count on every page
    expect(second.items).toHaveLength(30);
    expect(second.nextCursor).toBeNull();
    const seen = [...first.items, ...second.items].map((i) => i.rfqId);
    expect(new Set(seen).size).toBe(130);
    expect(new Set(seen)).toEqual(new Set(ids));
    expect(seen).toEqual([...ids].reverse());   // newest change first, across the pages
    // a smaller page, and a limit above the maximum is held at 200
    const small = await load(sara, { limit: 50 });
    expect(small.items).toHaveLength(50); expect(small.counts.needs_me).toBe(130);
    expect((await load(sara, { limit: 1000 })).items).toHaveLength(130);
    // a cursor that is not one is ignored (the first page), never an error
    expect((await load(sara, { cursor: 'nonsense' })).items).toHaveLength(100);
    // another person's list is their own (Omar sees none of Sara's RFQs)
    const other = await load(omar);
    expect(other.counts.needs_me).toBe(0); expect(other.items).toEqual([]); expect(other.nextCursor).toBeNull();
  }, 120_000);
});
