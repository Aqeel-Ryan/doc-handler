import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ChannelError, MediaTooLarge, TELEGRAM_MEDIA_MAX_BYTES, TelegramMedia, allowedTelegramFileUrl, callbackQueryId, isStart, parseTelegramUpdate, startToken, type TgUpdate,
} from '../src/index.ts';

// TELEGRAM T4: every fixture in fixtures/agent-cases/telegram/updates through the real parser, and the media source.

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/agent-cases/telegram/updates');
const load = <T = TgUpdate>(name: string) => JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8')) as T;
const NOW = new Date('2026-11-16T12:00:00Z');
const parse = (name: string) => parseTelegramUpdate(load(name), NOW);
const U = '11111111-1111-4111-8111-111111111111';

describe('parseTelegramUpdate', () => {
  it('text', () => {
    expect(parse('text')).toEqual({
      kind: 'telegram', from: '555000111', providerMessageId: '555000111:10', at: new Date(1794816000 * 1000), replyTo: null, content: { type: 'text', text: '1' },
    });
  });

  it('/status (with or without the bot name) is the chat’s "status"', () => {
    expect(parse('status-command')!.content).toEqual({ type: 'text', text: 'status MRS-4448' });
  });

  it('a quoted reply carries <chat>:<quoted message id>', () => {
    expect(parse('reply')).toMatchObject({ providerMessageId: '555000111:12', replyTo: '555000111:7', content: { type: 'text', text: '1' } });
  });

  it('a tap unpacks its id, carries the card it was tapped on and the button text, and is cb:<id>', () => {
    expect(parse('callback')).toEqual({
      kind: 'telegram', from: '555000111', providerMessageId: 'cb:4382901', at: NOW, replyTo: '555000111:8',
      content: { type: 'button', id: `d:${U}:accept`, title: 'Accept' },
    });
    expect(callbackQueryId(load('callback'))).toBe('4382901');
    expect(callbackQueryId(load('text'))).toBeNull();
  });

  it('a document is a file: file_id, name, type and caption kept', () => {
    expect(parse('document')!.content).toEqual({ type: 'file', mediaId: 'BQACAgQAAxkBAAIDdoc', filename: 'MRS-4448_packing_list.pdf', mimeType: 'application/pdf', caption: 'MRS-4448' });
  });

  it('a photo uses its largest size, is named photo-<unique id>.jpg and is image/jpeg', () => {
    expect(parse('photo')!.content).toEqual({ type: 'file', mediaId: 'AgACphotoL', filename: 'photo-AQADphoto.jpg', mimeType: 'image/jpeg', caption: 'MRS-4448 delivery order' });
  });

  it('an album is one file per update, the caption on one of them', () => {
    const items = load<TgUpdate[]>('album').map((u) => parseTelegramUpdate(u, NOW)!);
    expect(items.map((m) => m.providerMessageId)).toEqual(['555000111:20', '555000111:21', '555000111:22']);
    expect(items.map((m) => (m.content as { caption: string | null }).caption)).toEqual(['MRS-4448', null, null]);
    expect(new Set(items.map((m) => (m.content as { mediaId: string }).mediaId)).size).toBe(3);
  });

  it('a forwarded file is just a file', () => {
    expect(parse('forwarded-file')!.content).toMatchObject({ type: 'file', mediaId: 'BQACfwd', filename: 'invoice.pdf', caption: null });
  });

  it('voice is audio', () => {
    expect(parse('voice')!.content).toEqual({ type: 'audio', mediaId: 'AwACvoice', mimeType: 'audio/ogg' });
  });

  it('stickers, contacts and edits are other', () => {
    expect(parse('sticker')!.content).toEqual({ type: 'other', providerType: 'sticker' });
    expect(parse('contact')!.content).toEqual({ type: 'other', providerType: 'contact' });
    expect(parse('edited-message')!.content).toEqual({ type: 'other', providerType: 'edited_message' });
  });

  it('group messages and bot senders are dropped; so is a tap in a group or without data', () => {
    expect(parse('group-message')).toBeNull();
    expect(parse('bot-sender')).toBeNull();
    const cb = load('callback');
    expect(parseTelegramUpdate({ ...cb, callback_query: { ...cb.callback_query, message: { ...cb.callback_query!.message, chat: { id: -1, type: 'group' } } } }, NOW)).toBeNull();
    expect(parseTelegramUpdate({ ...cb, callback_query: { ...cb.callback_query, data: undefined } }, NOW)).toBeNull();
    expect(parseTelegramUpdate({ update_id: 1 }, NOW)).toBeNull();
  });

  it('/start: the token is read by startToken; any /start is the poll loop’s', () => {
    expect(startToken(load('start-token'))).toBe('AbC_123-xyz');
    expect(startToken(load('start-bare'))).toBeNull();
    expect(startToken(load('text'))).toBeNull();
    expect(isStart(load('start-token'))).toBe(true);
    expect(isStart(load('start-bare'))).toBe(true);
    expect(isStart(load('text'))).toBe(false);
    expect(isStart(load('group-message'))).toBe(false);
  });
});

