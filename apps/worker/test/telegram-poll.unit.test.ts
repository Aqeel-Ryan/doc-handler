import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ChannelError, type ClaimResult, type InboundMessage, type TgUpdate } from '@marsa/channels';
import {
  ADDRESS_REGISTERED, ALLOWED_UPDATES, CLEARED, CONFLICT_BACKOFF_MS, LINKED, pollLoop, pollOnce, redactor, startTelegramPoll, updateHandler, type PollBot,
} from '../src/telegram-poll.ts';

// TELEGRAM T6: the poll loop against a fake Bot API. Nothing touches the network or the database.

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/agent-cases/telegram/updates');
const load = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8')) as TgUpdate;
const NOW = new Date('2026-11-16T12:00:00Z');
const TOKEN = '123456:SECRET-token-value-that-must-never-leak';

function fakeBot(events: string[] = []) {
  const sent: Array<{ to: string; text: string }> = [];
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  let queue: Array<TgUpdate[] | Error> = [];
  const bot: PollBot = {
    kind: 'telegram',
    send: async () => ({ providerMessageId: 'x:1' }),
    answerCallback: async (id) => { events.push(`answer:${id}`); },
    sendText: async (to, text) => { sent.push({ to, text }); events.push('sendText'); },
    deleteMessages: async (to, ids) => { events.push(`delete:${to}:${ids[0]}-${ids.at(-1)}`); },
    deleteMessage: async (to, id) => { events.push(`delete1:${to}:${id}`); },
    call: (async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return next ?? [];
    }) as PollBot['call'],
  };
  return { bot, sent, calls, events, queue: (...q: Array<TgUpdate[] | Error>) => { queue = q; } };
}

const deps = { db: {} as never, now: () => NOW };
const opts = { webOrigin: 'https://marsa.example' };

describe('one update', () => {
  it('a tap is answered before the chat handles it', async () => {
    const events: string[] = [];
    const { bot } = fakeBot(events);
    const handle = updateHandler({ deps, bot, opts, inbound: async (m: InboundMessage) => { events.push(`inbound:${m.providerMessageId}`); return { status: 'handled' }; } });
    expect(await handle(load('callback'))).toBe('handled');
    expect(events).toEqual(['answer:4382901', 'inbound:cb:4382901']);
  });

  it('a failing answerCallbackQuery does not stop the tap being handled', async () => {
    const { bot } = fakeBot();
    bot.answerCallback = async () => { throw new ChannelError('query is too old'); };
    const lines: string[] = [];
    let handled = 0;
    const handle = updateHandler({ deps, bot, opts, log: (l) => lines.push(l), inbound: async () => { handled++; return { status: 'handled' }; } });
    await handle(load('callback'));
    expect(handled).toBe(1);
    expect(lines).toEqual(['answerCallbackQuery failed: query is too old']);
  });

  it('a text goes to the chat with its parsed message, and is not answered as a tap', async () => {
    const { bot, events } = fakeBot();
    const seen: InboundMessage[] = [];
    const handle = updateHandler({ deps, bot, opts, inbound: async (m) => { seen.push(m); return { status: 'handled' }; } });
    await handle(load('text'));
    expect(events).toEqual([]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ kind: 'telegram', from: '555000111', providerMessageId: '555000111:10' });
  });

  it('/start <token> links, and answers a valid token only', async () => {
    const { bot, sent } = fakeBot();
    const claims: Array<{ token: string; address: string }> = [];
    let inboundCalls = 0;
    const results: ClaimResult[] = [
      { status: 'linked', tenantId: 't', userId: 'u', displayName: 'Sara Ahmed' }, { status: 'invalid' }, { status: 'address_registered' },
    ];
    const handle = updateHandler({
      deps, bot, opts, inbound: async () => { inboundCalls++; return { status: 'handled' }; },
      claim: async (i) => { claims.push({ token: i.token, address: i.address }); return results.shift()!; },
    });
    expect(await handle(load('start-token'))).toBe('start: linked');
    expect(await handle(load('start-token'))).toBe('start: invalid token');
    expect(await handle(load('start-token'))).toBe('start: address already registered');
    expect(sent).toEqual([{ to: '555000111', text: LINKED('Sara Ahmed') }, { to: '555000111', text: ADDRESS_REGISTERED }]);
    expect(claims).toEqual(Array(3).fill({ token: 'AbC_123-xyz', address: '555000111' }));
    expect(inboundCalls).toBe(0); // /start never reaches the chat
  });

  it('a bare /start, or a /start in a group, gets no reply and no claim', async () => {
    const { bot, sent } = fakeBot();
    let claims = 0;
    const handle = updateHandler({ deps, bot, opts, claim: async () => { claims++; return { status: 'invalid' }; }, inbound: async () => ({ status: 'handled' }) });
    expect(await handle(load('start-bare'))).toBe('start: no token');
    const group = load('group-message');
    group.message!.text = '/start AbC_123-xyz';
    expect((await handle(group)).startsWith('ignored')).toBe(true);
    expect(sent).toEqual([]);
    expect(claims).toBe(0);
  });

  it('updates that are not private messages are ignored without reaching the chat', async () => {
    const { bot } = fakeBot();
    let n = 0;
    const handle = updateHandler({ deps, bot, opts, inbound: async () => { n++; return { status: 'handled' }; } });
    expect(await handle(load('group-message'))).toBe('ignored: not a private message');
    expect(await handle(load('bot-sender'))).toBe('ignored: not a private message');
    expect(n).toBe(0);
  });
});

