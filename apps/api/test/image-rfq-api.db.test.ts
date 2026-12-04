import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, createCompany } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';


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
  const app = await createApp({ db: appDb(), now: () => new Date(),  });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await createCompany(appDb(), { name: 'Image RFQ Freight', country: 'QA', ownerEmail: 'owner@imagerfq.test' }, 'system:test');
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@imagerfq.test');
  for (const [email, name, key] of [['sara@imagerfq.test', 'Sara Coordinator', 'sara'], ['omar@imagerfq.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = (await call('POST', '/team/invites', owner, { email, role: 'coordinator' })).json;
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the lanes and the starter aliases point at the shared places: they go first, then the places
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','QADOH','KWDOH')`).catch(() => undefined);
  await closeDbs();
});

const form = (extra: Record<string, unknown> = {}) => ({
  customer: { name: 'ABC Trading', email: 'ahmed@abc-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000', pieces: '3 x 120 x 80 x 100 cm, 150 kg each\n2 x 60 x 60 x 60 cm', transshipmentPref: 'direct' },
  incoterm: 'FOB', source: 'form', ...extra,
});





const img = (name: string) => ({ filename: name, mime: 'image/jpeg', base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64') });
const LINE = '2 x 40HC tiles from Shanghai to Hamad FOB';
const imageRead = { fields: { origin: { evidence: LINE, attachmentId: 'photo.jpg', filename: 'photo.jpg' }, destination: { evidence: LINE, attachmentId: 'photo.jpg', filename: 'photo.jpg' }, goods: { evidence: LINE, filename: 'photo.jpg' }, incoterm: { evidence: LINE }, bogus: { evidence: 'x' } } };

describe('an RFQ made from an image: flagged, blocked, confirmed by a person', () => {
  it('create with imageRead flags only real fields; GET shows the evidence to the editor only; readiness blocks the sourcing start; the board marks it', async () => {
    const id = (await call('POST', '/rfqs', sara, { ...form(), imageRead })).json.id as string;
    const one = (await call('GET', `/rfqs/${id}`, sara)).json;
    expect(one.imageRead).toMatchObject({ confirmed: false, confirmedBy: null, confirmedAt: null });
    expect(one.imageRead.fields.map((f: { name: string }) => f.name).sort()).toEqual(['destination', 'goods', 'incoterm', 'origin']);
    expect(one.imageRead.fields.find((f: { name: string }) => f.name === 'origin')).toMatchObject({ value: 'Shanghai', evidence: LINE, attachmentId: 'photo.jpg', editable: true });
    expect(one.readiness.partnerRequests.missing.map((m: { field: string }) => m.field)).toContain('image_unconfirmed');
    const start = await call('POST', `/rfqs/${id}/sourcing/start`, sara, {});
    expect(start.status).toBe(409);
    expect(start.json.error).toMatchObject({ code: 'not_ready' });
    expect(JSON.stringify(start.json.error.params.missing)).toMatch(/image_unconfirmed/);
    const board = (await call('GET', '/rfqs?tab=all', sara)).json.items.find((i: { id: string }) => i.id === id);
    expect(board.imageUnconfirmed).toBe(true);
    const plain = (await call('POST', '/rfqs', sara, form())).json.id as string;
    expect((await call('GET', `/rfqs/${plain}`, sara)).json.imageRead).toBeNull();
    expect((await call('GET', '/rfqs?tab=all', sara)).json.items.find((i: { id: string }) => i.id === plain).imageUnconfirmed).toBe(false);
  });

  it('confirm-image: 404 for one who cannot see it, 401 signed out, 403 for one who can read but not edit, 409 with nothing to confirm; 422 for a field that cannot be edited and 400 for an invalid correction', async () => {
    const id = (await call('POST', '/rfqs', sara, { ...form(), imageRead })).json.id as string;
    const path = `/rfqs/${id}/confirm-image`;
    expect((await call('POST', path, omar, {})).status).toBe(404);
    expect((await call('POST', path, undefined, {})).status).toBe(401);
    expect((await call('POST', `/rfqs/${(await call('POST', '/rfqs', sara, form())).json.id}/confirm-image`, sara, {})).status).toBe(409);
    expect((await call('POST', path, sara, { fields: { customer_name: 'X' } })).status).toBe(422);
    expect((await call('POST', path, sara, { fields: { incoterm: 'ZZZ' } })).status).toBe(400);
    expect((await call('POST', path, sara, { fields: { weight_kg: -5 } })).status).toBe(400);
    expect((await call('GET', `/rfqs/${id}`, sara)).json.imageRead.confirmed).toBe(false);   // nothing half done
    expect((await call('POST', `/rfqs/${id}/pass-on`, sara, { toUserId: omar.id })).status).toBe(200);
    expect((await call('POST', path, sara, {})).status).toBe(403);
    const asSara = (await call('GET', `/rfqs/${id}`, sara)).json.imageRead;
    expect(asSara.fields.every((f: { evidence: string; attachmentId: string | null }) => f.evidence === '' && f.attachmentId === null)).toBe(true);   // evidence only for staff who can edit
    expect((await call('GET', `/rfqs/${id}`, omar)).json.imageRead.fields[0].evidence).toBe(LINE);
  });

  it('a person confirms as read (one click) or after correcting: the correction goes through RFQ-edit validation, marks the field the person\'s, is recorded; then sourcing is no longer blocked by it; twice is 409', async () => {
    const a = (await call('POST', '/rfqs', sara, { ...form(), imageRead })).json.id as string;
    const ok = await call('POST', `/rfqs/${a}/confirm-image`, sara, {});
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ ok: true, corrected: false });
    expect(ok.json.readiness.partnerRequests.missing.map((m: { field: string }) => m.field)).not.toContain('image_unconfirmed');
    expect(ok.json.imageRead).toMatchObject({ confirmed: true, confirmedBy: { id: sara.id, name: 'Sara Coordinator' } });
    expect((await call('POST', `/rfqs/${a}/confirm-image`, sara, {})).status).toBe(409);

    const b = (await call('POST', '/rfqs', sara, { ...form(), imageRead })).json.id as string;
    const fixed = await call('POST', `/rfqs/${b}/confirm-image`, sara, { fields: { goods: 'Marble tiles', incoterm: 'CIF', origin: 'Shanghai', weight_kg: 18000 } });
    expect(fixed.status).toBe(200);
    expect(fixed.json.corrected).toBe(true);   // goods, incoterm and weight changed; origin was the same, so it is not a correction
    const view = fixed.json.imageRead.fields as Array<{ name: string; value: unknown; by: string }>;
    expect(view.find((f) => f.name === 'goods')).toMatchObject({ value: 'Marble tiles', by: 'person' });
    expect(view.find((f) => f.name === 'incoterm')).toMatchObject({ value: 'CIF', by: 'person' });
    expect(view.find((f) => f.name === 'origin')!.by).toBe('image');
    const rfq = (await call('GET', `/rfqs/${b}`, sara)).json;
    expect(rfq.rfq.cargo).toMatchObject({ goods: 'Marble tiles', incoterm: 'CIF' });
    const tl = rfq.timeline.map((t: { kind: string; data: { corrected?: boolean } }) => [t.kind, t.data.corrected]);
    expect(tl).toEqual(expect.arrayContaining([['rfq.image_confirmed', true], ['rfq.edited', undefined]]));
  });
});

describe('Read an image', () => {
  it('needs files; the images are base64 JSON; an unreadable file or no connected model is a plain message, not an error (the form stays open); a signed-out call is refused', async () => {
    expect((await call('POST', '/rfqs/read-image', undefined, { files: [img('a.jpg')] })).status).toBe(401);
    expect((await call('POST', '/rfqs/read-image', sara, { files: [] })).status).toBe(400);
    expect((await call('POST', '/rfqs/read-image', sara, { files: [{ filename: 'a.jpg', base64: '***' }] })).status).toBe(400);
    const nomodel = await call('POST', '/rfqs/read-image', sara, { files: [img('a.jpg')] });
    expect(nomodel.status).toBe(200);
    expect(nomodel.json).toMatchObject({ status: 'unreadable', message: expect.stringMatching(/not connected/) });
    expect(nomodel.json.files).toEqual([expect.objectContaining({ filename: 'a.jpg', status: 'read' })]);
    const junk = await call('POST', '/rfqs/read-image', sara, { files: [{ filename: 'notes.docx', base64: Buffer.from('hello world').toString('base64') }] });
    expect(junk.json).toMatchObject({ status: 'unreadable' });
  });
  it('a body over 1 MB is read (the raised limit for this route only); a file over 5 MB is listed as not read', async () => {
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5 * 1024 * 1024 + 10, 1)]).toString('base64');
    const r = await call('POST', '/rfqs/read-image', sara, { files: [{ filename: 'big.jpg', base64: big }] });
    expect(r.status).toBe(200);
    expect(r.json.files[0]).toMatchObject({ status: 'not_read' });
    expect(r.json.files[0].reason).toMatch(/limit/);
    expect((await call('POST', '/rfqs', sara, { ...form(), cargo: { goods: 'x'.repeat(1_100_000) } })).status).toBe(413);   // every other route keeps the 1 MB limit
  });
  it('with E2E_FAKE_VISION=1 (never in production) a canned reading goes through the real checks: fields with evidence, the places read; off again afterwards', async () => {
    process.env.E2E_FAKE_VISION = '1';
    try {
      const r = await call('POST', '/rfqs/read-image', sara, { files: [img('request.jpg')] });
      expect(r.status).toBe(200);
      expect(r.json.status).toBe('read');
      expect(r.json.read.lane).toMatchObject({ mode: 'FCL', equipment: { containerType: '40HC', count: 2 } });
      expect(r.json.read.lane.origin.text).toBe('Shanghai');
      expect(r.json.read.lane.dest.text).toBe('Jebel Ali');
      const names = r.json.read.imageRead.fields.map((f: { name: string }) => f.name);
      expect(names).toEqual(expect.arrayContaining(['mode', 'origin', 'destination', 'container_type', 'container_count', 'goods', 'incoterm', 'ready_date', 'customer_name']));
      expect(r.json.read.imageRead.fields.find((f: { name: string }) => f.name === 'origin')).toMatchObject({ evidence: expect.stringContaining('Shanghai'), attachmentId: 'request.jpg' });
      expect(r.json.read.imageRead.fields.every((f: { evidence: string }) => f.evidence.length > 0 && f.evidence.length <= 300)).toBe(true);
    } finally { delete process.env.E2E_FAKE_VISION; }
    expect((await call('POST', '/rfqs/read-image', sara, { files: [img('request.jpg')] })).json.status).toBe('unreadable');
  });
});
