import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/index.ts';
import { closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';

// Migration 0062 (decisions 54, 55, 56): three settings are retired. Each company's old value is written to the audit log (one entry per company, actor system:migration, data {from}) BEFORE the column is dropped.
// The test puts the three columns back inside a transaction, gives two companies values, runs the migration's own SQL, reads what it wrote, and rolls everything back.
afterAll(closeDbs);
const SQL = fs.readFileSync(path.resolve(import.meta.dirname, '../migrations/0062_pricing_settings_retired.sql'), 'utf8');
class Rollback extends Error {}

describe('0062: retired settings are audited per company, then dropped', () => {
  it('writes one entry per company with its old value (credit cost only where it was set), then drops the three columns', async () => {
    const a = await makeCompany(), b = await makeCompany();
    const seen: Record<string, unknown> = {};
    await expect(withTenant(ownerDb(), a, async (tx) => {
      await tx.query(`ALTER TABLE company_setting ADD COLUMN credit_cost_pct_per_30 numeric(5, 2), ADD COLUMN quote_valid_days int NOT NULL DEFAULT 7, ADD COLUMN payment_terms_new_customer text NOT NULL DEFAULT 'advance'`);
      const give = async (t: string, set: string) => { await tx.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]); await tx.query(`UPDATE company_setting SET ${set}`); };
      await give(a, `credit_cost_pct_per_30 = 1.5, quote_valid_days = 21, payment_terms_new_customer = 'credit'`);
      await give(b, `quote_valid_days = 7, payment_terms_new_customer = 'advance'`);   // no credit cost here
      await tx.query(SQL);
      for (const [name, t] of [['a', a], ['b', b]] as const) {
        await tx.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]);
        seen[name] = (await tx.query(`SELECT action, actor, data FROM audit_entry WHERE action IN ('settings.credit_cost_removed', 'settings.quote_valid_days_removed', 'settings.payment_terms_new_customer_removed') ORDER BY action`)).rows;
      }
      seen.columns = (await tx.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'company_setting' AND column_name IN ('credit_cost_pct_per_30', 'quote_valid_days', 'payment_terms_new_customer')`)).rows;
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
    expect(seen.a).toEqual([
      { action: 'settings.credit_cost_removed', actor: 'system:migration', data: expect.objectContaining({ from: 1.5 }) },
      { action: 'settings.payment_terms_new_customer_removed', actor: 'system:migration', data: expect.objectContaining({ from: 'credit' }) },
      { action: 'settings.quote_valid_days_removed', actor: 'system:migration', data: expect.objectContaining({ from: 21 }) },
    ]);
    expect((seen.b as Array<{ action: string }>).map((r) => r.action)).toEqual(['settings.payment_terms_new_customer_removed', 'settings.quote_valid_days_removed']);   // no credit-cost entry: it had no value
    expect(seen.columns).toEqual([]);
  });
  it('after the migration the real table has none of the three columns, and the rollback left it so', async () => {
    const cols = (await ownerDb().query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'company_setting' AND column_name IN ('credit_cost_pct_per_30', 'quote_valid_days', 'payment_terms_new_customer')`)).rows;
    expect(cols).toEqual([]);
  });
});
