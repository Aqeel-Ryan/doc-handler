// Production Telegram setup, run once per deployment from your Mac (it calls Telegram, so it needs TELEGRAM_BOT_TOKEN and the internet):
//   pnpm telegram:webhook set https://<your-api-address>/webhooks/telegram     uses TELEGRAM_WEBHOOK_SECRET from .env
//   pnpm telegram:webhook info                                                  shows the address, queued updates and the last error
//   pnpm telegram:webhook delete                                                switches the webhook off (before using local polling)
import { TelegramAdapter, validWebhookSecret } from '@marsa/channels';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
const [cmd, url] = process.argv.slice(2);
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
if (!token) { console.error('TELEGRAM_BOT_TOKEN is not set in .env.'); process.exit(1); }
const adapter = new TelegramAdapter({ token });
if (cmd === 'set') {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!url) { console.error('usage: pnpm telegram:webhook set https://<api>/webhooks/telegram'); process.exit(2); }
  if (!validWebhookSecret(secret)) { console.error('Set TELEGRAM_WEBHOOK_SECRET in .env first (16-256 characters: letters, digits, _ -). Make one: node -e "console.log(require(\'crypto\').randomBytes(24).toString(\'base64url\'))"'); process.exit(2); }
  const r = await adapter.setWebhook(url, secret);
  console.log(r.ok ? `Webhook set to ${url}` : `Telegram refused: ${r.description}`);
  process.exit(r.ok ? 0 : 1);
} else if (cmd === 'info') {
  const i = await adapter.webhookInfo();
  console.log(i.url ? `Webhook: ${i.url}\nQueued updates: ${i.pending}\nLast error: ${i.lastError ?? 'none'}` : 'No webhook is set.');
} else if (cmd === 'delete') {
  console.log((await adapter.deleteWebhook()).ok ? 'Webhook removed.' : 'Telegram refused.');
} else { console.error('usage: pnpm telegram:webhook set <https-url> | info | delete'); process.exit(2); }
