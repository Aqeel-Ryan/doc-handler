import { describe, expect, it } from 'vitest';
import {
  CALLBACK_DATA_MAX_BYTES, ChannelError, TelegramBot, callbackProviderId, messageProviderId, packButtonId, publicHttpsUrl, telegramConfigFromEnv, toTelegramRequest, unpackButtonId,
} from '../src/index.ts';

// TELEGRAM T3: every message type produces the exact request; packing round-trips; nothing reaches the network.

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const CHAT = '123456789';
const TOKEN = '123456:SECRET-token-value-that-must-never-leak';

describe('button data packing', () => {
  const ids = [`d:${U1}:accept`, `d:${U2}:t_certificate_of_origin`, `intake:batch:${U1}:${U2}`, `intake:batch:${U1}:later`, `snap:${U2}:open`, `snap:${U2}:review`, 'plain'];

  it('round-trips every id format the chat builds', () => {
    for (const id of ids) expect(unpackButtonId(packButtonId(id)), id).toBe(id);
  });

  it('packs a UUID to ~ plus 22 characters (23)', () => {
    expect(packButtonId(`d:${U1}:accept`)).toMatch(/^d:~[A-Za-z0-9_-]{22}:accept$/);
  });

  it('the longest id (the intake row) packs to 60 bytes, within 64', () => {
    expect(Buffer.byteLength(packButtonId(`intake:batch:${U1}:${U2}`))).toBe(60);
  });

  it('a card button is 26 bytes plus its option id, so option ids stay at 38 characters or fewer', () => {
    expect(Buffer.byteLength(packButtonId(`d:${U1}:${'a'.repeat(38)}`))).toBe(CALLBACK_DATA_MAX_BYTES);
    expect(() => packButtonId(`d:${U1}:${'a'.repeat(39)}`)).toThrow(/packs to 65 bytes/);
  });

  it('refuses a tilde in an id: it would not unpack to the same id', () => {
    expect(() => packButtonId('a~b')).toThrow(ChannelError);
  });

  it('provider ids are unique across chats and for taps', () => {
    expect(messageProviderId(CHAT, 7)).toBe('123456789:7');
    expect(messageProviderId('987', 7)).not.toBe(messageProviderId(CHAT, 7));
    expect(callbackProviderId('4382')).toBe('cb:4382');
  });
});

