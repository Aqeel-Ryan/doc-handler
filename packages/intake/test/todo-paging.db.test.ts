import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser } from '../../../tools/dev/testkit.ts';
import { loadTodo } from '../src/inbox/index.ts';

/**
 * "To do" never cuts silently at 100: the count is the TRUE number of RFQs waiting on the person, the list is given a page at a time (cursor), newest change first, no RFQ twice.
 */
const worlds: string[] = [];
afterAll(async () => { await closeDbs(); });

describe('To do: the true count and pages beyond 100', () => {
  it('130 RFQs waiting for one person: the count is 130, the first page 100, the next 30, none twice, newest change first; another person sees none of them', async () => {
    const t = await makeCompany('Todo Paging Co');
    worlds.push(t);
    const { sara, omar, ids } = await withTenant(appDb(), t, async (tx) => {
      const sara = await makeUser(tx), omar = await makeUser(tx);
      const ids: string[] = [];
      for (let i = 0; i < 130; i++) ids.push(await makeRfq(tx, { assignee: sara, createdBy: sara }));
      // every change time is different, spread over 130 minutes (the oldest first made), so the order is known
      for (let i = 0; i < ids.length; i++) await tx.query(`UPDATE rfq SET updated_at = timestamptz '2026-12-01 00:00:00+00' + ($2 || ' minutes')::interval WHERE id = $1`, [ids[i], String(i)]);
      return { sara, omar, ids };
    });
    const first = await withTenant(appDb(), t, (tx) => loadTodo(tx, sara));
    expect(first.counts.total).toBe(130);
    expect(first.items).toHaveLength(100);
    expect(first.nextCursor).not.toBeNull();
    const second = await withTenant(appDb(), t, (tx) => loadTodo(tx, sara, { cursor: first.nextCursor }));
    expect(second.counts.total).toBe(130);   // the true count on every page
    expect(second.items).toHaveLength(30);
    expect(second.nextCursor).toBeNull();
    const seen = [...first.items, ...second.items].map((i) => i.rfqId);
    expect(new Set(seen).size).toBe(130);
    expect(new Set(seen)).toEqual(new Set(ids));
    // newest change first, across the pages
    expect(seen).toEqual([...ids].reverse());
    // a smaller page, and a limit above the maximum is held at 200
    const small = await withTenant(appDb(), t, (tx) => loadTodo(tx, sara, { limit: 50 }));
    expect(small.items).toHaveLength(50); expect(small.counts.total).toBe(130);
    expect((await withTenant(appDb(), t, (tx) => loadTodo(tx, sara, { limit: 1000 }))).items).toHaveLength(130);
    // a cursor that is not one is ignored (the first page), never an error
    expect((await withTenant(appDb(), t, (tx) => loadTodo(tx, sara, { cursor: 'nonsense' }))).items).toHaveLength(100);
    // another person's list is their own
    const other = await withTenant(appDb(), t, (tx) => loadTodo(tx, omar));
    expect(other.counts.total).toBe(0); expect(other.items).toEqual([]); expect(other.nextCursor).toBeNull();
  }, 120_000);
});