describe('polling', () => {
  it('asks for messages and taps only, long polls 50s, and moves the offset past every update', async () => {
    const f = fakeBot();
    f.queue([{ update_id: 100 }, { update_id: 101 }, { update_id: 105 }]);
    const next = await pollOnce({ handle: async () => 'handled', bot: f.bot, log: () => {}, stopped: () => false }, 0);
    expect(next).toBe(106);
    expect(f.calls[0]).toEqual({ method: 'getUpdates', params: { offset: 0, timeout: 50, allowed_updates: ['message', 'callback_query'] } });
    expect(ALLOWED_UPDATES).toEqual(['message', 'callback_query']);
  });

  it('one bad update is logged and skipped, and the rest still go', async () => {
    const f = fakeBot();
    f.queue([{ update_id: 1 }, { update_id: 2 }, { update_id: 3 }]);
    const lines: string[] = [];
    const handled: number[] = [];
    const next = await pollOnce({
      handle: async (u) => { if (u.update_id === 2) throw new Error('boom'); handled.push(u.update_id!); return 'handled'; },
      bot: f.bot, log: (l) => lines.push(l), stopped: () => false,
    }, 0);
    expect(handled).toEqual([1, 3]);
    expect(next).toBe(4);
    expect(lines.filter((l) => l.includes('failed and was skipped'))).toEqual(['[telegram] update 2 failed and was skipped: boom']);
  });

  it('the same updates delivered to two pollers are each offered to the chat (it drops the repeats by provider id)', async () => {
    const seen = new Set<string>();
    let effects = 0;
    const handle = updateHandler({ deps, bot: fakeBot().bot, opts, inbound: async (m) => { if (seen.has(m.providerMessageId)) return { status: 'duplicate' }; seen.add(m.providerMessageId); effects++; return { status: 'handled' }; } });
    for (const u of [load('text'), load('text'), load('callback'), load('callback')]) await handle(u);
    expect(effects).toBe(2);
  });

  it('a 409 logs a clear line and backs off 30 seconds, then carries on', async () => {
    const f = fakeBot();
    f.queue(new ChannelError('Conflict: terminated by other getUpdates request', 409, 409), [{ update_id: 7 }]);
    const lines: string[] = [], sleeps: number[] = [];
    let stop = false;
    await pollLoop({ handle: async () => { stop = true; return 'handled'; }, bot: f.bot, log: (l) => lines.push(l), sleep: async (ms) => { sleeps.push(ms); }, stopped: () => stop });
    expect(sleeps).toEqual([CONFLICT_BACKOFF_MS]);
    expect(lines[0]).toMatch(/409 Conflict: a webhook is set .* another worker is polling/);
    expect(f.calls.map((c) => c.params.offset)).toEqual([0, 0]); // nothing was confirmed before the retry
  });

  it('other failures back off 2, 4, 8 seconds, and reset after a good round', async () => {
    const f = fakeBot();
    f.queue(new ChannelError('down'), new ChannelError('down'), [], new ChannelError('down'), []);
    const sleeps: number[] = [];
    await pollLoop({ handle: async () => 'handled', bot: f.bot, log: () => {}, sleep: async (ms) => { sleeps.push(ms); }, stopped: () => f.calls.length >= 5 });
    expect(sleeps).toEqual([2000, 4000, 2000]);
  });
});

