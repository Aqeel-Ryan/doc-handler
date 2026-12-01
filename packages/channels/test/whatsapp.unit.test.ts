import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalGate } from '@marsa/kernel';
import { payloadFor, validSignature, waConfig, waTemplate, whatsAppFromEnv, WhatsAppAdapter, type HttpResponse, type HttpTransport } from '../src/index.ts';
import { memoryStore } from './telegram.unit.test.ts';

const cfg = { phoneNumberId: 'PN', token: 'tok', verifyToken: 'verify-me', appSecret: 's3cret', version: 'v21.0' };
const secret = 's3cret';
const body = Buffer.from('{"a":1}');
const sign = (b: Buffer, s = secret) => `sha256=${createHmac('sha256', s).update(b).digest('hex')}`;
function fake() {
  const calls: Array<{ url: string; body?: string }> = [];
  const t: HttpTransport = { async request(url, init) { calls.push({ url, body: init?.body }); const r: HttpResponse = { status: 200, ok: true, json: async () => ({ messages: [{ id: 'wamid.OUT' }] }), text: async () => '', bytes: async () => new Uint8Array() }; return r; } };
  return { t, calls };
}

describe('WhatsApp: the signature and the handshake', () => {
  it('accepts only a body signed with the app secret', () => {
    expect(validSignature(body, sign(body), secret)).toBe(true);
    expect(validSignature(body, sign(body, 'other'), secret)).toBe(false);
    expect(validSignature(Buffer.from('{"a":2}'), sign(body), secret)).toBe(false);
    expect(validSignature(body, undefined, secret)).toBe(false);
    expect(validSignature(undefined, sign(body), secret)).toBe(false);
    expect(validSignature(body, 'sha256=zz', secret)).toBe(false);
  });
  it('verify() rejects a bad or missing signature and accepts a good one', () => {
    const a = new WhatsAppAdapter(cfg, fake().t);
    expect(a.verify({ headers: { 'x-hub-signature-256': sign(body) }, query: {}, rawBody: body, body: {} }).ok).toBe(true);
    const bad = a.verify({ headers: { 'x-hub-signature-256': sign(body, 'wrong') }, query: {}, rawBody: body, body: {} });
    expect(bad).toEqual({ ok: false, status: 401, reason: 'Bad signature' });
    expect(a.verify({ headers: {}, query: {}, rawBody: body, body: {} }).ok).toBe(false);
  });
  it('echoes the challenge only for our verify token', () => {
    const a = new WhatsAppAdapter(cfg, fake().t);
    expect(a.handshake({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '12345' })).toEqual({ status: 200, body: '12345' });
    expect(a.handshake({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '12345' }).status).toBe(403);
    expect(a.handshake({ 'hub.mode': 'subscribe', 'hub.challenge': '1' }).status).toBe(403);
  });
  it('is off, with a clear log line, unless all four settings are there', () => {
    expect(waConfig({ WA_TOKEN: 't' } as NodeJS.ProcessEnv)).toBeNull();
    expect(waConfig({ WA_PHONE_NUMBER_ID: 'p', WA_TOKEN: 't', WA_VERIFY_TOKEN: 'v', WA_APP_SECRET: 's' } as NodeJS.ProcessEnv)).toMatchObject({ phoneNumberId: 'p', version: 'v21.0' });
    const log = vi.fn();
    expect(whatsAppFromEnv({}, undefined, log)).toBeNull();
    expect(log.mock.calls[0]![0]).toMatch(/^whatsapp: disabled/);
  });
});

describe('WhatsApp: reading a webhook body', () => {
  const a = new WhatsAppAdapter(cfg, fake().t);
  const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'PN' }, statuses: [{ id: 'x' }], messages: [
    { id: 'w1', from: '97450000001', timestamp: '1763560000', type: 'text', text: { body: 'hi' } },
    { id: 'w2', from: '97450000001', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'jobs', title: 'My jobs' } } },
    { id: 'w3', from: '97450000001', type: 'image', image: { id: 'MEDIA-1', mime_type: 'image/jpeg', caption: 'for MRS-4448' } },
    { id: 'w4', from: '97450000001', type: 'document', document: { id: 'MEDIA-2', filename: 'pl.pdf', mime_type: 'application/pdf' } },
    { id: 'w5', from: '97450000001', type: 'reaction' },
    { id: 'w6', from: 'not-a-number', type: 'text', text: { body: 'x' } },
  ] } }] }] };
  it('reads text, taps and files; skips receipts, reactions and bad senders', () => {
    const m = a.parse(payload);
    expect(m.map((x) => x.providerMessageId)).toEqual(['w1', 'w2', 'w3', 'w4']);
    expect(m[0]).toMatchObject({ kind: 'whatsapp', from: '+97450000001', replyTo: '97450000001', text: 'hi', at: new Date(1763560000 * 1000) });
    expect(m[1]).toMatchObject({ buttonId: 'jobs' });
    expect(m[2]).toMatchObject({ caption: 'for MRS-4448', files: [{ mediaId: 'MEDIA-1', mimeType: 'image/jpeg' }] });
    expect(m[3]!.files).toEqual([{ mediaId: 'MEDIA-2', filename: 'pl.pdf', mimeType: 'application/pdf' }]);
  });
  it('reads a list choice, and ignores a message to another number', () => {
    const list = { entry: [{ changes: [{ value: { messages: [{ id: 'w9', from: '97450000001', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'status', title: '1. Status' } } }] } }] }] };
    expect(a.parse(list)[0]).toMatchObject({ buttonId: 'status' });
    const other = { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'OTHER' }, messages: [{ id: 'z', from: '97450000001', type: 'text', text: { body: 'x' } }] } }] }] };
    expect(a.parse(other)).toEqual([]);
    expect(a.parse(null)).toEqual([]);
    expect(a.parse({ entry: 'x' })).toEqual([]);
  });
});

