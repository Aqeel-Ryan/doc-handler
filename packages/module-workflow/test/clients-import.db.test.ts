import { randomUUID } from 'node:crypto';
import writeXlsx from 'write-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { bookings } from '../src/index.ts';

const B = bookings;
loadEnv();
let db: Db;
let T: string;
let actor: string;
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const csv = (s: string) => new TextEncoder().encode(s);

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  const reg = await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' });
  T = reg.tenantId; actor = `user:${reg.userId}`;
});
afterAll(async () => db.end());

describe('reading the file and suggesting the columns', () => {
  it('CSV with a BOM and semicolons, and English or Arabic headers', async () => {
    const t = await B.parseTable(csv('﻿اسم العميل;السجل التجاري;VAT;Email\nشركة الخليج;1001;QA123456;a@gulf.example\n'), 'clients.csv');
    expect(t.headers).toEqual(['اسم العميل', 'السجل التجاري', 'VAT', 'Email']);
    expect(B.suggestMapping(t.headers)).toEqual({ name: 0, cr_no: 1, tax_no: 2, email: 3 });
  });
  it('an Excel workbook', async () => {
    const bytes = await writeXlsx([[{ value: 'Company', fontWeight: 'bold' }, { value: 'CR no' }], [{ value: 'Excel Client Trading' }, { value: 'XL-1001' }]], { buffer: true });
    const t = await B.parseTable(new Uint8Array(bytes as Buffer), 'clients.xlsx');
    expect(t).toEqual({ headers: ['Company', 'CR no'], rows: [['Excel Client Trading', 'XL-1001']] });
    expect(B.suggestMapping(t.headers)).toEqual({ name: 0, cr_no: 1 });
  });
  it('refuses a wrong file type, a file with no clients, and one with too many rows', async () => {
    await expect(B.parseTable(csv('x'), 'clients.pdf')).rejects.toThrow(/CSV or an Excel/);
    await expect(B.parseTable(csv('Name\n'), 'a.csv')).rejects.toThrow(/at least one client/);
    await expect(B.parseTable(csv(`Name\n${Array.from({ length: 5001 }, (_, i) => `C${i}`).join('\n')}`), 'a.csv')).rejects.toThrow(/limit is 5000/);
    await expect(B.parseTable(new Uint8Array([1, 2, 3]), 'a.xlsx')).rejects.toThrow(/Excel workbook/);
  });
});

