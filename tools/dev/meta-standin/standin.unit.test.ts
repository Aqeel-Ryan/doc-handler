// The Meta stand-in itself (round 4.5): test-only and never in a production build; it checks what Meta checks (the token, the template, its parameters and header, the 24-hour window), signs every webhook
// with the line's app secret, makes the webhook handshake, and lists templates in pages. Local only: no Meta.
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMetaStandin, type MetaStandin } from './server.ts';
import { standin } from './client.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const LINE = { phoneNumberId: '5550201', wabaId: '6660201', token: 'standin-token-0123456789abcdef', appSecret: 'standinappsecret0201' };
let s: MetaStandin, hook: http.Server, hookUrl = '';
const got: Array<{ body: any; sigOk: boolean }> = [];
const graph = (p: string, init: RequestInit = {}, token = LINE.token) => fetch(`${s.graph}/${p}`, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });
const msg = (body: Record<string, unknown>) => graph(`${LINE.phoneNumberId}/messages`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...body }) });

beforeAll(async () => {
  // a webhook receiver that checks the signature like MARSA does, and answers the handshake
  hook = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    if (req.method === 'GET') { res.end(u.searchParams.get('hub.verify_token') === 'verify-0201' ? u.searchParams.get('hub.challenge') : 'no'); return; }
    const parts: Buffer[] = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(parts);
      const want = `sha256=${createHmac('sha256', LINE.appSecret).update(raw).digest('hex')}`;
      got.push({ body: JSON.parse(raw.toString()), sigOk: req.headers['x-hub-signature-256'] === want });
      res.end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r));
  hookUrl = `http://127.0.0.1:${(hook.address() as AddressInfo).port}/webhooks/whatsapp/key`;
  s = await startMetaStandin();
});
afterAll(async () => { await s.close(); hook.close(); });

describe('test-only', () => {
  it('refuses to start when NODE_ENV=production', async () => {
    await expect(startMetaStandin({ env: { NODE_ENV: 'production' } as NodeJS.ProcessEnv })).rejects.toThrow(/refused when NODE_ENV=production/);
  });
  it('no product file imports it: nothing under apps/*/src or packages/*/src names meta-standin', () => {
    const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', '.next'].includes(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs)$/.test(e.name) && /(from\s+|import\()\s*['"][^'"]*meta-standin/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p)); } };
    for (const top of ['apps', 'packages']) for (const pkg of fs.readdirSync(path.join(root, top))) { const src = path.join(root, top, pkg, 'src'); if (fs.existsSync(src)) walk(src); }
    for (const pkg of fs.readdirSync(path.join(root, 'apps'))) for (const d of ['app', 'components', 'lib']) { const p = path.join(root, 'apps', pkg, d); if (fs.existsSync(p)) walk(p); }
    expect(hits).toEqual([]);
  });
});