describe('toTelegramRequest', () => {
  const kb = (r: { params: Record<string, unknown> }) => (r.params.reply_markup as { inline_keyboard: unknown[][] }).inline_keyboard;

  it('text: plain text, no parse_mode, no preview', () => {
    expect(toTelegramRequest(CHAT, { type: 'text', text: 'Hello <b>x</b>' })).toEqual({
      method: 'sendMessage', params: { chat_id: CHAT, text: 'Hello <b>x</b>', link_preview_options: { is_disabled: true } },
    });
  });

  it('card: one inline button per row, ids packed', () => {
    const r = toTelegramRequest(CHAT, { type: 'card', text: 'Q?', buttons: [{ id: `d:${U1}:accept`, title: 'Accept' }, { id: `d:${U1}:later`, title: 'Not now' }] });
    expect(r.method).toBe('sendMessage');
    expect(r.params.parse_mode).toBeUndefined();
    expect(kb(r)).toEqual([[{ text: 'Accept', callback_data: packButtonId(`d:${U1}:accept`) }], [{ text: 'Not now', callback_data: packButtonId(`d:${U1}:later`) }]]);
  });

  it('card with a picture: sendPhoto with the caption and the keyboard in one message', () => {
    const r = toTelegramRequest(CHAT, { type: 'card', text: 'Check this reading', buttons: [{ id: `d:${U1}:right`, title: 'Reading is right' }], image: { objectKey: 'k/crop.png', mimeType: 'image/png' } });
    expect(r.method).toBe('sendPhoto');
    expect(r.photo).toEqual({ objectKey: 'k/crop.png', mimeType: 'image/png' });
    expect(r.params.caption).toBe('Check this reading');
    expect(kb(r)).toHaveLength(1);
  });

  it('list: one button per row, a description joins the title', () => {
    const r = toTelegramRequest(CHAT, { type: 'list', text: 'Which shipment?', button: 'Pick', rows: [
      { id: `intake:batch:${U1}:${U2}`, title: 'MRS-4448', description: 'Gulf Trading' }, { id: `intake:batch:${U1}:later`, title: 'File it later' }] });
    expect(kb(r)).toEqual([
      [{ text: 'MRS-4448 · Gulf Trading', callback_data: packButtonId(`intake:batch:${U1}:${U2}`) }],
      [{ text: 'File it later', callback_data: packButtonId(`intake:batch:${U1}:later`) }]]);
  });

  it('link: a public https address is a URL button; a local one goes into the text', () => {
    const pub = toTelegramRequest(CHAT, { type: 'link', text: 'Open it', label: 'Open', url: 'https://marsa.example/review/1' });
    expect(kb(pub)).toEqual([[{ text: 'Open', url: 'https://marsa.example/review/1' }]]);
    for (const url of ['http://localhost:3000/x', 'https://192.168.1.5/x', 'http://marsa.example/x']) {
      const r = toTelegramRequest(CHAT, { type: 'link', text: 'Open it', label: 'Open', url });
      expect(r.params).toEqual({ chat_id: CHAT, text: `Open it\n${url}` });
    }
  });

  it('template: refused', () => {
    expect(() => toTelegramRequest(CHAT, { type: 'template', name: 'n', language: 'en', params: [] })).toThrow(/template/);
  });

  it('refuses over-long text, caption and button data, loudly', () => {
    expect(() => toTelegramRequest(CHAT, { type: 'text', text: 'x'.repeat(4097) })).toThrow(/4096/);
    expect(() => toTelegramRequest(CHAT, { type: 'card', text: 'x'.repeat(1025), buttons: [{ id: 'a', title: 'A' }] })).toThrow(ChannelError);
    expect(() => toTelegramRequest(CHAT, { type: 'card', text: 'Q', buttons: [{ id: `d:${U1}:${'a'.repeat(39)}`, title: 'A' }] })).toThrow(/packs to 65 bytes/);
    expect(() => toTelegramRequest(CHAT, { type: 'card', text: 'Q', buttons: [{ id: 'a', title: 'A' }], image: { objectKey: '', mimeType: 'image/png' } })).toThrow(/object key/);
  });

  it('public https addresses', () => {
    expect(publicHttpsUrl('https://marsa.example/x')).toBe(true);
    for (const u of ['http://marsa.example', 'https://localhost', 'https://127.0.0.1', 'https://10.0.0.4', 'https://172.20.1.1', 'https://169.254.1.1', 'https://[::1]/', 'https://nas/x', 'https://a.local/', 'not a url']) expect(publicHttpsUrl(u), u).toBe(false);
  });
});

/** A fake Bot API: records every call, and never touches the network. */
function fake(reply: (method: string) => { status?: number; body: unknown }) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const f = (async (url: string, init: RequestInit) => {
    const method = url.split('/').pop()!;
    calls.push({ url, method, body: init.body });
    const r = reply(method);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, bot: new TelegramBot({ token: TOKEN, fetch: f, baseUrl: 'http://bot-api.test', images: { get: async () => new Uint8Array([1, 2, 3]) } }) };
}

