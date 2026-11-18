/**
 * Telegram's long-polling loop in the worker (docs/TELEGRAM-PLAN.md, T6): no public URL, no webhook. getUpdates waits up
 * to 50 seconds for news; each update is handled in this order, then the offset moves past it:
 *   1. a button tap is answered at once (answerCallbackQuery), so its spinner stops whatever happens next;
 *   2. /start <token> links the account (and answers only a valid token; any other /start gets no reply);
 *      /clear wipes the last 48 hours of the chat window and starts the card state over (an unlinked person gets no reply);
 *   3. the update is parsed;
 *   4. handleInbound runs the chat (the allowlist, the once-only provider ids, the cards).
 * One bad update is logged and skipped. A 409 (a webhook is set, or another poller has this bot) logs a clear line and
 * backs off. The bot token is never logged: every line goes through redact().
 *
 * Nothing here imports mail or the outbound send path: the poll only talks to the person's own chat (rule 4, D-35).
 */
import { clearChat, deliverWaiting, handleInbound, type ChatOptions } from '@marsa/agent';
import {
  callbackQueryId, claimLinkToken, clearBatches, isClear, isStart, parseTelegramUpdate, startToken, TelegramBot, TelegramMedia, telegramConfigFromEnv,
  type ClaimResult, type InboundMessage, type PersonChannel, type TgUpdate,
} from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import { storedCrops } from '@marsa/platform';

export const POLL_TIMEOUT_SECONDS = 50;
export const ALLOWED_UPDATES = ['message', 'callback_query'];
export const CONFLICT_BACKOFF_MS = 30_000;
export const LINKED = (name: string) => `Linked to MARSA as ${name}.`;
/** After /clear, when no card follows. */
export const CLEARED = 'Chat cleared. No card is waiting now. Send status and a shipment reference for its snapshot.';
export const ADDRESS_REGISTERED = 'This Telegram account is already registered, so it could not be linked.';

/** What the loop needs from the Bot API: the part of TelegramBot it uses (a fake in tests). */
export interface PollBot extends PersonChannel {
  answerCallback(callbackQueryId: string): Promise<void>;
  sendText(chatId: string, text: string): Promise<unknown>;
  deleteMessages(chatId: string, messageIds: number[]): Promise<void>;
  deleteMessage(chatId: string, messageId: number): Promise<void>;
  call<T>(method: string, params: Record<string, unknown>, opts?: { timeoutMs?: number }): Promise<T>;
}

export interface UpdateHandlerDeps {
  deps: Pick<Deps, 'db' | 'now'> & Partial<Deps>;
  bot: PollBot;
  opts: ChatOptions;
  log?: (line: string) => void;
  /** Replaceable in tests. */
  inbound?: (msg: InboundMessage) => Promise<{ status: string }>;
  claim?: (input: { token: string; address: string; now: Date }) => Promise<ClaimResult>;
  clear?: typeof clearChat;
  deliver?: (tenantId: string, userId: string) => Promise<{ sent: number }>;
}

/** Never lets the bot token into a line. */
export const redactor = (token: string) => (s: string) => (token ? s.replaceAll(token, '[token]') : s);

/**
 * Handles one update; returns a short, token-free label of what happened (for the log). Throws only when the chat itself
 * fails; the loop catches that, logs it and moves on.
 */
export function updateHandler(h: UpdateHandlerDeps): (update: TgUpdate) => Promise<string> {
  const inbound = h.inbound ?? ((msg: InboundMessage) => handleInbound(h.deps as Deps, h.bot, msg, h.opts));
  const claim = h.claim ?? ((i) => claimLinkToken(h.deps.db, { ...i, kind: 'telegram' }));
  const clear = h.clear ?? clearChat;
  const deliver = h.deliver ?? ((tenantId: string, userId: string) => deliverWaiting(h.deps as Deps, tenantId, userId, h.bot, h.opts));
  return async (update) => {
    // 1. Stop the spinner first. A failure here (an old tap) must not stop the answer to it being handled.
    const tap = callbackQueryId(update);
    if (tap) await h.bot.answerCallback(tap).catch((e: Error) => h.log?.(`answerCallbackQuery failed: ${e.message}`));

    // 2. /start: the poll loop answers it itself, never the chat.
    if (isStart(update)) {
      const token = startToken(update);
      const who = parseTelegramUpdate(update, h.deps.now());
      if (!token || !who) return 'start: no token';
      const r = await claim({ token, address: who.from, now: h.deps.now() });
      if (r.status === 'linked') { await h.bot.sendText(who.from, LINKED(r.displayName)); return 'start: linked'; }
      if (r.status === 'address_registered') { await h.bot.sendText(who.from, ADDRESS_REGISTERED); return 'start: address already registered'; }
      return 'start: invalid token';
    }

    // 2b. /clear: the poll loop answers it itself. Delete failures are logged, never shown: the reset still holds.
    if (isClear(update)) {
      const who = parseTelegramUpdate(update, h.deps.now());
      const clearId = update.message?.message_id;
      if (!who || typeof clearId !== 'number') return 'ignored: not a private message';
      const r = await clear(h.deps, who, h.deps.now());
      if (!r) return 'ignored: clear from an unknown address';
      let deleted = 0;
      for (const batch of clearBatches(who.from, r.providerMessageIds, clearId)) {
        try { await h.bot.deleteMessages(who.from, batch); deleted += batch.length; continue; } catch (e) {
          h.log?.(`deleteMessages failed, deleting one at a time: ${e instanceof Error ? e.message : String(e)}`);
        }
        // One refused id (too old, say) fails the whole batch; the rest still go one by one. Ids that are gone are skipped.
        for (const id of batch) await h.bot.deleteMessage(who.from, id).then(() => { deleted++; }, () => {});
      }
      const { sent } = await deliver(r.tenantId, r.userId);
      if (!sent) await h.bot.sendText(who.from, CLEARED);
      return `clear: ${deleted} message ids deleted, ${r.unfiled} held files unfiled, ${sent} card sent`;
    }

    // 3. + 4.
    const msg = parseTelegramUpdate(update, h.deps.now());
    if (!msg) return 'ignored: not a private message';
    const out = await inbound(msg);
    return out.status;
  };
}

