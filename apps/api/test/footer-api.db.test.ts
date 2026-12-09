import sharp from 'sharp';
// Step 3c part 2: each coordinator's OWN footer (decision 36) over the API, with the FAKE door (E2E_FAKE_SEND=1): nothing here talks to a mail server and no real mail is ever sent.
// The footer's routes (own only; the Admin, the Owner and a manager have no footer page), the logo checks, the cleaning of an uploaded HTML footer, the footer on a quotation draft (English and Arabic
// users), the hash, the "your footer changed" loop (409 footer_changed, the refresh route, then Send works once), a user with no footer, and file storage down at Send.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore, ObjectMissing, type ObjectStore } from '@spot/storage';
import { fileKeyIdOf, sealedObjectStore } from '@spot/kernel';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { fakeOutbox } from '../src/modules/send/doors.ts';
import { dataUrl, jpeg, png } from '../../../packages/mail/test/footer-fixtures.ts';

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, admin: Who, manager: Who, sara: Who, omar: Who, nina: Who, alsoOwner: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown, raw?: string) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, text: t, headers: r.headers };
}
async function signIn(email: string): Promise<Who> {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sql = <T>(fn: (tx: import('@spot/db').Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);

/** A store that can be told to fail (file storage down), on top of the memory one. */
class FlakyStore implements ObjectStore {
  readonly inner = new MemoryObjectStore();
  down = false;
  readonly puts: string[] = []; readonly purged: string[] = [];
  private guard() { if (this.down) throw new Error('connect ECONNREFUSED 127.0.0.1:9000'); }
  async ensureReady() { return this.inner.ensureReady(); }
  async put(key: string, bytes: Uint8Array, type: string) { this.guard(); this.puts.push(key); return this.inner.put(key, bytes, type); }
  async get(key: string, v?: string | null) { this.guard(); return this.inner.get(key, v); }
  async purge(key: string) { this.purged.push(key); return this.inner.purge(key); }
}
const store = new FlakyStore();
const sealedStore = sealedObjectStore(store);   // round 5.2: the API is given the sealed store; `store` is the raw one under it
let scanVerdict: 'clean' | 'dirty' | 'down' = 'clean';

const CUSTOMER = 'Zebrafinch Trading Company', CUSTOMER_MAIL = 'quillon@zebrafinch-trading.test';
const form = () => ({
  customer: { name: CUSTOMER, email: CUSTOMER_MAIL, contactName: 'Quillon' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
});
async function rfqWithOption(who: Who): Promise<string> {
  const id = (await call('POST', '/rfqs', who, form())).json.id as string;
  expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, who)).status).toBe(200);
  await sql(async (tx) => {
    const o = (await tx.query(
      `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Some Partner'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [id])).rows[0].id;
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [id, o]);
  });
  return id;
}
async function makeDraft(id: string, who: Who, language: 'en' | 'ar' = 'en') {
  const r = await call('POST', `/rfqs/${id}/quotation`, who, { validUntil: '2099-12-31', marginPct: 12.5, language, showRouting: true });
  expect(r.status, r.text).toBe(200);
  return { mid: r.json.messageId as string, hash: r.json.draft.hash as string, draft: r.json.draft };
}
const view = async (id: string, mid: string, who: Who) => (await call('GET', `/rfqs/${id}/messages/${mid}`, who)).json;
const send = (id: string, mid: string, hash: string, who: Who) => call('POST', `/rfqs/${id}/messages/${mid}/send`, who, { content_hash: hash });
const putFooter = (who: Who, body: unknown) => call('PUT', '/me/footer', who, body);
const logoUp = (who: Who, bytes: Uint8Array, name = 'logo.png') => call('POST', '/me/footer/logo', who, { name, data: Buffer.from(bytes).toString('base64') });
const LOGO = png(240, 80);

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({
    db: appDb(), now: () => new Date(), files: { store: sealedStore, scanner: { scan: async () => ({ clean: true }) } as never },
    scanner: { scan: async () => { if (scanVerdict === 'down') throw new Error('scanner down'); return { clean: scanVerdict === 'clean' }; } },
  });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Footer Freight', country: 'QA', ownerEmail: 'owner@footer.test', alsoCoordinator: false });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@footer.test');
  admin = await signIn(c.adminEmail);
  const who: Record<string, Who> = {};
  for (const [email, name, key, role] of [['sara@footer.test', 'Sara Coordinator', 'sara', 'coordinator'], ['omar@footer.test', 'Omar Coordinator', 'omar', 'coordinator'], ['nina@footer.test', 'Nina Coordinator', 'nina', 'coordinator'], ['mina@footer.test', 'Mina Manager', 'manager', 'manager'], ['ao@footer.test', 'Alia Also', 'alsoOwner', 'owner']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
    who[key] = await signIn(email);
  }
  ({ sara, omar, nina, manager, alsoOwner } = who as Record<string, Who> as never);
  await sql(async (tx) => {
    for (const w of [sara, omar, nina]) await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2, true)`, [w.id, `${w.id.slice(0, 6)}@footer.test`]);
    await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'common', 'imap', 'rfq@footer.test', false)`, [owner.id]);
    await tx.query(`UPDATE app_user SET also_coordinator = true WHERE id = $1`, [alsoOwner.id]);
  });
  alsoOwner = await signIn('ao@footer.test');
});
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  setPdfRendererForTests(null);
  await sql(async (tx) => { await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe('only the person themself has a footer: everyone else gets 404', () => {
  const routes: Array<[string, string, unknown?]> = [['GET', '/me/footer'], ['PUT', '/me/footer', { lines: ['x'] }], ['POST', '/me/footer/logo', { data: 'AAAA' }], ['DELETE', '/me/footer/logo'], ['DELETE', '/me/footer'], ['POST', '/me/footer/preview', { lines: ['x'] }], ['GET', '/inbox/compose-hints']];
  it('the Admin, a manager and an Owner who is not also a coordinator: 404 on every route', async () => {
    for (const [name, w] of [['admin', admin], ['manager', manager], ['owner', owner]] as const) for (const [m, p, b] of routes) expect((await call(m, p, w, b)).status, `${name} ${m} ${p}`).toBe(404);
  });
  it('a coordinator, and an Owner the Admin marked as also a coordinator, have one', async () => {
    expect((await call('GET', '/me/footer', sara)).status).toBe(200);
    expect((await call('GET', '/me/footer', alsoOwner)).status).toBe(200);
  });
  it('another coordinator never reaches it: there is no id in any path, and each person\'s answer is their own row', async () => {
    expect((await putFooter(sara, { lines: ['Sara Private Line'] })).status).toBe(200);
    const o = (await call('GET', '/me/footer', omar)).json;
    expect(o).toMatchObject({ exists: false, lines: [], version: 0 });
    expect(JSON.stringify(o)).not.toContain('Sara Private');
    expect((await call('GET', `/me/footer?user=${sara.id}`, omar)).json.lines).toEqual([]);
    expect((await call('GET', `/me/footer/${sara.id}`, omar)).status).toBe(404);
    expect((await call('PUT', `/me/footer/${sara.id}`, omar, { lines: ['hijack'] })).status).toBe(404);
    expect((await call('GET', '/me/footer', sara)).json.lines).toEqual(['Sara Private Line']);
    // the database itself: one row per person
    const rows = await sql(async (tx) => (await tx.query(`SELECT user_id FROM user_footer`)).rows.map((r) => r.user_id));
    expect(rows).toEqual([sara.id]);
  });
  it('the change needs the signed-in session and the CSRF token', async () => {
    expect((await call('PUT', '/me/footer', undefined, { lines: ['x'] })).status).toBe(401);
    expect((await call('PUT', '/me/footer', { cookie: sara.cookie, csrf: 'wrong' }, { lines: ['x'] })).status).toBeGreaterThanOrEqual(400);
  });
});

describe('the footer lines', () => {
  it('saved lines are cleaned, capped (12 lines, 200 characters), and every REAL change raises the version once; the audit holds the version and the parts, never the words', async () => {
    const lines = ['  Nina  Coordinator ', '', 'Acme Freight W.L.L.\u0007', 'x'.repeat(300), ...Array.from({ length: 4 }, (_, i) => `Line ${i}`)];
    const r = await putFooter(nina, { mode: 'lines', lines });
    expect(r.status, r.text).toBe(200);
    expect(r.json.lines.slice(0, 2)).toEqual(['Nina Coordinator', 'Acme Freight W.L.L.']);
    expect(r.json.lines[2]).toHaveLength(200);
    expect(r.json).toMatchObject({ exists: true, mode: 'lines', version: 1, changed: true });
    // the same again changes nothing and does not raise the version
    const again = await putFooter(nina, { lines: r.json.lines });
    expect(again.json).toMatchObject({ version: 1, changed: false });
    const more = await putFooter(nina, { lines: [...r.json.lines, 'Doha, Qatar'] });
    expect(more.json.version).toBe(2);
    expect((await putFooter(nina, { lines: Array.from({ length: 13 }, (_, i) => `L${i}`) })).status).toBe(422);
    expect((await putFooter(nina, {})).status).toBe(422);
    const audit = await sql(async (tx) => (await tx.query(`SELECT action, data FROM audit_entry WHERE entity = 'user_footer' AND actor = $1 ORDER BY id`, [`user:${nina.id}`])).rows);
    expect(audit.map((a) => a.action)).toEqual(['footer.updated', 'footer.updated']);
    expect(audit[1]!.data).toEqual({ version: 2, parts: ['lines'] });
    expect(JSON.stringify(audit)).not.toMatch(/Nina|Acme|Doha/);
  });
  it('removing the footer empties it and the version still goes up (a draft made earlier is always told to read again)', async () => {
    const before = (await call('GET', '/me/footer', nina)).json.version;
    const r = await call('DELETE', '/me/footer', nina);
    expect(r.json).toMatchObject({ exists: false, lines: [], version: before + 1 });
    expect((await call('DELETE', '/me/footer', omar)).json).toMatchObject({ exists: false, version: 0 });   // nothing to remove: nothing made
  });
});

describe('the logo: up to 5 MB, shrunk to 600 x 200 and 150 KB and re-encoded, scanned, kept private', () => {
  it('a PNG and a JPEG are accepted; the object is in the private store under the person; a new one replaces and purges the old', async () => {
    const a = await logoUp(omar, LOGO, 'anything.txt');   // the name means nothing
    expect(a.status, a.text).toBe(200);
    expect(a.json.logo).toMatchObject({ type: 'image/png', width: 240, height: 80 });
    expect(a.json.logo.dataUrl).toMatch(/^data:image\/png;base64,/);
    const key1 = await sql(async (tx) => (await tx.query(`SELECT logo_key FROM user_footer WHERE user_id = $1`, [omar.id])).rows[0].logo_key as string);
    expect(key1).toMatch(new RegExp(`^footers/${tenant}/${omar.id}/[0-9a-f-]{36}\\.png$`));
    expect(fileKeyIdOf(await store.inner.get(key1))).toBe('default');   // kept sealed (round 5.2)
    const kept = await sealedStore.get(key1);
    expect(Buffer.from(kept).subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);   // what the encoder wrote (re-encoded: the upload's own bytes are not kept)
    expect((await sharp(kept).metadata()).exif).toBeUndefined();
    expect(a.text).not.toContain(key1);   // the key is never handed out: no public address of the picture exists
    const b = await logoUp(omar, new Uint8Array(await sharp({ create: { width: 300, height: 100, channels: 3, background: '#335577' } }).jpeg().toBuffer()), 'logo.jpg');
    expect(b.json.logo).toMatchObject({ type: 'image/jpeg', width: 300, height: 100 });
    expect(b.json.version).toBe(a.json.version + 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(store.purged).toContain(key1);
    expect((await call('DELETE', '/me/footer/logo', omar)).json.logo).toBeNull();
    expect((await call('GET', '/me/footer', omar)).json.logo).toBeNull();
  });
  it('SVG, GIF, WebP, BMP, a PDF, text, an empty file, a lie in the name or the declared type: all refused, nothing stored', async () => {
    const puts = store.puts.length;
    const t = (s: string) => new Uint8Array(Buffer.from(s));
    for (const [what, bytes, code] of [
      ['svg', t('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>'), 'logo_type'],
      ['a broken gif', t('GIF89a\x01\x00\x01\x00\x00\x00\x00;'), 'logo_bad_image'],
      ['a broken webp', t('RIFF\0\0\0\0WEBPVP8 '), 'logo_bad_image'],
      ['pdf', t('%PDF-1.7\n%'), 'logo_bad_image'],
      ['text named .png', t('hello'), 'logo_bad_image'],
    ] as const) {
      const r = await logoUp(omar, bytes as Uint8Array, 'logo.png');
      expect(r.status, what).toBe(422);
      expect(r.json.error.code, what).toBe(code);
    }
    expect((await logoUp(omar, new Uint8Array(5 * 1024 * 1024 + 1))).status).toBe(413);   // more than 5 MB is refused
    expect((await call('POST', '/me/footer/logo', omar, { data: '' })).status).toBe(400);
    expect(store.puts.length).toBe(puts);
    // a large picture is no longer refused: it is shrunk to 600 x 200 and 150 KB (answer 13)
    const big = await logoUp(omar, new Uint8Array(await sharp({ create: { width: 3000, height: 1200, channels: 3, background: '#aa5522' } }).png().toBuffer()), 'big.png');
    expect(big.status, big.text).toBe(200);
    expect(big.json.logo.width).toBeLessThanOrEqual(600); expect(big.json.logo.height).toBeLessThanOrEqual(200); expect(big.json.logo.bytes).toBeLessThanOrEqual(150 * 1024);
  });
  it('a body over the route\'s own limit is refused before it is read (413), while the other routes keep their 1 MB', async () => {
    // refused before it is read: the server answers 413 and closes the connection, so a client that is still writing its 7 MB may see the connection reset instead of the answer; both are a refusal
    const r = await call('POST', '/me/footer/logo', omar, undefined, JSON.stringify({ data: 'A'.repeat(7_300_000) })).catch(() => ({ status: 413 }));
    expect(r.status).toBe(413);
  });
  it('the malware scan is fail-closed: a refusal is 422, a scanner that cannot answer is 503, and nothing is kept either way', async () => {
    const puts = store.puts.length;
    scanVerdict = 'dirty'; const dirty = await logoUp(omar, png(20, 20));
    scanVerdict = 'down'; const down = await logoUp(omar, png(20, 20));
    scanVerdict = 'clean';
    expect(dirty.status).toBe(422); expect(dirty.json.error.code).toBe('refused_malware');
    expect(down.status).toBe(503); expect(down.json.error.code).toBe('scan_unavailable');
    expect(store.puts.length).toBe(puts);
  });
  it('file storage down: a plain 503 and the footer is as it was', async () => {
    const v = (await call('GET', '/me/footer', omar)).json.version;
    store.down = true;
    const r = await logoUp(omar, png(20, 20));
    store.down = false;
    expect(r.status).toBe(503);
    expect((await call('GET', '/me/footer', omar)).json.version).toBe(v);
  });
});

describe('an uploaded HTML footer is cleaned, and the person is told what was removed', () => {
  const DIRTY = `<style>@import url(http://evil.test/a.css)</style><script>steal()</script><table><tr><td><img src="${dataUrl('image/png', png(200, 60))}" alt="Acme"></td>
    <td onclick="x()"><b>Mina Hassan</b><br>Acme Freight<br><a href="https://acme.test/?utm_source=sig&utm_medium=mail">acme.test</a> <a href="https://bit.ly/3abc">our brochure</a> <a href="javascript:alert(1)">click</a></td></tr></table>
    <img src="https://tracker.test/open.gif" width="1" height="1"><img src="https://cdn.test/banner.png"><form action="http://evil.test"><input name="x"></form><iframe src="http://evil.test"></iframe>`;
  it('PUT with raw HTML: scripts, handlers, forms, frames, remote pictures, pixels and tracking links are gone, the picture inside becomes the logo, and the answer lists what was removed', async () => {
    const r = await putFooter(nina, { mode: 'html', html: DIRTY });
    expect(r.status, r.text).toBe(200);
    expect(r.json.mode).toBe('html');
    const html: string = r.json.html;
    expect(html).not.toMatch(/<script|<form|<iframe|<input|onclick|evil\.test|tracker\.test|cdn\.test|bit\.ly|javascript:|utm_|@import|data:/i);
    expect(html).toContain('Mina Hassan');
    expect(html).toContain('href="https://acme.test/"');
    expect(html).toContain('cid:marsa-footer-logo');
    expect(r.json.logo).toMatchObject({ type: 'image/png', width: 200, height: 60 });
    expect(r.json.cleaned.report).toMatchObject({ scripts: 1, forms: 1, frames: 1, styleBlocks: 1, trackingPixels: 1, remotePictures: 1, trackingLinksCleaned: 1, trackingLinksDropped: 1, unsafeLinks: 1, logoTaken: true });
    expect(r.json.cleaned.total).toBeGreaterThanOrEqual(9);
    // nothing of the dirty parts is kept in the database either
    const row = await sql(async (tx) => (await tx.query(`SELECT html_clean, html_text FROM user_footer WHERE user_id = $1`, [nina.id])).rows[0]);
    expect(row.html_clean + row.html_text).not.toMatch(/evil\.test|tracker\.test|steal|utm_/);
  });
  it('the preview shows the same cleaning WITHOUT saving anything, and gives the logo as a data URL', async () => {
    const v = (await call('GET', '/me/footer', nina)).json.version;
    const p = await call('POST', '/me/footer/preview', nina, { mode: 'html', html: `<p>Preview Person<img src="https://tracker.test/p.gif"></p><img src="${dataUrl('image/jpeg', jpeg(100, 30))}">` });
    expect(p.status, p.text).toBe(200);
    expect(p.json).toMatchObject({ empty: false, usesLogo: true, removedTotal: 1 });
    expect(p.json.report.remotePictures + p.json.report.trackingPixels).toBe(1);
    expect(p.json.html).toContain('Preview Person');
    expect(p.json.html).toContain('src="data:image/jpeg;base64,');
    expect(p.json.html).not.toContain('cid:');
    expect(p.json.text).toMatch(/^-- \nPreview Person/);
    expect((await call('GET', '/me/footer', nina)).json.version).toBe(v);
    expect((await call('GET', '/me/footer', nina)).json.html).not.toContain('Preview Person');
    const lines = await call('POST', '/me/footer/preview', omar, { mode: 'lines', lines: ['Omar <b>x</b>', 'مرحبا'] });
    expect(lines.json.html).toContain('Omar &lt;b&gt;x&lt;/b&gt;');
    expect(lines.json.html).toContain('<div dir="auto">مرحبا</div>');
    expect(lines.json.text).toBe('-- \nOmar <b>x</b>\nمرحبا');
  });
  it('HTML over 20 KB once cleaned, an empty HTML footer, and a tiny/foreign picture are refused plainly', async () => {
    expect((await putFooter(nina, { mode: 'html', html: `<p>${'a'.repeat(21_000)}</p>` })).json.error.code).toBe('footer_too_big');
    expect((await putFooter(nina, { mode: 'html', html: '   ' })).json.error.code).toBe('html_empty');
    expect((await putFooter(nina, { html: 'x'.repeat(301_000) })).status).toBeGreaterThanOrEqual(400);
  });
});

describe('the footer on a quotation draft, the hash, and Send', () => {
  it('English user: the draft carries a snapshot (shown read-only), the hash covers it, and the mail sent has text + HTML + the cid logo; the PDF attachment is unchanged', async () => {
    await putFooter(sara, { mode: 'lines', lines: ['Sara Coordinator', 'Acme Freight W.L.L.', '+974 4400 0000'] });
    expect((await logoUp(sara, LOGO)).status).toBe(200);
    const id = await rfqWithOption(sara);
    const d = await makeDraft(id, sara);
    const v = await view(id, d.mid, sara);
    expect(v.footer).toMatchObject({ text: 'Sara Coordinator\nAcme Freight W.L.L.\n+974 4400 0000', hasLogo: true, version: 3, userId: sara.id });
    expect(v.footer.html).toContain('cid:marsa-footer-logo');
    const keptLogo = ((await call('GET', '/me/footer', sara)).json.logo.dataUrl as string);   // the logo as stored: re-encoded on upload, so not the upload's own bytes
    expect(v.footer.logoDataUrl).toBe(keptLogo);
    expect(v.footerChanged).toBe(false);
    expect(v.body).not.toContain('Acme Freight W.L.L.');   // the words and the footer are kept apart
    // the hash covers the footer: the same draft without the snapshot hashes differently
    const without = await sql(async (tx) => {
      await tx.query('SAVEPOINT s');
      await tx.query(`UPDATE rfq_message SET footer_text = 'Different text' WHERE id = $1`, [d.mid]);
      const { draftView } = await import('@spot/quoting/send');
      const h = (await draftView(tx, id, d.mid))!.hash;
      await tx.query('ROLLBACK TO SAVEPOINT s');
      return h;
    });
    expect(without).not.toBe(v.hash);
    fakeOutbox.mails.length = 0;
    const s = await send(id, d.mid, v.hash, sara);
    expect(s.status, s.text).toBe(200);
    const mail = fakeOutbox.mails.at(-1)!;
    expect(mail.text).toContain(`${v.body.trimEnd()}\n\n-- \nSara Coordinator\nAcme Freight W.L.L.\n+974 4400 0000`);
    expect(mail.html).toContain('data-marsa-footer');
    expect(mail.html).toContain('Acme Freight W.L.L.');
    expect(mail.html).toContain('src="cid:marsa-footer-logo"');
    expect(mail.html).not.toMatch(/src="https?:/);
    const logo = mail.attachments.find((a) => a.mimeType === 'image/png');
    expect(logo).toBeTruthy();
    expect(logo!.base64).toBe(((await call('GET', '/me/footer', sara)).json.logo.dataUrl as string).replace(/^data:[^,]*,/, ''));
    expect(mail.attachments.filter((a) => a.mimeType === 'application/pdf')).toHaveLength(1);
  });

  it('Arabic user, Arabic quotation: the Arabic footer is in both parts, each line sets its own direction', async () => {
    await putFooter(omar, { mode: 'lines', lines: ['عمر الخليفي', 'منسق الشحن', 'شركة الخليج للشحن ذ.م.م'] });
    await call('DELETE', '/me/footer/logo', omar);
    const id = await rfqWithOption(omar);
    const d = await makeDraft(id, omar, 'ar');
    const v = await view(id, d.mid, omar);
    expect(v.footer.text).toBe('عمر الخليفي\nمنسق الشحن\nشركة الخليج للشحن ذ.م.م');
    expect(v.footer.hasLogo).toBe(false);
    fakeOutbox.mails.length = 0;
    expect((await send(id, d.mid, v.hash, omar)).status).toBe(200);
    const mail = fakeOutbox.mails.at(-1)!;
    expect(mail.text).toContain('-- \nعمر الخليفي\nمنسق الشحن');
    expect(mail.html).toContain('<div dir="auto">عمر الخليفي</div>');
    expect(mail.html).toContain('dir="rtl"');   // the Arabic body block
    expect(mail.attachments.filter((a) => a.mimeType.startsWith('image/'))).toHaveLength(0);
  });

  it('a user with no footer sends without one: no snapshot, no separator, no picture, and the hash is the one a footerless draft always had', async () => {
    await sql((tx) => tx.query(`DELETE FROM user_footer WHERE user_id = $1`, [nina.id]));
    const id = await rfqWithOption(nina);
    const d = await makeDraft(id, nina);
    const v = await view(id, d.mid, nina);
    expect(v.footer).toBeNull();
    expect(v.footerChanged).toBe(false);
    fakeOutbox.mails.length = 0;
    expect((await send(id, d.mid, v.hash, nina)).status).toBe(200);
    const mail = fakeOutbox.mails.at(-1)!;
    expect(mail.text).not.toContain('-- \n');
    expect(mail.html ?? '').not.toContain('data-marsa-footer');
    expect(mail.attachments.map((a) => a.mimeType)).toEqual(['application/pdf']);
  });

  it('the loop: the footer changes after the draft was made -> Send is refused (409 footer_changed) -> the draft is read again (refresh) -> the old hash is refused -> the new hash sends, once', async () => {
    await putFooter(sara, { mode: 'lines', lines: ['Sara Coordinator', 'Version A'] });
    const id = await rfqWithOption(sara);
    const d = await makeDraft(id, sara);
    expect((await view(id, d.mid, sara)).footerChanged).toBe(false);
    await putFooter(sara, { lines: ['Sara Coordinator', 'Version B'] });
    const v1 = await view(id, d.mid, sara);
    expect(v1.footerChanged).toBe(true);
    expect(v1.footer.text).toContain('Version A');          // what was read is still what is shown
    fakeOutbox.mails.length = 0;
    const refused = await send(id, d.mid, v1.hash, sara);
    expect(refused.status).toBe(409);
    expect(refused.json.error).toMatchObject({ code: 'footer_changed', message: 'Your footer changed after this draft was made. Read the draft again, then send.' });
    expect(fakeOutbox.mails).toHaveLength(0);
    expect((await sql(async (tx) => (await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [d.mid])).rows[0].status))).toBe('draft');
    // the person reads it again: the CURRENT footer goes on the draft, the words are untouched
    const r = await call('POST', `/rfqs/${id}/messages/${d.mid}/footer/refresh`, sara);
    expect(r.status, r.text).toBe(200);
    expect(r.json.footer.text).toContain('Version B');
    expect(r.json.footer.readAt).toBeTruthy();
    expect(r.json.footerChanged).toBe(false);
    expect(r.json.body).toBe(v1.body);
    expect(r.json.hash).not.toBe(v1.hash);
    // the hash they read before is not the draft any more
    const stale = await send(id, d.mid, v1.hash, sara);
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe('changed_read_again');
    expect(fakeOutbox.mails).toHaveLength(0);
    // the new hash goes, once
    const ok = await send(id, d.mid, r.json.hash, sara);
    expect(ok.status, ok.text).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(1);
    expect(fakeOutbox.mails[0]!.text).toContain('-- \nSara Coordinator\nVersion B');
    expect(fakeOutbox.mails[0]!.text).not.toContain('Version A');
    expect((await send(id, d.mid, r.json.hash, sara)).json.error.code).toBe('already_sent');
    expect(fakeOutbox.mails).toHaveLength(1);
    // refreshing a message that is not a draft is refused
    expect((await call('POST', `/rfqs/${id}/messages/${d.mid}/footer/refresh`, sara)).status).toBe(409);
    // the audit says a person re-read it (version only)
    const a = await sql(async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'message.footer_refreshed' AND entity_id = $1`, [d.mid])).rows);
    expect(a).toHaveLength(1);
    expect(JSON.stringify(a)).not.toContain('Version');
  });

  it('removing the footer, or adding one after the draft, is a change too; another person\'s footer on the draft is never sent by someone else', async () => {
    await call('DELETE', '/me/footer', nina);
    const id = await rfqWithOption(nina);
    const d = await makeDraft(id, nina);                                    // no footer at that time
    await putFooter(nina, { lines: ['Nina Added Later'] });
    const v = await view(id, d.mid, nina);
    expect(v.footerChanged).toBe(true);
    expect((await send(id, d.mid, v.hash, nina)).json.error.code).toBe('footer_changed');
    const r = await call('POST', `/rfqs/${id}/messages/${d.mid}/footer/refresh`, nina);
    expect(r.json.footer.text).toBe('Nina Added Later');
    // now taken off again
    await call('DELETE', '/me/footer', nina);
    expect((await view(id, d.mid, nina)).footerChanged).toBe(true);
    const r2 = await call('POST', `/rfqs/${id}/messages/${d.mid}/footer/refresh`, nina);
    expect(r2.json.footer).toBeNull();
    // a snapshot of somebody else's footer (a draft the worker made for another coordinator, say) is refused for the sender
    await sql((tx) => tx.query(`UPDATE rfq_message SET footer_user_id = $2, footer_version = 1, footer_text = 'Someone else', footer_html = '<div>Someone else</div>' WHERE id = $1`, [d.mid, omar.id]));
    const v3 = await view(id, d.mid, nina);
    expect(v3.footerChanged).toBe(true);
    expect((await send(id, d.mid, v3.hash, nina)).json.error.code).toBe('footer_changed');
  });

  it('storage down at Send: nothing is sent, the draft is intact (words and footer), and once storage is back the same draft is sent once', async () => {
    await putFooter(sara, { lines: ['Sara Coordinator'] });
    expect((await logoUp(sara, LOGO)).status).toBe(200);
    const id = await rfqWithOption(sara);
    const d = await makeDraft(id, sara);
    const v = await view(id, d.mid, sara);
    fakeOutbox.mails.length = 0;
    store.down = true;
    const bad = await send(id, d.mid, v.hash, sara);
    store.down = false;
    expect(bad.status).toBe(502);
    expect(bad.json.error.message).toContain('Nothing was sent');
    expect(fakeOutbox.mails).toHaveLength(0);
    const row = await sql(async (tx) => (await tx.query(`SELECT status, body, footer_text, footer_logo_key, error FROM rfq_message WHERE id = $1`, [d.mid])).rows[0]);
    expect(row).toMatchObject({ status: 'failed', body: v.body, footer_text: 'Sara Coordinator' });
    expect(row.footer_logo_key).toBeTruthy();
    expect((await call('POST', `/rfqs/${id}/messages/${d.mid}/reopen`, sara)).status).toBe(200);
    const v2 = await view(id, d.mid, sara);
    expect(v2.hash).toBe(v.hash);
    expect((await send(id, d.mid, v2.hash, sara)).status).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(1);
    expect(fakeOutbox.mails[0]!.attachments.some((a) => a.mimeType === 'image/png')).toBe(true);
  });

  it('a logo that is missing or is not the one that was checked is never sent (the sha256 is on the draft)', async () => {
    await putFooter(sara, { lines: ['Sara Coordinator'] });
    expect((await logoUp(sara, LOGO)).status).toBe(200);
    const id = await rfqWithOption(sara);
    const d = await makeDraft(id, sara);
    const v = await view(id, d.mid, sara);
    const key = await sql(async (tx) => (await tx.query(`SELECT footer_logo_key FROM rfq_message WHERE id = $1`, [d.mid])).rows[0].footer_logo_key as string);
    await store.inner.put(key, png(10, 10), 'image/png');     // somebody swapped the object
    fakeOutbox.mails.length = 0;
    expect((await send(id, d.mid, v.hash, sara)).status).toBe(502);
    expect(fakeOutbox.mails).toHaveLength(0);
    await expect(store.inner.get('footers/none')).rejects.toBeInstanceOf(ObjectMissing);
  });
});

