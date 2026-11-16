import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ChannelError, challengeAnswer, e164, insideWindow, messageProblems, parseWebhook, SimChannel, toGraphPayload, validSignature, WhatsAppCloud, whatsAppConfigFromEnv,
} from '../src/index.ts';

const sign = (body: string, secret: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

const webhook = (messages: unknown[]) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '123' }, messages } }] }],
});

describe('webhook signature (X-Hub-Signature-256)', () => {
  const body = JSON.stringify(webhook([]));
  it('accepts Meta’s HMAC of the raw body', () => expect(validSignature(Buffer.from(body), sign(body, 's3cret'), 's3cret')).toBe(true));
  it('refuses another secret, another body, a missing or malformed header', () => {
    expect(validSignature(body, sign(body, 'other'), 's3cret')).toBe(false);
    expect(validSignature(`${body} `, sign(body, 's3cret'), 's3cret')).toBe(false);
    expect(validSignature(body, undefined, 's3cret')).toBe(false);
    expect(validSignature(body, 'sha256=abc', 's3cret')).toBe(false);
    expect(validSignature(body, sign(body, 's3cret').replace('sha256=', 'sha1='), 's3cret')).toBe(false);
  });
});

describe('webhook verification (GET)', () => {
  it('echoes the challenge only for our verify token', () => {
    expect(challengeAnswer({ 'hub.mode': 'subscribe', 'hub.verify_token': 'tok', 'hub.challenge': '42' }, 'tok')).toBe('42');
    expect(challengeAnswer({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '42' }, 'tok')).toBeNull();
    expect(challengeAnswer({ 'hub.mode': 'unsubscribe', 'hub.verify_token': 'tok', 'hub.challenge': '42' }, 'tok')).toBeNull();
  });
});

describe('parseWebhook', () => {
  it('normalises a reply-button tap, a text, a template quick reply and a voice note', () => {
    const msgs = parseWebhook(webhook([
      { from: '97455512345', id: 'wamid.1', timestamp: '1763000000', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'd:x:call', title: 'I’ll call them' } } },
      { from: '97455512345', id: 'wamid.2', timestamp: '1763000001', type: 'text', text: { body: '2' } },
      { from: '97455512345', id: 'wamid.3', timestamp: '1763000002', type: 'button', button: { payload: 'show', text: 'Show me' } },
      { from: '97455512345', id: 'wamid.4', timestamp: '1763000003', type: 'audio', audio: { id: 'media1', mime_type: 'audio/ogg' } },
      { from: '97455512345', id: 'wamid.5', timestamp: '1763000004', type: 'sticker', sticker: {} },
    ]));
    expect(msgs.map((m) => [m.from, m.providerMessageId, m.content.type])).toEqual([
      ['+97455512345', 'wamid.1', 'button'], ['+97455512345', 'wamid.2', 'text'], ['+97455512345', 'wamid.3', 'button'],
      ['+97455512345', 'wamid.4', 'audio'], ['+97455512345', 'wamid.5', 'other'],
    ]);
    expect(msgs[0]!.content).toEqual({ type: 'button', id: 'd:x:call', title: 'I’ll call them' });
    expect(msgs[0]!.at.toISOString()).toBe(new Date(1763000000 * 1000).toISOString());
  });
  it('skips statuses, other objects and malformed messages', () => {
    expect(parseWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.1', status: 'read' }] } }] }] })).toEqual([]);
    expect(parseWebhook({ object: 'page', entry: [] })).toEqual([]);
    expect(parseWebhook(webhook([{ id: 'no-from', type: 'text', text: { body: 'x' } }, { from: '12', id: 'short', type: 'text', text: { body: 'x' } }]))).toEqual([]);
    expect(parseWebhook(null)).toEqual([]);
  });
});