describe('TelegramBot', () => {
  it('send returns <chat>:<message id> and posts JSON to the token URL of the configured base only', async () => {
    const { bot, calls } = fake(() => ({ body: { ok: true, result: { message_id: 42 } } }));
    expect(await bot.send(CHAT, { type: 'text', text: 'hi' })).toEqual({ providerMessageId: '123456789:42' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`http://bot-api.test/bot${TOKEN}/sendMessage`);
  });

  it('a card with a picture is sent as multipart sendPhoto with the bytes from the store', async () => {
    const { bot, calls } = fake(() => ({ body: { ok: true, result: { message_id: 5 } } }));
    await bot.send(CHAT, { type: 'card', text: 'Check', buttons: [{ id: 'a', title: 'A' }], image: { objectKey: 'k', mimeType: 'image/jpeg' } });
    expect(calls[0]!.method).toBe('sendPhoto');
    const form = calls[0]!.body as FormData;
    expect(form.get('chat_id')).toBe(CHAT);
    expect(form.get('caption')).toBe('Check');
    expect((form.get('photo') as File).size).toBe(3);
    expect(JSON.parse(form.get('reply_markup') as string).inline_keyboard).toHaveLength(1);
  });

  it('a picture over 10 MB, or with no store, is refused before any call', async () => {
    const big = new TelegramBot({ token: TOKEN, fetch: (async () => { throw new Error('network'); }) as unknown as typeof fetch, images: { get: async () => new Uint8Array(10 * 1024 * 1024 + 1) } });
    await expect(big.send(CHAT, { type: 'card', text: 'C', buttons: [{ id: 'a', title: 'A' }], image: { objectKey: 'k', mimeType: 'image/png' } })).rejects.toThrow(/10 MB/);
    const none = new TelegramBot({ token: TOKEN });
    await expect(none.send(CHAT, { type: 'card', text: 'C', buttons: [{ id: 'a', title: 'A' }], image: { objectKey: 'k', mimeType: 'image/png' } })).rejects.toThrow(/not set up/);
  });

  it('a 429 keeps retry_after; errors never carry the token', async () => {
    const { bot } = fake(() => ({ status: 429, body: { ok: false, error_code: 429, description: `Too Many Requests: retry after 7 (${TOKEN})`, parameters: { retry_after: 7 } } }));
    const e = await bot.send(CHAT, { type: 'text', text: 'hi' }).catch((x: ChannelError) => x);
    expect(e).toBeInstanceOf(ChannelError);
    expect(e).toMatchObject({ status: 429, providerCode: 429, retryAfter: 7 });
    expect((e as Error).message).not.toContain(TOKEN);
  });

  it('a network failure says so without the URL', async () => {
    const bot = new TelegramBot({ token: TOKEN, fetch: (async (u: string) => { throw new Error(`connect refused ${u}`); }) as unknown as typeof fetch });
    const e = (await bot.send(CHAT, { type: 'text', text: 'hi' }).catch((x: Error) => x)) as Error;
    expect(e.message).not.toContain(TOKEN);
    expect(e.message).toMatch(/did not reach/);
  });

  it('answerCallback posts the query id', async () => {
    const { bot, calls } = fake(() => ({ body: { ok: true, result: true } }));
    await bot.answerCallback('4382');
    expect(calls[0]!.method).toBe('answerCallbackQuery');
    expect(JSON.parse(calls[0]!.body as string)).toEqual({ callback_query_id: '4382' });
  });
});

describe('telegramConfigFromEnv', () => {
  it('is null without a token; otherwise poll by default', () => {
    expect(telegramConfigFromEnv({})).toBeNull();
    expect(telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: ' t ', TELEGRAM_BOT_USERNAME: '@marsa_bot' })).toMatchObject({ token: 't', username: 'marsa_bot', mode: 'poll', webhookSecret: null });
    expect(telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: 't', TELEGRAM_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: 's' })).toMatchObject({ mode: 'webhook', webhookSecret: 's' });
    expect(() => telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: 't', TELEGRAM_MODE: 'x' })).toThrow(/poll/);
  });
});

describe('over-long messages never reach the network', () => {
  it('a message refused by the checks makes no call', async () => {
    const { bot, calls } = fake(() => ({ body: { ok: true, result: { message_id: 1 } } }));
    await expect(bot.send(CHAT, { type: 'text', text: 'x'.repeat(5000) })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
