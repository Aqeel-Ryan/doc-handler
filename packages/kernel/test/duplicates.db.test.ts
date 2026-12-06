import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser } from '../../../tools/dev/testkit.ts';
import { duplicateMarks, flagDuplicatesFor, markNotDuplicate, refreshDuplicateFlags } from '../src/duplicates.ts';

// Decision 47: possible duplicates are FLAGGED for a person and never merged.
afterAll(closeDbs);
const cust = async (tx: any, name: string, emails: string[] = []) => {
  const id = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), $1, $2) RETURNING id`, [name, name.toLowerCase()])).rows[0].id as string;
  for (const e of emails) await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'C', $2)`, [id, e]);
  return id;
};
const partner = async (tx: any, name: string, emails: string[]) => (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [name, name.toLowerCase(), emails])).rows[0].id as string;

describe('duplicate flags', () => {
  it('customers: similar names and a shared domain are flagged; nothing is merged; "Not a duplicate" is recorded and the pair is not flagged again', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const user = await makeUser(tx);
      const a = await cust(tx, 'ABC Trading', ['a@abc.example']);
      const b = await cust(tx, 'ABC Trading LLC', ['b@abc.example']);
      const c = await cust(tx, 'Seaview Imports', ['x@gmail.com']);
      const d = await cust(tx, 'Totally Different', ['y@gmail.com']);
      const e = await cust(tx, 'Harbour Foods', ['p@shared-co.example']);
      const f = await cust(tx, 'Quay Spices', ['q@shared-co.example']);
      expect(await refreshDuplicateFlags(tx, 'customer')).toBe(2);       // a-b by name (and domain), e-f by domain; gmail.com never counts
      const marks = await duplicateMarks(tx, 'customer', [a, b, c, d, e, f]);
      expect(marks.get(a)).toMatchObject([{ id: b, name: 'ABC Trading LLC', reason: 'similar_name', score: 1 }]);
      expect(marks.get(b)![0]!.id).toBe(a);
      expect(marks.get(e)).toMatchObject([{ id: f, reason: 'shared_domain' }]);
      expect(marks.has(c)).toBe(false); expect(marks.has(d)).toBe(false);
      // nothing merged: all six customers are still there
      expect((await tx.query(`SELECT count(*)::int AS n FROM customer`)).rows[0].n).toBe(6);
      // a person decides: not a duplicate
      expect(await markNotDuplicate(tx, 'customer', user, b, a)).toBe(true);
      expect(await refreshDuplicateFlags(tx, 'customer')).toBe(1);
      expect((await duplicateMarks(tx, 'customer', [a])).has(a)).toBe(false);
      const row = (await tx.query(`SELECT status, decided_by FROM duplicate_flag WHERE entity = 'customer' AND reason = 'similar_name'`)).rows[0];
      expect(row).toEqual({ status: 'not_duplicate', decided_by: user });
      // a name that stops matching drops its flag
      await tx.query(`UPDATE customer SET name = 'Quay Fish' WHERE id = $1`, [f]);
      await tx.query(`DELETE FROM customer_contact WHERE customer_id = $1`, [f]);
      expect(await refreshDuplicateFlags(tx, 'customer')).toBe(0);
      expect(await markNotDuplicate(tx, 'customer', user, a, a)).toBe(false);
      expect(await markNotDuplicate(tx, 'customer', user, a, '00000000-0000-4000-8000-000000000000')).toBe(false);
    });
  });
  it('partners: a shared address and a similar name are flagged', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const a = await partner(tx, 'Han River Shipping', ['rates@han.example']);
      const b = await partner(tx, 'Han River Shipping Co', ['sales@han.example', 'rates@han.example']);
      const c = await partner(tx, 'Seaway Lines', ['x@seaway.example']);
      expect(await refreshDuplicateFlags(tx, 'partner')).toBe(1);
      const m = await duplicateMarks(tx, 'partner', [a, b, c]);
      expect(m.get(a)![0]).toMatchObject({ id: b });
      expect(m.has(c)).toBe(false);
    });
  });
  it('company A\'s flags never mention company B\'s rows', async () => {
    const a = await makeCompany(), b = await makeCompany();
    await withTenant(appDb(), a, async (tx) => { await cust(tx, 'Shared Name Ltd'); await refreshDuplicateFlags(tx, 'customer'); });
    await withTenant(appDb(), b, async (tx) => { await cust(tx, 'Shared Name'); expect(await refreshDuplicateFlags(tx, 'customer')).toBe(0); });
  });
});

describe('flags are written on writes, and reading them writes nothing', () => {
  it('a new similar customer is flagged by flagDuplicatesFor (only that row against the others); reading marks changes nothing; "Not a duplicate" is respected', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const user = await makeUser(tx);
      const a = await cust(tx, 'Nile Star Trading', ['x@nile.example']);
      const other = await cust(tx, 'Unrelated Goods');
      expect((await tx.query(`SELECT count(*)::int AS n FROM duplicate_flag`)).rows[0].n).toBe(0);
      const b = await cust(tx, 'Nile Star Trading LLC', ['y@nile.example']);
      await flagDuplicatesFor(tx, 'customer', b);
      const before = (await tx.query(`SELECT count(*)::int AS n, max(updated_at) AS u FROM duplicate_flag`)).rows[0];
      expect(before.n).toBeGreaterThanOrEqual(1);
      const marks = await duplicateMarks(tx, 'customer', [a, b, other]);          // READING
      expect(marks.get(a)![0]).toMatchObject({ id: b, reason: 'similar_name' });
      expect(marks.has(other)).toBe(false);
      expect((await tx.query(`SELECT count(*)::int AS n, max(updated_at) AS u FROM duplicate_flag`)).rows[0]).toEqual(before);   // reading wrote nothing
      await markNotDuplicate(tx, 'customer', user, a, b);
      await flagDuplicatesFor(tx, 'customer', b);                                   // a later save does not bring it back
      expect((await duplicateMarks(tx, 'customer', [a, b])).has(a)).toBe(false);
      expect((await tx.query(`SELECT status FROM duplicate_flag WHERE entity = 'customer' AND reason = 'similar_name'`)).rows[0].status).toBe('not_duplicate');
    });
  });
  it('a new partner with the same address is flagged on create', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const a = await partner(tx, 'Alpha Lines', ['ops@shared.example']);
      const b = await partner(tx, 'Beta Carriers', ['OPS@shared.example', 'x@beta.example']);
      await flagDuplicatesFor(tx, 'partner', b);
      expect((await duplicateMarks(tx, 'partner', [a]))!.get(a)![0]).toMatchObject({ id: b, reason: 'shared_address' });
    });
  });
});

describe('the same email twice on one customer', () => {
  it('is refused by the database', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const id = await cust(tx, 'Twice Ltd', ['same@x.example']);
      await tx.query('SAVEPOINT s');
      await expect(tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Again', 'same@x.example')`, [id])).rejects.toThrow(/customer_contact_email_uq/);
      await tx.query('ROLLBACK TO s');
      const other = await cust(tx, 'Other Ltd');
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Same address, other customer', 'same@x.example')`, [other]);
    });
  });
});
