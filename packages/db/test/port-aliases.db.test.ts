import fs from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyUnlocode } from '../src/unlocode-apply.ts';
import { parseUnlocodeCsv } from '../src/unlocode-import.ts';
import { withTenant } from '../src/index.ts';
import { appDb, closeDbs, makeCompany } from '../../../tools/dev/testkit.ts';
import { UNLOCODE_SEED_PATH } from '../../kernel/src/reference-data/index.ts';
import { listCompanyAliases, loadPortResolver, removeCompanyAlias, saveCompanyAlias } from '../../kernel/src/ports/index.ts';

let c: pg.Client;
let a: string, b: string;
beforeAll(async () => {
  c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL }); await c.connect();
  await applyUnlocode(c, parseUnlocodeCsv(fs.readFileSync(UNLOCODE_SEED_PATH, 'utf8')).rows, { version: 'seed-test', source: 'seed' });
  a = await makeCompany(); b = await makeCompany();
});
afterAll(async () => {
  for (const t of [a, b]) await withTenant(appDb(), t, async (tx) => { await tx.query(`DELETE FROM company_port_alias`); });
  await c.query(`DELETE FROM ref_unlocode WHERE source = 'seed'`).catch(() => {});
  await c.query(`DELETE FROM ref_dataset WHERE name = 'unlocode' AND NOT is_complete`);
  await c.end(); await closeDbs();
});

describe("the company's own place names", () => {
  it('a confirmed alias resolves for that company only; the other company still gets uncertain', async () => {
    await withTenant(appDb(), a, async (tx) => { await saveCompanyAlias(tx, 'Doha Port', 'qahmd', 'sara'); });
    const ra = await withTenant(appDb(), a, loadPortResolver);
    const rb = await withTenant(appDb(), b, loadPortResolver);
    expect(ra.resolve('doha  PORT')).toMatchObject({ status: 'known', code: 'QAHMD', via: 'alias' });
    expect(rb.resolve('Doha port')).toMatchObject({ status: 'uncertain' });
    expect(ra.resolve('Doha')).toMatchObject({ status: 'known', code: 'QADOH', via: 'name' });
  });
  it('the reference table resolves by code, exact name and IATA through the database-loaded index', async () => {
    const r = await withTenant(appDb(), b, loadPortResolver);
    expect(r.resolve('QAHMD')).toMatchObject({ status: 'known', code: 'QAHMD', via: 'code' });
    expect(r.resolve('Hamad')).toMatchObject({ status: 'known', code: 'QAHMD' });
    expect(r.resolve('Jeddah')).toMatchObject({ status: 'known', code: 'SAJED' });
    // airport code (UN/LOCODE manual 3.9.1): DOH is QADOH by its last three letters; BOM is claimed by two airport-function rows, so a person confirms
    expect(r.resolve('DOH', null, 'air')).toMatchObject({ status: 'known', code: 'QADOH', via: 'airport_code' });
    const bom = r.resolve('BOM', null, 'air') as { status: string; suggestions?: Array<{ code: string }> };
    expect(bom.status).toBe('uncertain');
    expect(bom.suggestions?.map((x) => x.code)).toEqual(expect.arrayContaining(['INCSI']));
  });
  it('saving again changes the place; a place not in the table is refused; remove works', async () => {
    await withTenant(appDb(), a, async (tx) => {
      await saveCompanyAlias(tx, 'Doha Port', 'QADOH', 'omar');
      expect(await listCompanyAliases(tx)).toMatchObject([{ aliasNorm: 'doha port', locode: 'QADOH', confirmedBy: 'omar' }]);
      await expect(saveCompanyAlias(tx, 'Nowhere', 'ZZZZZ', 'omar')).rejects.toThrow(/not a place/);
      await expect(saveCompanyAlias(tx, '!', 'QADOH', 'omar')).rejects.toThrow(/2 to 120/);
      expect(await removeCompanyAlias(tx, 'doha port')).toBe(true);
      expect(await listCompanyAliases(tx)).toEqual([]);
    });
  });
  it('company A cannot see or reach company B\'s aliases', async () => {
    await withTenant(appDb(), b, async (tx) => { await saveCompanyAlias(tx, 'Our Yard', 'QAABS', null); });
    await withTenant(appDb(), a, async (tx) => {
      expect(await listCompanyAliases(tx)).toEqual([]);
      expect(await removeCompanyAlias(tx, 'our yard')).toBe(false);
    });
    await withTenant(appDb(), b, async (tx) => { expect(await listCompanyAliases(tx)).toHaveLength(1); });
  });
});