describe('the validation report, and saving', () => {
  const FILE = [
    'Company,CR,VAT,Email,Domain,Arabic name',
    'Import Alpha Trading WLL,A-1001,,buyer@alpha.example,,ألفا للتجارة',  // ok
    'Import Beta Logistics,B1002,TAX-B,ops@gmail.com,,',                   // gmail address: no domain learnt (still an email, kept)
    ',C1003,,,,',                                                           // no name
    'W.L.L.,,,,,',                                                          // only legal words
    'Import Gamma Co,%%,,not-an-email,gamma.example,',                      // bad CR, bad email -> warn
    'Import Alpha Trading,a 1001,,,,',                                      // same CR as line 2 (spaces and case ignored)
    'import  beta logistics,,,,,',                                          // same name as line 3
  ].join('\n');
  const mapping = { name: 0, cr_no: 1, tax_no: 2, email: 3, domain: 4, alias: 5 };
  it('says what happens to every row before anything is saved', async () => {
    const t = await B.parseTable(csv(FILE), 'c.csv');
    const r = await tx((x) => B.validateImport(x, t, mapping));
    const by = (n: number) => r.rows.find((x) => x.line === n)!;
    expect(by(2)).toMatchObject({ status: 'ok', client: { name: 'Import Alpha Trading WLL', cr_no: 'A-1001', domains: ['alpha.example'], aliases: ['ألفا للتجارة'] } });
    expect(by(3).status).toBe('ok');
    expect(by(3).client!.domains).toEqual([]); // a free-mail address does not make a domain
    expect(by(4)).toMatchObject({ status: 'skip', messages: ['No client name.'] });
    expect(by(5)).toMatchObject({ status: 'skip', messages: [expect.stringMatching(/only legal-form words/)] });
    expect(by(6)).toMatchObject({ status: 'warn', client: { name: 'Import Gamma Co', cr_no: null, emails: [], domains: ['gamma.example'] } });
    expect(by(6).messages.join(' ')).toMatch(/CR number "%%".*left empty/);
    expect(by(6).messages.join(' ')).toMatch(/not-an-email.*not an email/);
    expect(by(7)).toMatchObject({ status: 'skip', messages: [expect.stringMatching(/same as line 2/)] });
    expect(by(8)).toMatchObject({ status: 'skip', messages: [expect.stringMatching(/same as line 3/)] });
    expect([r.total, r.ok, r.warn, r.skip]).toEqual([7, 2, 1, 4]);
    expect(r.problems.length).toBeGreaterThan(2);
    // a report saves nothing
    expect(await tx(async (x) => Number((await x.query(`SELECT count(*) AS n FROM client WHERE name LIKE 'Import %'`)).rows[0].n))).toBe(0);
  });
  it('saves the rows that passed, once: the second run adds nothing and says why', async () => {
    const t = await B.parseTable(csv(FILE), 'c.csv');
    const first = await tx((x) => B.commitImport(x, actor, t, mapping, 'c.csv'));
    expect(first.added).toBe(3);
    const row = await tx(async (x) => (await x.query(`SELECT cr_no, domains FROM client WHERE name = 'Import Alpha Trading WLL'`)).rows[0]);
    expect(row).toEqual({ cr_no: 'A-1001', domains: ['alpha.example'] });
    expect((await tx((x) => B.matchClient(x, { name: 'ألفا للتجارة' })))[0]?.client.name).toBe('Import Alpha Trading WLL'); // the Arabic alias finds it
    const second = await tx((x) => B.commitImport(x, actor, t, mapping, 'c.csv'));
    expect(second.added).toBe(0);
    expect(second.rows.find((r) => r.line === 2)!.messages.join(' ')).toMatch(/already in the client master as Import Alpha Trading WLL/);
    expect(await tx(async (x) => Number((await x.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'client.imported'`)).rows[0].n))).toBe(2);
  });
  it('a name column is required, and one column cannot be two things', async () => {
    const t = await B.parseTable(csv('A,B\nx,y'), 'a.csv');
    await expect(tx((x) => B.validateImport(x, t, {}))).rejects.toThrow(/which column holds the client name/);
    await expect(tx((x) => B.validateImport(x, t, { name: 0, cr_no: 0 }))).rejects.toThrow(/cannot be two things/);
  });
});

describe('duplicates: numbers first, names as candidates only; merge is audited and can be undone', () => {
  it('the same CR written two ways is listed first, as a number match; a look-alike name comes after', async () => {
    const a = await tx((x) => B.createClient(x, actor, { name: 'Dup Delta Marine', cr_no: '4455-66' }));
    const b = await tx((x) => B.createClient(x, actor, { name: 'Totally Other Name Ltd', cr_no: '445566' }));
    await tx((x) => B.createClient(x, actor, { name: 'Dup Delta Marin' }));
    const groups = await tx((x) => B.duplicateGroups(x));
    const mine = groups.filter((g) => [g.a.id, g.b.id].some((id) => [a.id, b.id].includes(id)));
    expect(mine[0]).toMatchObject({ kind: 'number' });
    expect(mine[0]!.reasons[0]).toMatch(/same CR number/);
    expect(groups.findIndex((g) => g.kind === 'number')).toBeLessThan(groups.findIndex((g) => g.kind === 'name'));
    expect(groups.find((g) => g.kind === 'name' && g.reasons[0]!.includes('alike'))).toBeTruthy();
  });
  it('merging then undoing puts everything back: numbers, aliases, contacts and bookings', async () => {
    const w = await tx((x) => B.createClient(x, actor, { name: 'Undo Winner Trading', cr_no: 'UW-1', emails: ['w@uw.example'], domains: ['uw.example'] }));
    const l = await tx((x) => B.createClient(x, actor, { name: 'Undo Loser Trdng', tax_no: 'UL-TAX', emails: ['l@ul.example'], domains: ['ul.example'], aliases: ['ميرج'] }));
    const bk = await tx(async (x) => (await x.query(`INSERT INTO booking (tenant_id, reference, client_id, consignee_client_id, created_by) VALUES (app_current_tenant(), 'BK-UNDO-1', $1, $1, 'test') RETURNING id`, [l.id])).rows[0].id as string);
    const state = () => tx(async (x) => ({
      w: (await x.query(`SELECT cr_no, tax_no, domains, emails, merged_into FROM client WHERE id = $1`, [w.id])).rows[0],
      l: (await x.query(`SELECT cr_no, tax_no, domains, emails, merged_into FROM client WHERE id = $1`, [l.id])).rows[0],
      wa: (await x.query(`SELECT alias_key FROM client_alias WHERE client_id = $1 ORDER BY alias_key`, [w.id])).rows.map((r) => r.alias_key),
      la: (await x.query(`SELECT alias_key FROM client_alias WHERE client_id = $1 ORDER BY alias_key`, [l.id])).rows.map((r) => r.alias_key),
      bk: (await x.query(`SELECT client_id, consignee_client_id FROM booking WHERE id = $1`, [bk])).rows[0],
    }));
    const before = await state();
    const id = await tx((x) => B.mergeClients(x, actor, w.id, l.id));
    const merged = await state();
    expect(merged.l.merged_into).toBe(w.id);
    expect(merged.w).toMatchObject({ cr_no: 'UW-1', tax_no: 'UL-TAX' });
    expect(merged.w.domains.sort()).toEqual(['ul.example', 'uw.example']);
    expect(merged.bk).toEqual({ client_id: w.id, consignee_client_id: w.id });
    expect(merged.wa).toContain('ميرج');
    expect((await tx((x) => B.mergeLog(x))).find((m) => m.id === id)).toMatchObject({ winner_name: 'Undo Winner Trading', loser_name: 'Undo Loser Trdng', can_undo: true, bookings: 1 });
    await tx((x) => B.undoMerge(x, actor, id));
    expect(await state()).toEqual(before);
    await expect(tx((x) => B.undoMerge(x, actor, id))).rejects.toThrow(/already undone/);
    expect((await tx((x) => B.mergeLog(x))).find((m) => m.id === id)).toMatchObject({ can_undo: false, undone_by: actor });
    expect(await tx(async (x) => (await x.query(`SELECT action FROM audit_entry WHERE action LIKE 'client.merge%' ORDER BY id DESC LIMIT 2`)).rows.map((r) => r.action))).toEqual(['client.merge_undone', 'client.merged']);
  });
  it('an earlier merge can still be undone after its winner was itself merged', async () => {
    const a = await tx((x) => B.createClient(x, actor, { name: 'Chain Alpha Co' }));
    const b = await tx((x) => B.createClient(x, actor, { name: 'Chain Bravo Co' }));
    const c = await tx((x) => B.createClient(x, actor, { name: 'Chain Charlie Co' }));
    const first = await tx((x) => B.mergeClients(x, actor, a.id, b.id));
    await tx((x) => B.mergeClients(x, actor, c.id, a.id)); // a (the first winner) is itself merged into c
    await tx((x) => B.undoMerge(x, actor, first)); // b is still merged into a: allowed
    await expect(tx((x) => B.undoMerge(x, actor, first))).rejects.toThrow(/already undone/);
  });
});
