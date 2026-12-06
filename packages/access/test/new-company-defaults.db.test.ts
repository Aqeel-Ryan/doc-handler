import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCompany } from '../src/index.ts';
import { withTenant, type Db } from '@spot/db';
import { connect, uniqueEmail } from './helpers.ts';

/**
 * DECISION 2 (every optional feature is a switch, off by default) and DECISION 21 (the company's list of blocked countries is the company's own: the product ships none).
 * Decision 24 is the one written exception: Aqeel is on by default.
 */
let db: Db;
beforeAll(() => { db = connect(); });
afterAll(async () => { await db.end(); });

describe('a new company', () => {
  it('has every optional switch OFF (decision 2), except Aqeel, which is on by default (decision 24); the lists are empty and the approval policy asks for nothing', async () => {
    const c = await createCompany(db, { name: 'Defaults Co', country: 'qa', adminEmail: uniqueEmail('defaults'), adminName: 'A Founder' }, 'system:test');
    await withTenant(db, c.tenantId, async (tx) => {
      const cols = (await tx.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'company_setting' AND data_type = 'boolean' ORDER BY 1`)).rows.map((r) => r.column_name as string);
      expect(cols.length, 'the switches were found').toBeGreaterThanOrEqual(6);
      const row = (await tx.query(`SELECT * FROM company_setting`)).rows[0] as Record<string, unknown>;
      const on = cols.filter((k) => row[k] === true);
      expect(on, 'only Aqeel is on in a new company').toEqual(['aqeel_enabled']);
      for (const k of ['managers_enabled', 'partner_protection_enabled', 'payment_terms_enabled', 'mfa_required', 'aqeel_polish_enabled', 'whatsapp_prices_enabled'] as const) if (k in row) expect(row[k], k).toBe(false);
      expect(row.approval_markup_policy, 'approvals ask for nothing until the Owner sets a policy').toBe('none');
    });
  });
  it('DECISION 21: the blocked-country list is empty (the product ships no list of its own)', async () => {
    const c = await createCompany(db, { name: 'Blocked Co', country: 'ae', adminEmail: uniqueEmail('blocked'), adminName: 'A Founder' }, 'system:test');
    await withTenant(db, c.tenantId, async (tx) => {
      expect((await tx.query(`SELECT blocked_countries FROM company_setting`)).rows[0].blocked_countries).toEqual([]);
    });
    // and no migration or seed fills it for anyone: the column's default is the empty list, and no file in the code sets it to a fixed list
    const fs = await import('node:fs'); const path = await import('node:path');
    const root = path.resolve(import.meta.dirname, '../../..');
    const hits: string[] = [];
    (function walk(d: string) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (['node_modules', '.next', 'dist', 'test', '.git', 'reference', 'fixtures', 'e2e'].includes(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|sql)$/.test(e.name) && /blocked_countries\s*=\s*(ARRAY|'\{[A-Z])|blockedCountries\s*[:=]\s*\[\s*['"][A-Z]{2}/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
      }
    })(root);
    expect(hits, 'no file sets a blocked-country list of its own').toEqual([]);
  });
});
