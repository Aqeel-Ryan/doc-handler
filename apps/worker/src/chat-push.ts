/**
 * The chat's push loop in the worker (WHATSAPP-PLAN CHAT5): every CHAT_PUSH_SECONDS, pushEverywhere from @marsa/agent
 * (next card, batch acknowledgements, snapshots, reply notices) for companies with the agent prototype on.
 *
 * Sends go only to staff's own chats, through the PersonChannel adapters built here: WhatsApp's Cloud API when
 * WHATSAPP_* is configured, Telegram's Bot API when TELEGRAM_BOT_TOKEN is set, and the simulator (which only writes to the simulator conversation) outside production.
 * Nothing here imports mail or the outbound send path: eval's no-auto-send check and agent's push-imports test cover it.
 */
import { pushEverywhere, type PushAdapters } from '@marsa/agent';
import { SimChannel, TelegramBot, telegramConfigFromEnv, WhatsAppCloud, whatsAppConfigFromEnv } from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import { storedCrops } from '@marsa/platform';

export interface ChatPushHandle { stop(): void }

/** The adapters this environment can send through; a kind left out is skipped. */
export function chatAdapters(deps: Deps, env: NodeJS.ProcessEnv = process.env): { adapters: PushAdapters; template: { name: string; language: string } | null; notes: string[] } {
  const cfg = whatsAppConfigFromEnv(env);
  const tg = telegramConfigFromEnv(env);
  const sim = env.NODE_ENV !== 'production';
  return {
    adapters: {
      whatsapp: cfg ? new WhatsAppCloud({ ...cfg, images: deps.store }) : null,
      whatsapp_sim: sim ? new SimChannel() : null,
      telegram: tg ? new TelegramBot({ token: tg.token, images: deps.store, baseUrl: tg.baseUrl }) : null,
    },
    template: cfg?.template ?? null,
    notes: [cfg ? 'WhatsApp on' : 'WhatsApp off: WHATSAPP_* is not configured', tg ? 'Telegram on' : 'Telegram off: TELEGRAM_BOT_TOKEN is not set', sim ? 'simulator on' : 'simulator off (production)'],
  };
}

/** Starts the loop; logs once what it sends through, and nothing at all when there is nothing to send through. */
export function startChatPush(deps: Deps, env: NodeJS.ProcessEnv = process.env): ChatPushHandle | null {
  const { adapters, template, notes } = chatAdapters(deps, env);
  const everySeconds = Number(env.CHAT_PUSH_SECONDS ?? 10);
  if (!Object.values(adapters).some(Boolean) || !(everySeconds > 0)) {
    console.log(`chat push off (${notes.join('; ')})`);
    return null;
  }
  const webOrigin = env.WEB_ORIGIN?.trim() || 'http://localhost:3000';
  const pictures = storedCrops(deps.store);
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      for (const line of await pushEverywhere(deps, adapters, { webOrigin, template, pictures })) console.log(`[chat] ${line}`);
    } catch (e) {
      console.error(`[chat] push pass failed: ${(e as Error).message}`);
    } finally {
      busy = false;
    }
  }, everySeconds * 1000);
  console.log(`chat push every ${everySeconds}s (${notes.join('; ')})`);
  return { stop: () => clearInterval(timer) };
}
