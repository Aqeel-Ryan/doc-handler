import { clip, fetchTransport, isPublicHttps, type ChannelAdapter, type HttpTransport } from './adapter.ts';
import type { InboundMessage, Out, RawRequest, SendAuthority, SendResult, Verified } from './types.ts';

/**
 * Telegram, as an internal team channel only: people on the team talk to MARSA in a private chat. Transport only (see adapter.ts).
 * The token comes from TELEGRAM_BOT_TOKEN. Without it the adapter is off, with one clear log line (telegramFromEnv).
 * It reads by polling (getUpdates), so no public address is needed. It can never send to an outside party: any `external` send is refused.
 */
export interface TelegramConfig { token: string; apiBase?: string; webhookSecret?: string | null }

export function telegramFromEnv(env: NodeJS.ProcessEnv = process.env, transport: HttpTransport = fetchTransport, log: (m: string) => void = console.log): TelegramAdapter | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) { log('telegram: disabled (TELEGRAM_BOT_TOKEN is not set in .env)'); return null; }
  return new TelegramAdapter({ token, webhookSecret: env.TELEGRAM_WEBHOOK_SECRET?.trim() || null }, transport);
}

interface TgUser { id: number; is_bot?: boolean }
interface TgMessage { message_id: number; from?: TgUser; chat: { id: number; type: string }; date: number; text?: string; caption?: string; document?: { file_id: string; file_name?: string; mime_type?: string }; photo?: Array<{ file_id: string; width: number; height: number }> }
export interface TgUpdate { update_id: number; message?: TgMessage; callback_query?: { id: string; from: TgUser; data?: string; message?: TgMessage } }

export class TelegramAdapter implements ChannelAdapter {
  readonly kind = 'telegram' as const;
  constructor(private readonly cfg: TelegramConfig, private readonly http: HttpTransport = fetchTransport) {}

  private url(method: string) { return `${this.cfg.apiBase ?? 'https://api.telegram.org'}/bot${this.cfg.token}/${method}`; }
  /** Anything that goes to a log: never the token. */
  private scrub(s: string) { return s.split(this.cfg.token).join('<token>'); }

  /** Only for webhook mode (not used: MARSA polls). With a secret configured the header must match; without one nothing is accepted. */
  verify(req: RawRequest): Verified {
    const secret = this.cfg.webhookSecret;
    if (!secret) return { ok: false, status: 503, reason: 'Telegram webhooks are not enabled (MARSA polls)' };
    return req.headers['x-telegram-bot-api-secret-token'] === secret ? { ok: true } : { ok: false, status: 401, reason: 'bad secret token' };
  }

  /** The updates of one getUpdates call, or [] on any failure. Pass the next offset (last update_id + 1) to acknowledge earlier ones. */
  async poll(offset: number | null, timeoutSeconds = 25): Promise<TgUpdate[]> {
    try {
      const r = await this.http.request(this.url('getUpdates'), {
        method: 'POST', headers: { 'content-type': 'application/json' }, timeoutMs: (timeoutSeconds + 10) * 1000,
        body: JSON.stringify({ timeout: timeoutSeconds, allowed_updates: ['message', 'callback_query'], ...(offset !== null ? { offset } : {}) }),
      });
      if (!r.ok) { console.warn(`telegram: getUpdates failed (${r.status})`); return []; }
      const j = (await r.json()) as { ok?: boolean; result?: TgUpdate[] };
      return j.ok && Array.isArray(j.result) ? j.result : [];
    } catch (e) {
      console.warn(`telegram: getUpdates failed: ${this.scrub((e as Error).message)}`);
      return [];
    }
  }

  /** Private chats only (a team member talking to the bot). Groups, channels, bots and everything that is not text, a tap or a file are ignored. */
  parse(body: unknown): InboundMessage[] {
    const updates = Array.isArray(body) ? body : body && typeof body === 'object' && 'update_id' in body ? [body] : [];
    const out: InboundMessage[] = [];
    for (const u of updates as TgUpdate[]) {
      if (typeof u?.update_id !== 'number') continue;
      const cb = u.callback_query;
      if (cb && typeof cb.data === 'string' && cb.from && !cb.from.is_bot && cb.message?.chat.type === 'private') {
        out.push({ kind: 'telegram', providerMessageId: String(u.update_id), from: String(cb.from.id), replyTo: String(cb.message.chat.id), at: new Date(), buttonId: cb.data, callbackId: cb.id });
        continue;
      }
      const m = u.message;
      if (!m || m.chat.type !== 'private' || !m.from || m.from.is_bot) continue;
      const base = { kind: 'telegram' as const, providerMessageId: String(u.update_id), from: String(m.from.id), replyTo: String(m.chat.id), at: new Date(m.date * 1000) };
      if (m.document) out.push({ ...base, files: [{ mediaId: m.document.file_id, filename: m.document.file_name ?? null, mimeType: m.document.mime_type ?? null }], caption: m.caption });
      else if (m.photo?.length) {
        const best = [...m.photo].sort((a, b) => b.width * b.height - a.width * a.height)[0]!;
        out.push({ ...base, files: [{ mediaId: best.file_id, filename: null, mimeType: 'image/jpeg' }], caption: m.caption });
      } else if (typeof m.text === 'string') out.push({ ...base, text: m.text });
    }
    return out;
  }

