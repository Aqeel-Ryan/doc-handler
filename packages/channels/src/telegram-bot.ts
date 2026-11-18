import { messageProviderId, packButtonId } from './telegram-ids.ts';
import { ChannelError, messageProblems, type OutboundMessage, type PersonChannel, type SendResult } from './types.ts';

/** Telegram's own limits, checked after the neutral messageProblems (which holds WhatsApp's stricter ones). */
export const TG_TEXT_MAX = 4096;
export const TG_CAPTION_MAX = 1024;
export const TG_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

export interface TelegramBotConfig {
  token: string;
  /** Where a card's picture is read from (the ObjectStore). Without it, a card with a picture is refused. */
  images?: { get(key: string): Promise<Uint8Array> };
  /** For tests: a fake Bot API. Nothing reaches the network in tests. */
  fetch?: typeof fetch;
  baseUrl?: string;
}

export const telegramBase = (cfg: { baseUrl?: string }) => cfg.baseUrl ?? 'https://api.telegram.org';

type Button = { text: string; callback_data: string } | { text: string; url: string };

/** One Bot API call, built without a network: the method, its JSON parameters, and the photo to attach, if any. */
export interface TelegramRequest {
  method: 'sendMessage' | 'sendPhoto';
  params: Record<string, unknown>;
  photo?: { objectKey: string; mimeType: 'image/png' | 'image/jpeg' };
}

/** An address a phone could open from Telegram: https, and not a loopback, private or link-local host. */
export function publicHttpsUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') && !host.includes(':')) return false;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  }
  if (host.includes(':')) return !(host === '::' || host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host));
  return true;
}

/** Telegram's own checks on top of the neutral ones. Empty when the message can be sent. */
export function telegramProblems(msg: OutboundMessage): string[] {
  const out = [...messageProblems(msg)];
  if (msg.type === 'text' && msg.text.length > TG_TEXT_MAX) out.push(`text is over ${TG_TEXT_MAX} characters`);
  if (msg.type === 'card') {
    if (msg.image && msg.text.length > TG_CAPTION_MAX) out.push(`a caption is over ${TG_CAPTION_MAX} characters`);
    if (!msg.image && msg.text.length > TG_TEXT_MAX) out.push(`text is over ${TG_TEXT_MAX} characters`);
    for (const b of msg.buttons) { try { packButtonId(b.id); } catch (e) { out.push((e as Error).message); } }
  }
  if (msg.type === 'list') {
    for (const r of msg.rows) { try { packButtonId(r.id); } catch (e) { out.push((e as Error).message); } }
  }
  if (msg.type === 'template') out.push('Telegram has no templates');
  return out;
}

/**
 * The Bot API request for one message (pure). Plain text, no parse_mode, so nothing needs escaping. One inline button
 * per row. A template is refused: Telegram has none, and a Telegram person can always be written to.
 */
export function toTelegramRequest(chatId: string, msg: OutboundMessage): TelegramRequest {
  const problems = telegramProblems(msg);
  if (problems.length) throw new ChannelError(`message not sendable: ${problems.join('; ')}`);
  const base = { chat_id: chatId };
  const keyboard = (rows: Button[]) => ({ reply_markup: { inline_keyboard: rows.map((b) => [b]) } });
  const noPreview = { link_preview_options: { is_disabled: true } };
  if (msg.type === 'text') return { method: 'sendMessage', params: { ...base, text: msg.text, ...noPreview } };
  if (msg.type === 'card') {
    const buttons = msg.buttons.map((b): Button => ({ text: b.title, callback_data: packButtonId(b.id) }));
    if (msg.image) return { method: 'sendPhoto', params: { ...base, caption: msg.text, ...keyboard(buttons) }, photo: { objectKey: msg.image.objectKey, mimeType: msg.image.mimeType } };
    return { method: 'sendMessage', params: { ...base, text: msg.text, ...noPreview, ...keyboard(buttons) } };
  }
  if (msg.type === 'list') {
    const rows = msg.rows.map((r): Button => ({ text: r.description ? `${r.title} · ${r.description}` : r.title, callback_data: packButtonId(r.id) }));
    return { method: 'sendMessage', params: { ...base, text: msg.text, ...noPreview, ...keyboard(rows) } };
  }
  if (msg.type === 'link') {
    if (publicHttpsUrl(msg.url)) return { method: 'sendMessage', params: { ...base, text: msg.text, ...noPreview, ...keyboard([{ text: msg.label, url: msg.url }]) } };
    // A button Telegram may refuse (a loopback or private address): the link goes into the text instead.
    const text = `${msg.text}\n${msg.url}`;
    if (text.length > TG_TEXT_MAX) throw new ChannelError(`message not sendable: text is over ${TG_TEXT_MAX} characters`);
    return { method: 'sendMessage', params: { ...base, text } };
  }
  throw new ChannelError('Telegram has no templates');
}

