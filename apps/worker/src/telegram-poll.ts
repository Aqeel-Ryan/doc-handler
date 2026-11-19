import { pollOnce, telegramFromEnv, type TelegramAdapter } from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';

/**
 * Reads the team's Telegram messages by long polling and hands them to the Channels layer. Off, with one log line, when TELEGRAM_BOT_TOKEN is
 * not set. Telegram allows ONE reader per bot, so run it in one worker only: set TELEGRAM_POLL=0 on any other.
 */
export function startTelegramPolling(deps: Deps, log: (m: string) => void = console.log): { stop: () => Promise<void> } | null {
  if (process.env.TELEGRAM_POLL === '0') { log('telegram: polling is off in this worker (TELEGRAM_POLL=0)'); return null; }
  const adapter: TelegramAdapter | null = telegramFromEnv(process.env, undefined, log);
  if (!adapter) return null;
  let stopped = false;
  let offset: number | null = null;
  const done = (async () => {
    log('telegram: polling for team messages');
    while (!stopped) {
      const started = Date.now();
      try { offset = await pollOnce(adapter, { deps, now: deps.now, log }, offset); } catch (e) { log(`telegram: polling round failed: ${(e as Error).message}`); }
      // A failed call returns at once: do not spin.
      if (Date.now() - started < 1000) await new Promise((r) => setTimeout(r, 2000));
    }
  })();
  return { stop: async () => { stopped = true; await Promise.race([done, new Promise((r) => setTimeout(r, 3000))]); } };
}
