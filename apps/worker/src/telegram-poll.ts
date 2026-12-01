import { pollOnce, telegramFromEnv, telegramMode, type TelegramAdapter } from '@marsa/channels';
import { createHash } from 'node:crypto';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { countRequest } from '@marsa/module-workflow';

/**
 * LOCAL DEVELOPMENT ONLY. Reads the team's Telegram messages by long polling and hands them to the Channels layer. In production Telegram calls the
 * webhook (POST /webhooks/telegram) instead, because polling needs one process that never sleeps and Cloud Run can run several instances or none.
 * Off, with one log line, when TELEGRAM_BOT_TOKEN is not set or the mode is webhook. Telegram allows ONE reader per bot: set TELEGRAM_POLL=0 on any other worker.
 */
export function startTelegramPolling(deps: Deps, log: (m: string) => void = console.log): { stop: () => Promise<void> } | null {
  if (telegramMode() !== 'poll') { log(`telegram: not polling (${process.env.NODE_ENV === 'production' ? 'production uses the webhook' : 'TELEGRAM_MODE=webhook'})`); return null; }
  if (process.env.TELEGRAM_POLL === '0') { log('telegram: polling is off in this worker (TELEGRAM_POLL=0)'); return null; }
  const adapter: TelegramAdapter | null = telegramFromEnv(process.env, undefined, log);
  if (!adapter) return null;
  let stopped = false;
  let offset: number | null = null;
  const done = (async () => {
    log('telegram: polling for team messages');
    while (!stopped) {
      const started = Date.now();
      try { offset = await pollOnce(adapter, { deps, now: deps.now, log, meter: (p, m) => withTenant(deps.db, p.tenantId, (tx) => countRequest(tx, { kind: 'chat', dedupeKey: createHash('sha256').update(`chat:${m.kind}:${m.providerMessageId}`).digest('hex') }, deps.now())).then((r) => r.process) }, offset); } catch (e) { log(`telegram: polling round failed: ${(e as Error).message}`); }
      // A failed call returns at once: do not spin.
      if (Date.now() - started < 1000) await new Promise((r) => setTimeout(r, 2000));
    }
  })();
  return { stop: async () => { stopped = true; await Promise.race([done, new Promise((r) => setTimeout(r, 3000))]); } };
}