describe('the bot token never reaches a log line', () => {
  it('redact replaces it everywhere', () => {
    const r = redactor(TOKEN);
    expect(r(`failed https://api.telegram.org/bot${TOKEN}/getUpdates (${TOKEN})`)).toBe('failed https://api.telegram.org/bot[token]/getUpdates ([token])');
  });

  it('starting without a token logs one line without any token, and starts nothing', () => {
    const lines: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
    try {
      expect(startTelegramPoll({} as never, {})).toBeNull();
      expect(startTelegramPoll({} as never, { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_MODE: 'webhook' })).toBeNull();
    } finally { console.log = orig; }
    expect(lines).toEqual(['telegram off: TELEGRAM_BOT_TOKEN is not set', 'telegram polling off: TELEGRAM_MODE is webhook']);
    expect(lines.join('\n')).not.toContain(TOKEN);
  });
});

describe('/clear', () => {
  const clearUpdate = (id = 30): TgUpdate => ({ update_id: 7, message: { message_id: id, date: 1, from: { id: 42 }, chat: { id: 42, type: 'private' }, text: '/clear' } });
  const found = { tenantId: 't', userId: 'u', providerMessageIds: ['42:20', '42:25'], unfiled: 0 };

  it('deletes from the oldest logged message to the /clear, then sends the waiting card', async () => {
    const events: string[] = [];
    const { bot, sent } = fakeBot(events);
    const handle = updateHandler({ deps, bot, opts, clear: async () => found, deliver: async () => { events.push('deliver'); return { sent: 1 }; },
      inbound: async () => { throw new Error('the chat must not see /clear'); } });
    expect(await handle(clearUpdate())).toBe('clear: 30 message ids deleted, 0 held files unfiled, 1 card sent');
    expect(events).toEqual(['delete:42:1-19', 'delete:42:20-30', 'deliver']);
    expect(sent).toEqual([]);
  });

  it('says so when no card follows', async () => {
    const { bot, sent } = fakeBot();
    const handle = updateHandler({ deps, bot, opts, clear: async () => found, deliver: async () => ({ sent: 0 }) });
    await handle(clearUpdate());
    expect(sent).toEqual([{ to: '42', text: CLEARED }]);
  });

  it('a refused batch goes one message at a time; refused ones are skipped and the reset still holds', async () => {
    const lines: string[] = [];
    const { bot } = fakeBot();
    bot.deleteMessages = async (_to, ids) => { if (ids[0] === 1) throw new ChannelError('message can\'t be deleted'); };
    bot.deleteMessage = async (_to, id) => { if (id < 15) throw new ChannelError('message can\'t be deleted'); };
    const handle = updateHandler({ deps, bot, opts, log: (l) => lines.push(l), clear: async () => found, deliver: async () => ({ sent: 1 }) });
    // 15–19 from the lookback one by one, then 20–30 in one call.
    expect(await handle(clearUpdate())).toBe('clear: 16 message ids deleted, 0 held files unfiled, 1 card sent');
    expect(lines).toEqual(["deleteMessages failed, deleting one at a time: message can't be deleted"]);
  });

  it('an unlinked person gets no reply', async () => {
    const events: string[] = [];
    const { bot, sent } = fakeBot(events);
    const handle = updateHandler({ deps, bot, opts, clear: async () => null });
    expect(await handle(clearUpdate())).toBe('ignored: clear from an unknown address');
    expect(sent).toEqual([]);
    expect(events).toEqual([]);
  });
});