type ApiReply<T> = { ok?: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } };

/** Telegram Bot API, official endpoint only. Errors never carry the token or a URL (they end up in logs). */
export class TelegramBot implements PersonChannel {
  readonly kind = 'telegram' as const;
  constructor(private readonly cfg: TelegramBotConfig) {}

  async send(to: string, msg: OutboundMessage): Promise<SendResult> {
    const req = toTelegramRequest(to, msg);
    let sent: { message_id?: number };
    if (req.photo) {
      const bytes = await this.photoBytes(req.photo.objectKey);
      const form = new FormData();
      for (const [k, v] of Object.entries(req.params)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
      form.append('photo', new Blob([bytes], { type: req.photo.mimeType }), req.photo.mimeType === 'image/png' ? 'image.png' : 'image.jpg');
      sent = await this.call<{ message_id?: number }>('sendPhoto', form);
    } else {
      sent = await this.call<{ message_id?: number }>(req.method, req.params);
    }
    if (typeof sent.message_id !== 'number') throw new ChannelError('Telegram accepted the message but gave no message id');
    return { providerMessageId: messageProviderId(to, sent.message_id) };
  }

  /** Stops the spinner on a tapped button. Telegram wants it answered whatever happens next. */
  async answerCallback(callbackQueryId: string, text?: string): Promise<void> {
    await this.call('answerCallbackQuery', { callback_query_id: callbackQueryId, ...(text ? { text } : {}) });
  }

  /** A plain text to one chat outside the card flow (the link confirmation). Not logged by the caller's store. */
  async sendText(chatId: string, text: string): Promise<SendResult> {
    return this.send(chatId, { type: 'text', text });
  }

  /** Deletes up to 100 messages in one chat (/clear). Telegram skips ids it cannot find. */
  async deleteMessages(chatId: string, messageIds: number[]): Promise<void> {
    if (messageIds.length) await this.call('deleteMessages', { chat_id: chatId, message_ids: messageIds });
  }

  /** Deletes one message; throws when Telegram refuses it (too old, or already gone). */
  async deleteMessage(chatId: string, messageId: number): Promise<void> {
    await this.call('deleteMessage', { chat_id: chatId, message_id: messageId });
  }

  /**
   * One Bot API method. Throws ChannelError: status is the HTTP status, providerCode Telegram's error_code, and a 429
   * keeps retry_after (seconds). Neither the token nor the URL is ever part of a message.
   */
  async call<T = unknown>(method: string, params: Record<string, unknown> | FormData, opts: { timeoutMs?: number } = {}): Promise<T> {
    const init: RequestInit = params instanceof FormData
      ? { method: 'POST', body: params }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params) };
    let res: Response;
    try {
      res = await (this.cfg.fetch ?? fetch)(`${telegramBase(this.cfg)}/bot${this.cfg.token}/${method}`, { ...init, signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000) });
    } catch {
      throw new ChannelError(`Telegram ${method} did not reach Telegram`);
    }
    const json = (await res.json().catch(() => ({}))) as ApiReply<T>;
    if (!res.ok || !json.ok || json.result === undefined) {
      const retry = json.parameters?.retry_after;
      throw new ChannelError(json.description?.replaceAll(this.cfg.token, '[token]') ?? `Telegram refused ${method} (HTTP ${res.status})`, res.status, json.error_code ?? null, typeof retry === 'number' ? retry : null);
    }
    return json.result;
  }

  private async photoBytes(objectKey: string): Promise<Uint8Array> {
    if (!this.cfg.images) throw new ChannelError('card pictures are not set up for Telegram');
    let bytes: Uint8Array;
    try { bytes = await this.cfg.images.get(objectKey); } catch { throw new ChannelError('the card picture could not be read from storage'); }
    if (bytes.length > TG_PHOTO_MAX_BYTES) throw new ChannelError(`the card picture is over ${TG_PHOTO_MAX_BYTES / 1024 / 1024} MB, which Telegram refuses`);
    return bytes;
  }
}

/** Reads the adapter's settings; null when Telegram is not configured (no token). Values come from the owner's .env. */
export function telegramConfigFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return null;
  const mode = env.TELEGRAM_MODE?.trim() || 'poll';
  if (mode !== 'poll' && mode !== 'webhook') throw new ChannelError('TELEGRAM_MODE must be "poll" or "webhook"');
  return {
    token,
    username: env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '') || null,
    mode: mode as 'poll' | 'webhook',
    webhookSecret: env.TELEGRAM_WEBHOOK_SECRET?.trim() || null,
    /** Tests and local fakes only; unset in real use. */
    baseUrl: env.TELEGRAM_API_BASE_URL?.trim() || undefined,
  };
}
export type TelegramEnvConfig = NonNullable<ReturnType<typeof telegramConfigFromEnv>>;