  async send(to: string, out: Out, authority: SendAuthority): Promise<SendResult> {
    // Internal only: never a customer or partner, with or without an approval.
    if (authority.audience !== 'person') return { ok: false, error: 'Telegram is an internal channel: it cannot send to an outside party' };
    if (out.kind === 'template') return { ok: false, error: 'Telegram has no templates' };
    const body: Record<string, unknown> = { chat_id: to, text: clip(out.kind === 'link' ? out.text : out.text, 4096), disable_web_page_preview: true };
    if (out.kind === 'buttons') body.reply_markup = { inline_keyboard: out.buttons.slice(0, 6).map((b) => [{ text: clip(b.title, 40), callback_data: b.id.slice(0, 64) }]) };
    else if (out.kind === 'list') body.reply_markup = { inline_keyboard: out.rows.slice(0, 10).map((r) => [{ text: clip(r.description ? `${r.title} · ${r.description}` : r.title, 60), callback_data: r.id.slice(0, 64) }]) };
    else if (out.kind === 'link') {
      if (isPublicHttps(out.url)) body.reply_markup = { inline_keyboard: [[{ text: clip(out.label, 40), url: out.url }]] };
      else body.text = clip(`${out.text}\n${out.url}`, 4096); // Telegram refuses a button to a local address: send it as text so it is never lost
    }
    try {
      const r = await this.http.request(this.url('sendMessage'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: { message_id?: number }; description?: string };
      if (!r.ok || !j.ok) { console.warn(`telegram: send failed (${r.status}) ${this.scrub(String(j.description ?? ''))}`); return { ok: false, error: this.scrub(String(j.description ?? `HTTP ${r.status}`)) }; }
      return { ok: true, providerMessageId: String(j.result?.message_id ?? '') };
    } catch (e) {
      console.warn(`telegram: send failed: ${this.scrub((e as Error).message)}`);
      return { ok: false, error: this.scrub((e as Error).message) };
    }
  }

  /** The bot's @username, for the "open in Telegram" link on the Account page. TELEGRAM_BOT_USERNAME wins; otherwise getMe, once. */
  private username: string | null | undefined;
  async botUsername(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
    const set = env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '');
    if (set) return set;
    if (this.username !== undefined) return this.username;
    try {
      const r = (await (await this.http.request(this.url('getMe'), { timeoutMs: 5000 })).json()) as { ok?: boolean; result?: { username?: string } };
      this.username = r.ok ? r.result?.username ?? null : null;
    } catch { this.username = null; }
    return this.username;
  }

  async acknowledge(msg: InboundMessage): Promise<void> {
    if (!msg.callbackId) return;
    await this.http.request(this.url('answerCallbackQuery'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ callback_query_id: msg.callbackId }) }).catch(() => undefined);
  }

  async fetchMedia(file: { mediaId: string }): Promise<{ bytes: Uint8Array; mimeType: string | null }> {
    const meta = (await (await this.http.request(this.url('getFile'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file_id: file.mediaId }) })).json()) as { ok?: boolean; result?: { file_path?: string; file_size?: number } };
    const p = meta.result?.file_path;
    if (!meta.ok || !p) throw new Error('telegram: the file is not available');
    if ((meta.result?.file_size ?? 0) > 20 * 1024 * 1024) throw new Error('telegram: the file is over the 20 MB a bot can download');
    const r = await this.http.request(`${this.cfg.apiBase ?? 'https://api.telegram.org'}/file/bot${this.cfg.token}/${p}`);
    if (!r.ok) throw new Error(`telegram: could not download the file (${r.status})`);
    return { bytes: await r.bytes(), mimeType: null };
  }
}
