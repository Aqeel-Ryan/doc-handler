import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CARD_TEXT_MAX, ChannelError, challengeAnswer, e164, insideWindow, LINK_LABEL_MAX, LIST_BUTTON_MAX, LIST_MAX_ROWS, messageProblems, parseWebhook, ROW_DESCRIPTION_MAX, ROW_TITLE_MAX,
  putSimMedia, SimChannel, simAddress, simInbound, SimMedia, simMediaKey, toGraphPayload, validSignature, WhatsAppCloud, whatsAppConfigFromEnv,
  type ChatListRow, type SimMediaStore, type InboundContent, type InboundMessage, type MediaSource, type OutboundMessage,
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

describe('lists, links and card images (CH1)', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s:${i}`, title: `MRS-44${String(i).padStart(2, '0')}` }));
  const list: OutboundMessage = { type: 'list', text: 'Which shipment is this file for?', button: 'Pick a shipment', rows: [...rows(5), { id: 'later', title: 'File it later on the web' }] };
  const link: OutboundMessage = { type: 'link', text: 'MRS-4448 · 4 values to confirm on the packing list.', label: 'Confirm values', url: 'https://marsa.example/review/1' };
  const withRows = (r: ChatListRow[]): OutboundMessage => ({ type: 'list', text: 'x', button: 'Pick', rows: r });

  it('accepts a list of up to ten rows and a link within the limits', () => {
    expect(messageProblems(list)).toEqual([]);
    expect(messageProblems(withRows(rows(LIST_MAX_ROWS)))).toEqual([]);
    expect(messageProblems(withRows([{ id: 'a', title: 'x'.repeat(ROW_TITLE_MAX), description: 'd'.repeat(ROW_DESCRIPTION_MAX) }]))).toEqual([]);
    expect(messageProblems({ type: 'list', text: 'x', button: 'b'.repeat(LIST_BUTTON_MAX), rows: rows(1) })).toEqual([]);
    expect(messageProblems(link)).toEqual([]);
    expect(messageProblems({ type: 'link', text: 'x', label: 'l'.repeat(LINK_LABEL_MAX), url: 'http://localhost:3000/x' })).toEqual([]);
  });
  it('the limits are WhatsApp’s', () => {
    expect([LIST_MAX_ROWS, ROW_TITLE_MAX, ROW_DESCRIPTION_MAX, LIST_BUTTON_MAX, LINK_LABEL_MAX]).toEqual([10, 24, 72, 20, 20]);
  });
  it('refuses a list with no rows or more than ten', () => {
    expect(messageProblems(withRows([]))).toContain('a list has 1 to 10 rows');
    expect(messageProblems(withRows(rows(LIST_MAX_ROWS + 1)))).toContain('a list has 1 to 10 rows');
  });
  it('refuses a row title over 24, a description over 72, an empty title or id, and repeated ids', () => {
    expect(messageProblems(withRows([{ id: 'a', title: 'x'.repeat(ROW_TITLE_MAX + 1) }]))).not.toEqual([]);
    expect(messageProblems(withRows([{ id: 'a', title: 'x', description: 'd'.repeat(ROW_DESCRIPTION_MAX + 1) }]))).not.toEqual([]);
    expect(messageProblems(withRows([{ id: 'a', title: '  ' }]))).not.toEqual([]);
    expect(messageProblems(withRows([{ id: ' ', title: 'x' }]))).not.toEqual([]);
    expect(messageProblems(withRows([{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }]))).toContain('row ids must differ');
  });
  it('refuses a list button over 20 or empty, and a list with no text or text over 1024', () => {
    expect(messageProblems({ ...list, button: 'b'.repeat(LIST_BUTTON_MAX + 1) } as OutboundMessage)).not.toEqual([]);
    expect(messageProblems({ ...list, button: ' ' } as OutboundMessage)).not.toEqual([]);
    expect(messageProblems({ ...list, text: '' } as OutboundMessage)).toContain('a list needs text');
    expect(messageProblems({ ...list, text: 'x'.repeat(CARD_TEXT_MAX + 1) } as OutboundMessage)).not.toEqual([]);
  });
  it('refuses a link label over 20 or empty, a link with no text, and a URL that is not http or https', () => {
    expect(messageProblems({ ...link, label: 'l'.repeat(LINK_LABEL_MAX + 1) } as OutboundMessage)).not.toEqual([]);
    expect(messageProblems({ ...link, label: '' } as OutboundMessage)).not.toEqual([]);
    expect(messageProblems({ ...link, text: ' ' } as OutboundMessage)).toContain('a link needs text');
    for (const url of ['not a url', 'javascript:alert(1)', 'mailto:ops@example.com', '/relative/path', '']) {
      expect(messageProblems({ ...link, url } as OutboundMessage)).toContain('a link needs an http or https URL');
    }
  });
  it('a card may carry a PNG or JPEG image by object key, and nothing else', () => {
    const card: OutboundMessage = { type: 'card', text: 'MRS-4453 · Booking cut-off reads “09/10/2026 16:00”.', buttons: [{ id: 'a', title: 'Reading is right' }] };
    expect(messageProblems(card)).toEqual([]);
    expect(messageProblems({ ...card, image: { objectKey: 't/crops/1.png', mimeType: 'image/png' } })).toEqual([]);
    expect(messageProblems({ ...card, image: { objectKey: 't/crops/1.jpg', mimeType: 'image/jpeg' } })).toEqual([]);
    expect(messageProblems({ ...card, image: { objectKey: ' ', mimeType: 'image/png' } })).not.toEqual([]);
    expect(messageProblems({ ...card, image: { objectKey: 'k', mimeType: 'image/gif' as 'image/png' } })).not.toEqual([]);
  });
  it('the simulator refuses a list over the limits, and sends one within them', async () => {
    await expect(new SimChannel().send('sim:x', withRows(rows(11)))).rejects.toThrow(ChannelError);
    expect((await new SimChannel().send('sim:x', list)).providerMessageId).toMatch(/^sim:/);
  });
  it('a message that is not a reply has replyTo null', () => {
    const [m] = parseWebhook(webhook([{ from: '97455512345', id: 'wamid.9', timestamp: '1763000000', type: 'text', text: { body: '1' } }]));
    expect(m!.replyTo).toBeNull();
  });
  it('MediaSource and the file content type compile as the contract says', async () => {
    const media: MediaSource = { async fetch() { return { bytes: new Uint8Array([37, 80, 68, 70]), mimeType: 'application/pdf' }; } };
    const file: InboundContent = { type: 'file', mediaId: 'media1', filename: 'pl.pdf', mimeType: 'application/pdf', caption: 'MRS-4448' };
    const msg: InboundMessage = { kind: 'whatsapp', from: '+97455512345', providerMessageId: 'wamid.10', at: new Date(), replyTo: 'wamid.OUT', content: file };
    expect(msg.content.type).toBe('file');
    expect((await media.fetch('media1')).bytes.byteLength).toBe(4);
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

describe('simulator transport (CH3)', () => {
  const T1 = '11111111-1111-4111-8111-111111111111';
  const T2 = '22222222-2222-4222-8222-222222222222';
  const memStore = () => {
    const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
    const store: SimMediaStore = {
      async put(key, bytes, contentType) { objects.set(key, { bytes, contentType }); return { versionId: null }; },
      async get(key) { const o = objects.get(key); if (!o) throw new Error(`no object ${key}`); return o.bytes; },
    };
    return { store, objects };
  };
  const pdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);

  it('a forwarded file is stored under its company and comes back by id with its type', async () => {
    const { store, objects } = memStore();
    const content = await putSimMedia(store, T1, { bytes: pdf, filename: ' packing-list.pdf ', mimeType: 'application/pdf', caption: '  MRS-4448 ' });
    expect(content).toMatchObject({ type: 'file', filename: 'packing-list.pdf', mimeType: 'application/pdf', caption: 'MRS-4448' });
    expect(content.mediaId).toMatch(/^sim-media:[0-9a-f-]{36}$/);
    const key = simMediaKey(T1, content.mediaId);
    expect(key).toMatch(new RegExp(`^tenants/${T1}/chat-media/[0-9a-f-]{36}$`));
    expect(objects.get(key)).toEqual({ bytes: pdf, contentType: 'application/pdf' });
    expect(await new SimMedia(store, T1).fetch(content.mediaId)).toEqual({ bytes: pdf, mimeType: 'application/pdf' });
  });
  it('no caption, no name and no type stay null', async () => {
    const { store } = memStore();
    const content = await putSimMedia(store, T1, { bytes: pdf, filename: '', mimeType: null, caption: '   ' });
    expect(content).toMatchObject({ filename: null, mimeType: null, caption: null });
    expect((await new SimMedia(store, T1).fetch(content.mediaId)).mimeType).toBeNull();
  });
  it('another company’s media source cannot read the file', async () => {
    const { store } = memStore();
    const content = await putSimMedia(store, T1, { bytes: pdf, filename: 'a.pdf', mimeType: 'application/pdf', caption: null });
    await expect(new SimMedia(store, T2).fetch(content.mediaId)).rejects.toThrow();
  });
  it('refuses a media id that is not the simulator’s: a Meta id, a path, a key', async () => {
    const media = new SimMedia(memStore().store, T1);
    for (const id of ['1234567890', 'sim-media:../../other', `tenants/${T1}/chat-media/x`, 'sim-media:', `sim-media:${T2}/x`]) {
      await expect(media.fetch(id)).rejects.toThrow(ChannelError);
    }
    expect(() => simMediaKey('not-a-tenant', `sim-media:${T2}`)).toThrow(ChannelError);
  });
  it('a simulator message has the webhook’s shape, with replyTo passed through', () => {
    const at = new Date('2026-11-16T12:00:00Z');
    const m = simInbound(simAddress('u1'), { type: 'text', text: '1' }, 'sim:abc', at);
    expect(m).toMatchObject({ kind: 'whatsapp_sim', from: 'sim:u1', at, replyTo: 'sim:abc', content: { type: 'text', text: '1' } });
    expect(m.providerMessageId).toMatch(/^sim:[0-9a-f-]{36}$/);
    expect(simInbound('sim:u1', { type: 'text', text: '1' }, null, at).providerMessageId).not.toBe(m.providerMessageId);
    const [w] = parseWebhook(webhook([{ from: '97455512345', id: 'wamid.1', timestamp: '1763000000', type: 'text', text: { body: '1' } }]));
    expect(Object.keys(m).sort()).toEqual(Object.keys(w!).sort());
  });
});