export interface PollOptions {
  handle: (update: TgUpdate) => Promise<string>;
  bot: PollBot;
  log: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  stopped: () => boolean;
}

/** One getUpdates round: returns the next offset. Exported for tests; the loop calls it until stopped. */
export async function pollOnce(p: PollOptions, offset: number): Promise<number> {
  const updates = await p.bot.call<TgUpdate[]>('getUpdates', { offset, timeout: POLL_TIMEOUT_SECONDS, allowed_updates: ALLOWED_UPDATES }, { timeoutMs: (POLL_TIMEOUT_SECONDS + 15) * 1000 });
  let next = offset;
  for (const u of updates) {
    try {
      const label = await p.handle(u);
      if (!label.startsWith('ignored') && label !== 'duplicate') p.log(`[telegram] ${label}`);
    } catch (e) {
      p.log(`[telegram] update ${u.update_id ?? '?'} failed and was skipped: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (typeof u.update_id === 'number') next = Math.max(next, u.update_id + 1);
  }
  return next;
}

/** Runs rounds until stopped. A 409 backs off 30 seconds; any other failure backs off 2, 4, 8 … up to 60 seconds. */
export async function pollLoop(p: PollOptions): Promise<void> {
  const sleep = p.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let offset = 0, failures = 0;
  while (!p.stopped()) {
    try {
      offset = await pollOnce(p, offset);
      failures = 0;
    } catch (e) {
      if (p.stopped()) return;
      const status = (e as { status?: number }).status;
      if (status === 409) {
        p.log('[telegram] 409 Conflict: a webhook is set for this bot, or another worker is polling with the same token. Each bot needs one poller; backing off 30s.');
        await sleep(CONFLICT_BACKOFF_MS);
      } else {
        failures++;
        const wait = Math.min(60_000, 1000 * 2 ** failures);
        p.log(`[telegram] poll failed (${e instanceof Error ? e.message : String(e)}); retrying in ${wait / 1000}s`);
        await sleep(wait);
      }
    }
  }
}

export interface TelegramPollHandle { stop(): void }

/** Starts polling when TELEGRAM_BOT_TOKEN is set and TELEGRAM_MODE is poll; null otherwise. */
export function startTelegramPoll(deps: Deps, env: NodeJS.ProcessEnv = process.env): TelegramPollHandle | null {
  const cfg = telegramConfigFromEnv(env);
  if (!cfg) { console.log('telegram off: TELEGRAM_BOT_TOKEN is not set'); return null; }
  if (cfg.mode !== 'poll') { console.log('telegram polling off: TELEGRAM_MODE is webhook'); return null; }
  const redact = redactor(cfg.token);
  const log = (line: string) => console.log(redact(line));
  const bot = new TelegramBot({ token: cfg.token, images: deps.store, baseUrl: cfg.baseUrl });
  const media = new TelegramMedia({ token: cfg.token, baseUrl: cfg.baseUrl });
  const opts: ChatOptions = { webOrigin: env.WEB_ORIGIN?.trim() || 'http://localhost:3000', template: null, media, pictures: storedCrops(deps.store) };
  let stop = false;
  void pollLoop({ handle: updateHandler({ deps, bot, opts, log }), bot, log, stopped: () => stop })
    .catch((e) => console.error(redact(`[telegram] poll loop ended: ${e instanceof Error ? e.message : String(e)}`)));
  log('telegram polling on (long poll, 50s)');
  return { stop: () => { stop = true; } };
}
