import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalGate, type ApprovalRecord, type ApprovalStore } from '@marsa/kernel';
import { TelegramAdapter, telegramFromEnv, telegramMode, validWebhookSecret, type HttpResponse, type HttpTransport } from '../src/index.ts';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/telegram-updates.json', import.meta.url), 'utf8')) as { result: unknown[] };

/** A fake network: records every call and answers from a script. No live call is ever made. */
function fakeTransport(answer: (url: string, init: { body?: string; method?: string } | undefined) => { status?: number; json?: unknown; bytes?: Uint8Array }) {
  const calls: Array<{ url: string; body?: string }> = [];
  const t: HttpTransport = {
    async request(url, init) {
      calls.push({ url, body: init?.body });
      const a = answer(url, init);
      const status = a.status ?? 200;
      const r: HttpResponse = { status, ok: status < 400, json: async () => a.json ?? {}, text: async () => JSON.stringify(a.json ?? {}), bytes: async () => a.bytes ?? new Uint8Array() };
      return r;
    },
  };
  return { t, calls };
}
const TOKEN = '123456:SECRET-TOKEN-VALUE';

describe('Telegram adapter: off without a token', () => {
  it('returns null and logs one clear line', () => {
    const log = vi.fn();
    expect(telegramFromEnv({}, undefined, log)).toBeNull();
    expect(telegramFromEnv({ TELEGRAM_BOT_TOKEN: '  ' }, undefined, log)).toBeNull();
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0]![0]).toBe('telegram: disabled (TELEGRAM_BOT_TOKEN is not set in .env)');
  });
  it('is on with a token and says nothing', () => {
    const log = vi.fn();
    expect(telegramFromEnv({ TELEGRAM_BOT_TOKEN: TOKEN }, fakeTransport(() => ({})).t, log)).toBeInstanceOf(TelegramAdapter);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('Telegram adapter: reading updates (recorded fixture)', () => {
  const a = new TelegramAdapter({ token: TOKEN }, fakeTransport(() => ({})).t);
  const msgs = a.parse(fixture.result);
  it('reads text, a button tap, a document and the largest photo, from private chats only', () => {
    expect(msgs.map((m) => m.providerMessageId)).toEqual(['900001', '900002', '900003', '900004']);
    expect(msgs[0]).toMatchObject({ kind: 'telegram', from: '424242', replyTo: '424242', text: 'status MRS-4448' });
    expect(msgs[1]).toMatchObject({ buttonId: 'open:shipment:11111111-1111-4111-8111-111111111111', callbackId: 'cbq-1' });
    expect(msgs[2]).toMatchObject({ caption: 'for MRS-4448', files: [{ mediaId: 'FILE-DOC-1', filename: 'packing list.pdf', mimeType: 'application/pdf' }] });
    expect(msgs[3]!.files).toEqual([{ mediaId: 'PH-L', filename: null, mimeType: 'image/jpeg' }]);
  });
  it('ignores a group message, a bot, a sticker, and junk', () => {
    expect(a.parse([{ update_id: 1 }, null, 'x', { update_id: 'no' }])).toEqual([]);
    expect(a.parse({ not: 'updates' })).toEqual([]);
  });
});

describe('Telegram adapter: sending', () => {
  it('sends text, buttons and a list as inline keyboards and a public link as a URL button', async () => {
    const { t, calls } = fakeTransport(() => ({ json: { ok: true, result: { message_id: 77 } } }));
    const a = new TelegramAdapter({ token: TOKEN }, t);
    expect(await a.send('424242', { kind: 'text', text: 'hi' }, { audience: 'person' })).toEqual({ ok: true, providerMessageId: '77' });
    await a.send('424242', { kind: 'buttons', text: 'x', buttons: [{ id: 'jobs', title: 'My jobs' }] }, { audience: 'person' });
    await a.send('424242', { kind: 'list', text: 'x', button: 'Open', rows: Array.from({ length: 12 }, (_, i) => ({ id: `status:${i}`, title: `S${i}`, description: 'd' })) }, { audience: 'person' });
    await a.send('424242', { kind: 'link', text: 'See it', label: 'Open', url: 'https://app.example.com/shipments/1' }, { audience: 'person' });
    await a.send('424242', { kind: 'link', text: 'See it', label: 'Open', url: 'http://localhost:3000/shipments/1' }, { audience: 'person' });
    const bodies = calls.map((c) => JSON.parse(c.body!));
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(bodies[0]).toMatchObject({ chat_id: '424242', text: 'hi' });
    expect(bodies[1].reply_markup.inline_keyboard[0][0]).toEqual({ text: 'My jobs', callback_data: 'jobs' });
    expect(bodies[2].reply_markup.inline_keyboard).toHaveLength(10);
    expect(bodies[3].reply_markup.inline_keyboard[0][0].url).toBe('https://app.example.com/shipments/1');
    expect(bodies[4].reply_markup).toBeUndefined(); // a local address is sent as text, never lost
    expect(bodies[4].text).toContain('http://localhost:3000/shipments/1');
  });

  it('is internal only: it refuses an outside party, with or without an approval', async () => {
    const { t, calls } = fakeTransport(() => ({ json: { ok: true, result: { message_id: 1 } } }));
    const a = new TelegramAdapter({ token: TOKEN }, t);
    const store = memoryStore();
    const grant = await new ApprovalGate(store).approveAndConsume({ kind: 'whatsapp_external', subjectType: 't', subjectId: '1', contentHash: 'a'.repeat(64), actor: 'user:11111111-1111-1111-1111-111111111111' });
    const r = await a.send('424242', { kind: 'text', text: 'hello customer' }, { audience: 'external', grant });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/internal/);
    expect(calls).toHaveLength(0);
    expect((await a.send('1', { kind: 'template', name: 'n', language: 'en', params: [] }, { audience: 'person' })).ok).toBe(false);
  });

  it('never puts the token in a log or an error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { t } = fakeTransport((url) => { throw new Error(`connect ECONNREFUSED ${url}`); });
    const a = new TelegramAdapter({ token: TOKEN }, t);
    const r = await a.send('424242', { kind: 'text', text: 'x' }, { audience: 'person' });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('SECRET-TOKEN-VALUE');
    expect(await a.poll(null, 1)).toEqual([]);
    expect(warn.mock.calls.flat().join(' ')).not.toContain('SECRET-TOKEN-VALUE');
    warn.mockRestore();
  });
});