describe('the Graph API as Meta answers it', () => {
  it('a line: the handshake is made with the verify token; a wrong token is 401 code 190', async () => {
    const r = await standin(s.url).line({ ...LINE, webhookUrl: hookUrl, verifyToken: 'verify-0201' });
    expect(r.handshake).toBe('ok');
    expect((await standin(s.url).line({ ...LINE, webhookUrl: hookUrl, verifyToken: 'other-verify' })).handshake).toMatch(/failed/);
    await standin(s.url).line({ ...LINE, webhookUrl: hookUrl, verifyToken: 'verify-0201' });
    const bad = await graph(`${LINE.phoneNumberId}`, {}, 'not-the-token');
    expect(bad.status).toBe(401);
    expect((await bad.json()).error.code).toBe(190);
    expect(await (await graph(`${LINE.phoneNumberId}?fields=quality_rating`)).json()).toMatchObject({ quality_rating: 'GREEN', messaging_limit_tier: 'TIER_250' });
  });
  it('templates: unknown, not approved, paused; parameter count; the document header; quick replies by index', async () => {
    const st = standin(s.url);
    got.length = 0;
    await st.templates({ wabaId: LINE.wabaId, name: 'spot_need_details', body: 'About your request {{1}}: we need a few details to quote. Please reply here.', status: 'PENDING' });
    await st.templates({ wabaId: LINE.wabaId, name: 'spot_quotation_attached', body: 'Quotation {{1}} from {{2}} is attached.', header: 'DOCUMENT', buttons: ['Accept', 'Ask a question'], status: 'APPROVED' });
    const t = (name: string, components: unknown[]) => msg({ to: '97455500201', type: 'template', template: { name, language: { code: 'en' }, components } });
    expect((await (await t('spot_nothing', [])).json()).error.code).toBe(132001);
    expect((await (await t('spot_need_details', [{ type: 'body', parameters: [{ type: 'text', text: 'RFQ-1' }] }])).json()).error.code).toBe(132001);   // pending
    await st.templates({ wabaId: LINE.wabaId, name: 'spot_need_details', status: 'PAUSED' });
    expect((await (await t('spot_need_details', [{ type: 'body', parameters: [{ type: 'text', text: 'RFQ-1' }] }])).json()).error.code).toBe(132015);
    expect((await (await t('spot_quotation_attached', [{ type: 'body', parameters: [{ type: 'text', text: 'RFQ-1' }] }])).json()).error.code).toBe(132000);
    const two = [{ type: 'body', parameters: [{ type: 'text', text: 'RFQ-1' }, { type: 'text', text: 'Gulf Example Freight LLC' }] }];
    expect((await (await t('spot_quotation_attached', two)).json()).error.code).toBe(132012);   // no document header
    const form = new FormData();
    form.set('messaging_product', 'whatsapp'); form.set('type', 'application/pdf'); form.set('file', new Blob([new TextEncoder().encode('%PDF-1.4 x')], { type: 'application/pdf' }), 'RFQ-1.pdf');
    const up = await (await fetch(`${s.graph}/${LINE.phoneNumberId}/media`, { method: 'POST', headers: { authorization: `Bearer ${LINE.token}` }, body: form })).json();
    expect(up.id).toMatch(/^\d+$/);
    const ok = await t('spot_quotation_attached', [{ type: 'header', parameters: [{ type: 'document', document: { id: up.id, filename: 'RFQ-1.pdf' } }] }, ...two,
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'quote:a:1:b:accept' }] }, { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'quote:a:1:b:ask' }] }]);
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.messages[0].id).toMatch(/^wamid\./);
    const sent = (await st.outbox({ to: '97455500201' })).at(-1)!;
    expect(sent.template).toMatchObject({ name: 'spot_quotation_attached', params: ['RFQ-1', 'Gulf Example Freight LLC'], payloads: ['quote:a:1:b:accept', 'quote:a:1:b:ask'], category: 'UTILITY' });
    expect(sent.document?.filename).toBe('RFQ-1.pdf');
    expect(sent.text).toBe('Quotation RFQ-1 from Gulf Example Freight LLC is attached.');
    // each change was sent as Meta's webhook, signed
    expect(got.map((g) => g.body.entry[0].changes[0].field)).toEqual(['message_template_status_update', 'message_template_status_update', 'message_template_status_update']);
    expect(got.every((g) => g.sigOk)).toBe(true);
  });
  it('a session message outside the 24-hour window is accepted, then fails by a signed status webhook (131047); inside it, it goes', async () => {
    got.length = 0;
    const r = await msg({ to: '97455500202', type: 'text', text: { body: 'Hello' } });
    expect(r.status).toBe(200);
    const id = (await r.json()).messages[0].id;
    await new Promise((x) => setTimeout(x, 400));
    const st = got.find((g) => g.body.entry[0].changes[0].value.statuses?.[0]?.id === id)!;
    expect(st.sigOk).toBe(true);
    expect(st.body.entry[0].changes[0].value.statuses[0]).toMatchObject({ status: 'failed', errors: [{ code: 131047 }] });
    await standin(s.url).inbound({ phoneNumberId: LINE.phoneNumberId, from: '97455500202', text: 'hi' });
    got.length = 0;
    const ok = await msg({ to: '97455500202', type: 'interactive', interactive: { type: 'button', body: { text: 'Pick' }, action: { buttons: [{ type: 'reply', reply: { id: 'a', title: 'Accept' } }] } } });
    expect(ok.status).toBe(200);
    await new Promise((x) => setTimeout(x, 300));
    expect(got).toHaveLength(0);
    // a reply button title over 20 characters, or four buttons: refused
    expect((await (await msg({ to: '97455500202', type: 'interactive', interactive: { type: 'button', body: { text: 'x' }, action: { buttons: [{ type: 'reply', reply: { id: 'a', title: 'A title that is far too long' } }] } } })).json()).error.code).toBe(131009);
  });
  it('the template list comes in pages', async () => {
    const st = standin(s.url);
    await st.templates(Array.from({ length: 5 }, (_, i) => ({ wabaId: LINE.wabaId, name: `spot_page_${i}`, body: 'x {{1}} y', status: 'APPROVED' as const, notify: false })));
    const p1 = await (await graph(`${LINE.wabaId}/message_templates?limit=3`)).json();
    expect(p1.data).toHaveLength(3);
    expect(p1.paging.next).toBeTruthy();
    const p2 = await (await graph(`${LINE.wabaId}/message_templates?limit=3&after=${p1.paging.cursors.after}`)).json();
    expect(p2.data.length).toBeGreaterThan(0);
    expect(new Set([...p1.data, ...p2.data].map((t: { name: string }) => t.name)).size).toBe(p1.data.length + p2.data.length);
  });
});