describe('messages within WhatsApp’s limits', () => {
  const card = { type: 'card' as const, text: 'MRS-4448 · Gross weight differs.', buttons: [{ id: 'a', title: 'Check and send' }, { id: 'b', title: 'I’ll call them' }] };
  it('a card becomes interactive reply buttons; a text keeps link previews', () => {
    expect(toGraphPayload('+97455512345', card)).toMatchObject({
      messaging_product: 'whatsapp', to: '97455512345', type: 'interactive',
      interactive: { type: 'button', body: { text: card.text }, action: { buttons: [{ type: 'reply', reply: { id: 'a', title: 'Check and send' } }, { type: 'reply', reply: { id: 'b' } }] } },
    });
    expect(toGraphPayload('+97455512345', { type: 'text', text: 'hi' })).toMatchObject({ type: 'text', text: { body: 'hi', preview_url: true } });
    expect(toGraphPayload('+97455512345', { type: 'template', name: 'decisions_waiting', language: 'en', params: ['2'] }))
      .toMatchObject({ type: 'template', template: { name: 'decisions_waiting', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: '2' }] }] } });
  });
  it('refuses more than three buttons, a title over 20 characters, or repeated ids', () => {
    expect(messageProblems({ ...card, buttons: [1, 2, 3, 4].map((i) => ({ id: String(i), title: 'x' })) })).not.toEqual([]);
    expect(messageProblems({ ...card, buttons: [{ id: 'a', title: 'A label far too long here' }] })).not.toEqual([]);
    expect(messageProblems({ ...card, buttons: [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }] })).not.toEqual([]);
    expect(() => toGraphPayload('+97455512345', { ...card, buttons: [] })).toThrow(ChannelError);
  });
  it('the simulator applies the same limits', async () => {
    await expect(new SimChannel().send('sim:x', { ...card, buttons: [] })).rejects.toThrow(ChannelError);
    expect((await new SimChannel().send('sim:x', card)).providerMessageId).toMatch(/^sim:/);
  });
});

describe('WhatsAppCloud adapter', () => {
  it('posts to /{version}/{phone id}/messages with the token and returns the wamid', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.OUT' }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const ch = new WhatsAppCloud({ phoneNumberId: '123', accessToken: 'TOKEN', graphVersion: 'v23.0', fetch: fake });
    expect(await ch.send('+97455512345', { type: 'text', text: 'hi' })).toEqual({ providerMessageId: 'wamid.OUT' });
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v23.0/123/messages');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer TOKEN');
  });
  it('turns a Graph error into a ChannelError with Meta’s message and code', async () => {
    const fake = (async () => new Response(JSON.stringify({ error: { message: 'Re-engagement message', code: 131047 } }), { status: 400 })) as unknown as typeof fetch;
    const ch = new WhatsAppCloud({ phoneNumberId: '123', accessToken: 'T', graphVersion: 'v23.0', fetch: fake });
    await expect(ch.send('+97455512345', { type: 'text', text: 'hi' })).rejects.toMatchObject({ message: 'Re-engagement message', status: 400, providerCode: 131047 });
  });
});

describe('helpers', () => {
  it('e164 accepts what people and Meta write, and nothing else', () => {
    expect(e164('+974 5551 2345')).toBe('+97455512345');
    expect(e164('97455512345')).toBe('+97455512345');
    expect(e164('0123')).toBeNull();
    expect(e164('call me')).toBeNull();
  });
  it('the 24-hour window', () => {
    const now = new Date('2026-11-16T12:00:00Z');
    expect(insideWindow(new Date('2026-11-16T00:00:00Z'), now)).toBe(true);
    expect(insideWindow(new Date('2026-11-15T11:59:00Z'), now)).toBe(false);
    expect(insideWindow(null, now)).toBe(false);
  });
  it('config is null until every required setting is present', () => {
    expect(whatsAppConfigFromEnv({})).toBeNull();
    const env = { WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_APP_SECRET: 's', WHATSAPP_VERIFY_TOKEN: 'v' };
    expect(whatsAppConfigFromEnv(env)).toMatchObject({ phoneNumberId: '1', graphVersion: 'v23.0', template: null });
    expect(whatsAppConfigFromEnv({ ...env, WHATSAPP_TEMPLATE_NAME: 'decisions_waiting' })?.template).toEqual({ name: 'decisions_waiting', language: 'en' });
  });
});