describe('Telegram adapter: polling and files', () => {
  it('asks for updates after the last one it handled and returns the result', async () => {
    const { t, calls } = fakeTransport(() => ({ json: { ok: true, result: fixture.result } }));
    const a = new TelegramAdapter({ token: TOKEN }, t);
    expect(await a.poll(900008, 1)).toHaveLength(7);
    expect(JSON.parse(calls[0]!.body!)).toMatchObject({ offset: 900008, allowed_updates: ['message', 'callback_query'] });
    expect(calls[0]!.url).toContain('/getUpdates');
  });
  it('a failed poll is an empty list, not an exception', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await new TelegramAdapter({ token: TOKEN }, fakeTransport(() => ({ status: 502 })).t).poll(null, 1)).toEqual([]);
    vi.restoreAllMocks();
  });
  it('downloads a file through getFile, and refuses one over 20 MB', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4');
    const { t, calls } = fakeTransport((url) => url.includes('/getFile') ? { json: { ok: true, result: { file_path: 'documents/file_1.pdf', file_size: 100 } } } : { bytes: pdf });
    const a = new TelegramAdapter({ token: TOKEN }, t);
    expect((await a.fetchMedia({ mediaId: 'FILE-DOC-1' })).bytes).toEqual(pdf);
    expect(calls[1]!.url).toBe(`https://api.telegram.org/file/bot${TOKEN}/documents/file_1.pdf`);
    const big = new TelegramAdapter({ token: TOKEN }, fakeTransport(() => ({ json: { ok: true, result: { file_path: 'x', file_size: 30 * 1024 * 1024 } } })).t);
    await expect(big.fetchMedia({ mediaId: 'B' })).rejects.toThrow(/20 MB/);
  });
  it('acknowledges a button tap', async () => {
    const { t, calls } = fakeTransport(() => ({ json: { ok: true } }));
    await new TelegramAdapter({ token: TOKEN }, t).acknowledge({ kind: 'telegram', providerMessageId: '1', from: '1', replyTo: '1', at: new Date(), callbackId: 'cbq-1' });
    expect(calls[0]!.url).toContain('answerCallbackQuery');
  });
  it('a webhook is accepted only with the configured secret header', () => {
    const SECRET = 'a-long-enough-secret_123';
    const none = new TelegramAdapter({ token: TOKEN });
    expect(none.verify({ headers: {}, query: {}, rawBody: undefined, body: {} })).toMatchObject({ ok: false, status: 503 });
    expect(new TelegramAdapter({ token: TOKEN, webhookSecret: 'short' }).verify({ headers: { 'x-telegram-bot-api-secret-token': 'short' }, query: {}, rawBody: undefined, body: {} })).toMatchObject({ ok: false, status: 503 });
    const a = new TelegramAdapter({ token: TOKEN, webhookSecret: SECRET });
    const v = (h: Record<string, string | string[] | undefined>) => a.verify({ headers: h, query: {}, rawBody: undefined, body: {} });
    expect(v({ 'x-telegram-bot-api-secret-token': SECRET }).ok).toBe(true);
    expect(v({ 'x-telegram-bot-api-secret-token': 'a-long-enough-secret_124' })).toMatchObject({ ok: false, status: 401 });
    expect(v({ 'x-telegram-bot-api-secret-token': SECRET + 'x' })).toMatchObject({ ok: false, status: 401 });
    expect(v({})).toMatchObject({ ok: false, status: 401 });
    expect(v({ 'x-telegram-bot-api-secret-token': [SECRET, SECRET] })).toMatchObject({ ok: false, status: 401 });
  });
  it('production receives by webhook, never by polling; development polls unless told otherwise', () => {
    expect(telegramMode({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe('webhook');
    expect(telegramMode({ NODE_ENV: 'production', TELEGRAM_MODE: 'poll' } as NodeJS.ProcessEnv)).toBe('webhook');
    expect(telegramMode({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe('poll');
    expect(telegramMode({} as NodeJS.ProcessEnv)).toBe('poll');
    expect(telegramMode({ NODE_ENV: 'development', TELEGRAM_MODE: 'webhook' } as NodeJS.ProcessEnv)).toBe('webhook');
    expect(validWebhookSecret('a-long-enough-secret_123')).toBe(true);
    expect(validWebhookSecret('has spaces in it so no')).toBe(false);
    expect(validWebhookSecret(null)).toBe(false);
  });
  it('registers, reads and removes the webhook through Telegram (fake network)', async () => {
    const { t, calls } = fakeTransport((url) => url.includes('getWebhookInfo') ? { json: { ok: true, result: { url: 'https://api.example.com/webhooks/telegram', pending_update_count: 2, last_error_message: 'boom' } } } : { json: { ok: true } });
    const a = new TelegramAdapter({ token: TOKEN }, t);
    expect(await a.setWebhook('http://insecure.example/x', 'a-long-enough-secret_123')).toMatchObject({ ok: false });
    expect(await a.setWebhook('https://api.example.com/webhooks/telegram', 'short')).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
    expect(await a.setWebhook('https://api.example.com/webhooks/telegram', 'a-long-enough-secret_123')).toMatchObject({ ok: true });
    expect(JSON.parse(calls[0]!.body!)).toMatchObject({ url: 'https://api.example.com/webhooks/telegram', secret_token: 'a-long-enough-secret_123', allowed_updates: ['message', 'callback_query'] });
    expect(await a.webhookInfo()).toEqual({ url: 'https://api.example.com/webhooks/telegram', pending: 2, lastError: 'boom' });
    expect(await a.deleteWebhook()).toEqual({ ok: true });
  });
  it('finds its @username: the setting wins, else getMe once', async () => {
    const { t, calls } = fakeTransport(() => ({ json: { ok: true, result: { username: 'marsa_bot' } } }));
    const a = new TelegramAdapter({ token: TOKEN }, t);
    expect(await a.botUsername({})).toBe('marsa_bot');
    expect(await a.botUsername({})).toBe('marsa_bot');
    expect(calls).toHaveLength(1);
    expect(await a.botUsername({ TELEGRAM_BOT_USERNAME: '@other_bot' })).toBe('other_bot');
  });
});

function memoryStore(): ApprovalStore {
  const rows = new Map<string, ApprovalRecord>();
  let n = 0;
  return {
    async insert(r) { const rec = { ...r, id: `id${++n}` } as ApprovalRecord; rows.set(rec.id, rec); return rec; },
    async get(id) { return rows.get(id) ?? null; },
    async approve(id, by) { const r = rows.get(id); if (!r || r.status !== 'pending') return null; r.status = 'approved'; r.approvedBy = by; return r; },
    async consume(id, hash) { const r = rows.get(id); if (!r || r.status !== 'approved' || r.contentHash !== hash) return null; r.status = 'consumed'; return r; },
    async reject() { /* not needed */ },
  };
}
export { memoryStore };