// ───────────────────────── media ─────────────────────────

const TOKEN = '123456:SECRET-token-value-that-must-never-leak';
const BASE = 'http://bot-api.test';

function fakeApi(opts: { file_path?: string; file_size?: number; getFile?: { status: number; body: unknown }; bytes?: Uint8Array; headers?: Record<string, string>; status?: number } = {}) {
  const calls: string[] = [];
  const bytes = opts.bytes ?? new Uint8Array([1, 2, 3, 4]);
  const f = (async (url: string) => {
    calls.push(url);
    if (url.endsWith('/getFile')) {
      const g = opts.getFile ?? { status: 200, body: { ok: true, result: { file_path: opts.file_path ?? 'documents/file_1.pdf', file_size: opts.file_size ?? bytes.length } } };
      return new Response(JSON.stringify(g.body), { status: g.status });
    }
    return new Response(bytes, { status: opts.status ?? 200, headers: opts.headers });
  }) as unknown as typeof fetch;
  return { calls, media: new TelegramMedia({ token: TOKEN, fetch: f, baseUrl: BASE }) };
}

describe('TelegramMedia', () => {
  it('getFile, then the file from the token URL on the configured host', async () => {
    const { media, calls } = fakeApi();
    expect(media.maxBytes).toBe(20 * 1024 * 1024);
    expect(TELEGRAM_MEDIA_MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(await media.fetch('BQACfile')).toEqual({ bytes: new Uint8Array([1, 2, 3, 4]), mimeType: null });
    expect(calls).toEqual([`${BASE}/bot${TOKEN}/getFile`, `${BASE}/file/bot${TOKEN}/documents/file_1.pdf`]);
  });

  it('only Telegram’s own host is allowed', () => {
    expect(allowedTelegramFileUrl('https://api.telegram.org/file/bot1:x/a.pdf')).toBe(true);
    for (const u of ['https://evil.example/file/bot1:x/a.pdf', 'http://api.telegram.org/file/bot1:x/a.pdf', 'https://api.telegram.org.evil.example/x', 'https://user:p@api.telegram.org/x', 'nope']) expect(allowedTelegramFileUrl(u), u).toBe(false);
    expect(allowedTelegramFileUrl(`${BASE}/file/x`, BASE)).toBe(true);
    expect(allowedTelegramFileUrl('http://other.test/file/x', BASE)).toBe(false);
  });

  it('a file path that could leave the file area is refused', async () => {
    for (const p of ['../../etc/passwd', '/abs/path', 'a/../b', 'a b', 'https://evil.example/x']) {
      await expect(fakeApi({ file_path: p }).media.fetch('BQAC'), p).rejects.toThrow(/usable file path/);
    }
  });

  it('over 20 MB: by getFile’s size, by "file is too big", by content-length, and by the bytes', async () => {
    const big = 20 * 1024 * 1024 + 1;
    await expect(fakeApi({ file_size: big }).media.fetch('BQAC')).rejects.toBeInstanceOf(MediaTooLarge);
    await expect(fakeApi({ getFile: { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request: file is too big' } } }).media.fetch('BQAC')).rejects.toBeInstanceOf(MediaTooLarge);
    await expect(fakeApi({ file_size: 4, headers: { 'content-length': String(big) } }).media.fetch('BQAC')).rejects.toBeInstanceOf(MediaTooLarge);
    await expect(fakeApi({ file_size: 4, bytes: new Uint8Array(big) }).media.fetch('BQAC')).rejects.toBeInstanceOf(MediaTooLarge);
    expect(new MediaTooLarge(20 * 1024 * 1024).message).toMatch(/20 MB/);
  });

  it('a size that is not the one Telegram gave is refused', async () => {
    await expect(fakeApi({ file_size: 9 }).media.fetch('BQAC')).rejects.toThrow(/not the size/);
  });

  it('the token never appears in any error or log line', async () => {
    const lines: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => { const o = console[k]; console[k] = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); }; return () => { console[k] = o; }; });
    const errors: string[] = [];
    try {
      const cases = [
        fakeApi({ status: 500 }).media,
        fakeApi({ getFile: { status: 401, body: { ok: false, error_code: 401, description: `Unauthorized ${TOKEN}` } } }).media,
        fakeApi({ file_path: '../x' }).media,
        new TelegramMedia({ token: TOKEN, baseUrl: BASE, fetch: (async (u: string) => { throw new Error(`connect refused ${u}`); }) as unknown as typeof fetch }),
      ];
      for (const m of cases) {
        const e = (await m.fetch('BQAC').catch((x: unknown) => x)) as Error;
        expect(e).toBeInstanceOf(ChannelError);
        errors.push(e.message, String((e as { cause?: unknown }).cause ?? ''), e.stack ?? '');
      }
      await expect(cases[0]!.fetch('bad id!')).rejects.toThrow(/not a Telegram file id/);
    } finally {
      spies.forEach((r) => r());
    }
    expect(errors.join('\n')).not.toContain(TOKEN);
    expect(lines.join('\n')).not.toContain(TOKEN);
  });
});

describe('/clear', () => {
  const msg = (text: string, type = 'private') => ({ update_id: 1, message: { message_id: 9, date: 1, from: { id: 42 }, chat: { id: 42, type }, text } });
  it('matches /clear and /clear@bot in a private chat only', async () => {
    const { isClear } = await import('../src/telegram-updates.ts');
    expect(isClear(msg('/clear'))).toBe(true);
    expect(isClear(msg('/clear@marsa_bot'))).toBe(true);
    expect(isClear(msg('/clear everything'))).toBe(false);
    expect(isClear(msg('clear'))).toBe(false);
    expect(isClear(msg('/clear', 'group'))).toBe(false);
  });
});

describe('clearBatches', () => {
  it('covers the oldest logged message in this chat up to the /clear, 100 at a time', async () => {
    const { clearBatches } = await import('../src/telegram-ids.ts');
    expect(clearBatches('42', ['42:5', 'cb:abc', '43:1', '42:7'], 9)).toEqual([[1, 2, 3, 4], [5, 6, 7, 8, 9]]);
    expect(clearBatches('42', ['42:30'], 35)).toEqual([Array.from({ length: 20 }, (_, i) => 10 + i), [30, 31, 32, 33, 34, 35]]);
    expect(clearBatches('42', [], 1)).toEqual([[1]]);
    const many = clearBatches('42', ['42:1'], 250);
    expect(many.map((b) => b.length)).toEqual([100, 100, 50]);
    expect(many[2]!.at(-1)).toBe(250);
  });
  it('never reaches back more than 2000 messages', async () => {
    const { clearBatches, CLEAR_MAX_MESSAGES } = await import('../src/telegram-ids.ts');
    const b = clearBatches('42', ['42:1'], 5000).flat();
    expect(b).toHaveLength(CLEAR_MAX_MESSAGES);
    expect(b[0]).toBe(5000 - CLEAR_MAX_MESSAGES + 1);
  });
});
