import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, createCompany } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { buildXlsx, type SheetSpec } from '../../../packages/filetext/test/xlsx-build.ts';

import type { MailItem } from '@spot/mail';
const fakeMail: Record<string, MailItem | null> = {};
let server: Server, base = '', tenant = '';
let owner = { cookie: '', csrf: '', id: '' }, sara = { cookie: '', csrf: '', id: '' }, omar = { cookie: '', csrf: '', id: '' };
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null, headers: r.headers };
}
async function signIn(email: string) {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test'), ('QADOH','QA','Doha','1--45---','test'), ('KWDOH','KW','Doha','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await createCompany(appDb(), { name: 'Rates API Freight', country: 'QA', ownerEmail: 'owner@ratesapi.test' }, 'system:test');
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@ratesapi.test');
  for (const [email, name, key] of [['sara@ratesapi.test', 'Sara Coordinator', 'sara'], ['omar@ratesapi.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = (await call('POST', '/team/invites', owner, { email, role: 'coordinator' })).json;
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the lanes and the starter aliases point at the shared places: they go first, then the places
  await withTenant(ownerDb(), tenant, async (tx) => { await tx.query(`DELETE FROM partner_quote WHERE sheet_line_id IS NOT NULL`); await tx.query(`DELETE FROM rate_sheet`); }).catch(() => undefined);
  await withTenant(appDb(), tenant, async (tx) => {  await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','QADOH','KWDOH')`).catch(() => undefined);
  await closeDbs();
});


const form = (extra: Record<string, unknown> = {}) => ({
  customer: { name: 'Rates Trading', email: 'ahmed@rates-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...extra,
});
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), tenant, (tx) => fn((t, p) => tx.query(t, p) as never));



const CSV = ['type,origin,destination,equipment,basis,rate,label,section', 'rate,CNSHA,QAHMD,40HC,per container,2400,Ocean freight,freight', 'rate,Nowhere,QAHMD,40HC,per container,2400,Ocean freight,freight', 'surcharge,,,,per container,300,THC,destination'].join('\n');
const SHEET = { name: 'Shanghai FCL Q4', mode: 'FCL', currency: 'USD', csv: CSV, validFrom: '2026-01-01', validTo: '2099-12-31' };

describe('the rate sheets API', () => {
  it('needs a session; a preview writes nothing and names the bad line; a file with a problem is refused unless the bad lines are left out; a coordinator manages sheets', async () => {
    expect((await call('GET', '/rates/sheets')).status).toBe(401);
    const prev = await call('POST', '/rates/sheets/preview', sara, SHEET);
    expect(prev.status).toBe(200);
    expect(prev.json).toMatchObject({ rows: 3, lines: 1, surcharges: 1, version: 1 });
    expect(prev.json.problems).toEqual([expect.objectContaining({ line: 3, code: 'origin_unknown' })]);
    expect((await call('GET', '/rates/sheets', sara)).json.items).toHaveLength(0);
    expect((await call('POST', '/rates/sheets', sara, SHEET)).status).toBe(422);
    const made = await call('POST', '/rates/sheets', sara, { ...SHEET, skipProblems: true });
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ status: 'draft', version: 1, lines: 1, surcharges: 1 });
    const act = await call('POST', `/rates/sheets/${made.json.id}/activate`, omar);
    expect(act.status).toBe(200);
    expect(act.json.status).toBe('active');
    expect((await call('POST', `/rates/sheets/${made.json.id}/activate`, omar)).status).toBe(409);
    const one = await call('GET', `/rates/sheets/${made.json.id}`, omar);
    expect(one.json.rateLines[0]).toMatchObject({ lineNo: 2, destination: { code: 'QAHMD' }, equipmentKey: '40HC' });
    const tpl = await fetch(`${base}/rates/template?mode=AIR`, { headers: { cookie: sara.cookie } });
    expect(tpl.status).toBe(200);
    expect(await tpl.text()).toContain('break_from_kg');
    expect((await call('GET', '/rates/template?mode=XXX', sara)).status).toBe(400);
    expect((await call('GET', '/rates/sheets/not-an-id', sara)).status).toBe(404);
  });
});

describe('"Use my rate sheets" on an RFQ', () => {
  it('writes a labelled sheet quote; running it again changes nothing; an RFQ the person cannot see is 404 and one they can see but not change is 403', async () => {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    expect((await call('POST', `/rfqs/${id}/sourcing/sheet-quotes`, omar, {})).status).toBe(404);
    const r1 = await call('POST', `/rfqs/${id}/sourcing/sheet-quotes`, sara, {});
    expect(r1.status).toBe(200);
    expect(r1.json).toMatchObject({ created: 1, unchanged: 0, problem: null });
    const quotes = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quotes as Array<Record<string, any>>;
    expect(quotes).toHaveLength(1);
    expect(quotes[0]).toMatchObject({ source: 'sheet', partner_id: null, partner_name: 'Your rate sheet: Shanghai FCL Q4', sheet_name: 'Shanghai FCL Q4', sheet_version: 1, sheet_line_no: 2, status: 'received' });
    expect(Number(quotes[0]!.total_amount)).toBe(4800);
    expect((await call('POST', `/rfqs/${id}/sourcing/sheet-quotes`, sara, {})).json).toMatchObject({ created: 0, unchanged: 1 });
    // a quote from a sheet cannot be corrected as a partner's can
    expect((await call('PATCH', `/rfqs/${id}/sourcing/quotes/${quotes[0]!.id}`, sara, { unit_amount: 1 })).status).toBe(409);
    // the comparison treats it like any other quote (no partner name anywhere)
    const run = await call('POST', `/rfqs/${id}/compare/run`, sara, {});
    expect([200, 201]).toContain(run.status);
    const cmp = (await call('GET', `/rfqs/${id}/compare`, sara)).json;
    expect(cmp.options[0]).toMatchObject({ partners: ['Your rate sheet: Shanghai FCL Q4'], sheets: [{ name: 'Shanghai FCL Q4', version: 1, lineNo: 2 }] });
    // visible to everyone now, but sara's: omar may look and not change
    await sql(async (q) => { await q(`UPDATE company_setting SET rfq_visibility = 'all'`); });
    expect((await call('GET', `/rfqs/${id}/sourcing`, omar)).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/sourcing/sheet-quotes`, omar, {})).status).toBe(403);
    await sql(async (q) => { await q(`UPDATE company_setting SET rfq_visibility = 'own_and_unassigned'`); });
  });
});

describe('the rate sheets API: Excel workbooks', () => {
  const head = ['type', 'origin', 'destination', 'equipment', 'basis', 'rate', 'label'];
  const good = ['rate', 'CNSHA', 'QAHMD', '40HC', 'per container', 2400, 'Ocean freight'];
  const bad = ['rate', 'Nowhere', 'QAHMD', '40HC', 'per container', 2400, 'Ocean freight'];
  const b64 = (sheets: SheetSpec[]) => Buffer.from(buildXlsx(sheets)).toString('base64');
  const base = { name: 'Workbook FCL', mode: 'FCL', currency: 'USD', validFrom: '2026-01-01', validTo: '2099-12-31' };

  it('asks for the sheet when there are several, then previews it with Excel row numbers, imports and activates', async () => {
    const xlsx = b64([{ name: 'Cover', rows: [['Our rates']] }, { name: 'Rates', rows: [['Acme'], head, good, bad] }]);
    const ask = await call('POST', '/rates/sheets/preview', sara, { ...base, xlsx });
    expect(ask.status).toBe(200);
    expect(ask.json).toMatchObject({ needsSheet: true, sheets: [{ name: 'Cover', rows: 1 }, { name: 'Rates', rows: 4 }] });
    const prev = await call('POST', '/rates/sheets/preview', sara, { ...base, xlsx, sheet: 'Rates' });
    expect(prev.status).toBe(200);
    expect(prev.json).toMatchObject({ lines: 1, source: { sheet: 'Rates', headerRow: 2 } });
    expect(prev.json.problems.map((p: { line: number; code: string }) => [p.line, p.code])).toEqual([[4, 'origin_unknown']]);
    expect((await call('POST', '/rates/sheets', sara, { ...base, xlsx, sheet: 'Rates' })).status).toBe(422);
    const made = await call('POST', '/rates/sheets', sara, { ...base, xlsx, sheet: 'Rates', skipProblems: true });
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ status: 'draft', lines: 1 });
    expect((await call('POST', `/rates/sheets/${made.json.id}/activate`, sara)).json).toMatchObject({ status: 'active' });
  });
  it('one visible sheet needs no pick; csv and xlsx together, a junk file and a legacy .xls are refused', async () => {
    const one = b64([{ name: 'Only', rows: [head, good] }]);
    expect((await call('POST', '/rates/sheets/preview', sara, { ...base, name: 'One sheet', xlsx: one })).json).toMatchObject({ lines: 1, problems: [] });
    expect((await call('POST', '/rates/sheets/preview', sara, { ...base, xlsx: one, csv: 'a' })).status).toBe(400);
    expect((await call('POST', '/rates/sheets/preview', sara, { ...base, xlsx: Buffer.from('not a workbook at all, just text').toString('base64') })).status).toBe(400);
    const ole = Buffer.alloc(64); ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const xls = await call('POST', '/rates/sheets/preview', sara, { ...base, xlsx: ole.toString('base64') });
    expect(xls.status).toBe(400);
    expect(xls.json.error.message).toBe('Save the file as .xlsx or CSV');
  });
  it('a workbook over 10 MB is refused with 413; a body of 2 MB still reaches the route (the 1 MB parser is raised there only)', async () => {
    const huge = Buffer.alloc(10 * 1024 * 1024 + 300_000, 65).toString('base64');
    expect((await call('POST', '/rates/sheets/preview', sara, { ...base, xlsx: huge })).status).toBe(413);
    const mid = Buffer.alloc(2 * 1024 * 1024, 65).toString('base64');
    expect((await call('POST', '/rates/sheets/preview', sara, { ...base, xlsx: mid })).status).toBe(400);
    expect((await call('POST', '/rfqs', sara, { pad: 'x'.repeat(1_200_000) })).status).toBe(413);
  });
});