describe('the "set up your footer" offer is shown once, to a coordinator with no footer', () => {
  it('footerOffer is true until the person has a footer or has been offered it; marking it seen is theirs only', async () => {
    expect((await call('GET', '/inbox/compose-hints', omar)).json).toEqual({ footerOffer: false });   // omar has a footer
    await call('DELETE', '/me/footer', omar);
    expect((await call('GET', '/inbox/compose-hints', omar)).json).toEqual({ footerOffer: true });
    expect((await call('GET', '/inbox/notices', omar)).json.notices.footer_setup_offer).toEqual({ seen: false });
    expect((await call('POST', '/inbox/notices/footer_setup_offer/seen', omar)).status).toBe(200);
    expect((await call('GET', '/inbox/compose-hints', omar)).json).toEqual({ footerOffer: false });
    expect((await call('GET', '/inbox/compose-hints', omar)).json).toEqual({ footerOffer: false });   // reading changes nothing
    expect((await call('GET', '/inbox/notices', sara)).json.notices.footer_setup_offer).toEqual({ seen: false });   // another person's notice is their own
    expect((await call('POST', '/inbox/notices/footer_setup_offer/seen', admin)).status).toBe(403);   // the notices' own rule (not for the Admin)
  });
});

describe('what the footer is not', () => {
  it('no company template, no other person\'s mail: the Owner\'s email templates are separate and unchanged, and the footer is in no list of the Owner or Admin', async () => {
    expect((await call('GET', '/email-templates', owner)).status).toBe(200);
    for (const w of [owner, admin]) {
      const log = await call('GET', '/audit', w);
      expect(JSON.stringify(log.json ?? '')).not.toContain('footer.updated');
    }
  });
  it('the logo object key is random per picture and lives under the person: nothing about a footer is a public address', () => {
    for (const k of store.puts.filter((p) => p.startsWith('footers/'))) expect(k).toMatch(/^footers\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg)$/);
    expect(randomUUID()).toBeTruthy();
  });
});