describe('WhatsApp: what is sent', () => {
  it('reply buttons: at most 3, titles within 20 characters', () => {
    const p = payloadFor('1', { kind: 'buttons', text: 'x', buttons: ['a', 'b', 'c', 'd'].map((id) => ({ id, title: 'A very long button title indeed' })) }) as any;
    expect(p.interactive.action.buttons).toHaveLength(3);
    expect(p.interactive.action.buttons[0].reply.title.length).toBeLessThanOrEqual(20);
  });
  it('a list: at most 10 rows, titles within 24 characters', () => {
    const p = payloadFor('1', { kind: 'list', text: 'x', button: 'Open shipments', rows: Array.from({ length: 12 }, (_, i) => ({ id: `status:${i}`, title: 'JOB-2026-0004 with a long name', description: 'd' })) }) as any;
    expect(p.interactive.action.sections[0].rows).toHaveLength(10);
    expect(p.interactive.action.sections[0].rows[0].title.length).toBeLessThanOrEqual(24);
  });
  it('a link button needs a public https address; otherwise the link goes in the text', () => {
    const l = (url: string) => payloadFor('1', { kind: 'link', text: 'The shipment on the web.', label: 'Open shipment', url }) as any;
    expect(l('https://app.marsa.example/shipments/1').interactive.action.name).toBe('cta_url');
    for (const u of ['http://localhost:3000/shipments/1', 'http://app.example/x', 'https://marsa.local/x']) { const p = l(u); expect(p.type).toBe('text'); expect(p.text.body).toContain(u); }
  });
  it('a template carries its name, language and parameters', () => {
    const p = payloadFor('1', { kind: 'template', name: 'marsa_update', language: 'en', params: ['2 shipments need you'] }) as any;
    expect(p).toMatchObject({ type: 'template', template: { name: 'marsa_update', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: '2 shipments need you' }] }] } });
    expect(waTemplate({ WA_TEMPLATE_NAME: 'marsa_update', WA_TEMPLATE_LANG: 'ar' } as NodeJS.ProcessEnv)).toEqual({ name: 'marsa_update', language: 'ar' });
    expect(waTemplate({} as NodeJS.ProcessEnv)).toBeNull();
  });
  it('sends to the number without the plus, and reports the provider id', async () => {
    const { t, calls } = fake();
    const r = await new WhatsAppAdapter(cfg, t).send('+97450000001', { kind: 'text', text: 'hi' }, { audience: 'person' });
    expect(r).toEqual({ ok: true, providerMessageId: 'wamid.OUT' });
    expect(JSON.parse(calls[0]!.body!).to).toBe('97450000001');
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v21.0/PN/messages');
  });
});

describe('WhatsApp: an outside party needs an approval', () => {
  const gate = (kind: 'whatsapp_external' | 'email') => new ApprovalGate(memoryStore()).approveAndConsume({ kind, subjectType: 'x', subjectId: '1', contentHash: 'a'.repeat(64), actor: 'user:11111111-1111-1111-1111-111111111111' });
  it('without a grant, or with a forged one, nothing is sent', async () => {
    const { t, calls } = fake();
    const a = new WhatsAppAdapter(cfg, t);
    expect((await a.send('+97450000009', { kind: 'text', text: 'x' }, { audience: 'external', grant: undefined as never })).ok).toBe(false);
    expect((await a.send('+97450000009', { kind: 'text', text: 'x' }, { audience: 'external', grant: { kind: 'whatsapp_external', approvedBy: 'user:x' } as never })).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
  it('a grant for another kind of action is refused; a whatsapp_external grant is accepted', async () => {
    const { t, calls } = fake();
    const a = new WhatsAppAdapter(cfg, t);
    expect((await a.send('+97450000009', { kind: 'text', text: 'x' }, { audience: 'external', grant: await gate('email') })).ok).toBe(false);
    expect(calls).toHaveLength(0);
    expect((await a.send('+97450000009', { kind: 'template', name: 'quote_followup', language: 'en', params: ['MRS-1'] }, { audience: 'external', grant: await gate('whatsapp_external') })).ok).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
