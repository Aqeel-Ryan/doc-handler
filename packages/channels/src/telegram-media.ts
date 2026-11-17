import { TelegramBot, telegramBase } from './telegram-bot.ts';
import { ChannelError, MediaTooLarge, type MediaSource } from './types.ts';

/** The cloud Bot API serves files up to 20 MB through getFile. */
export const TELEGRAM_MEDIA_MAX_BYTES = 20 * 1024 * 1024;

export interface TelegramMediaConfig {
  token: string;
  /** For tests: a fake Bot API (its host is then the only other host allowed for downloads). */
  fetch?: typeof fetch;
  baseUrl?: string;
  maxBytes?: number;
}

/** Telegram's file host is the only host a download may go to: the URL holds the bot token. */
export function allowedTelegramFileUrl(raw: string, baseUrl?: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.username || u.password) return false;
  const allowed = new URL(telegramBase({ baseUrl }));
  return u.protocol === allowed.protocol && u.host === allowed.host;
}

/**
 * Reads a forwarded file from Telegram: getFile gives a file_path, then GET <base>/file/bot<token>/<file_path> gives the
 * bytes. The URL holds the bot token, so it is never logged, stored or put in an error: every error here is a fixed
 * sentence plus an HTTP status.
 */
export class TelegramMedia implements MediaSource {
  readonly maxBytes: number;
  private readonly bot: TelegramBot;
  constructor(private readonly cfg: TelegramMediaConfig) {
    this.maxBytes = cfg.maxBytes ?? TELEGRAM_MEDIA_MAX_BYTES;
    this.bot = new TelegramBot({ token: cfg.token, fetch: cfg.fetch, baseUrl: cfg.baseUrl });
  }

  async fetch(fileId: string): Promise<{ bytes: Uint8Array; mimeType: string | null }> {
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(fileId)) throw new ChannelError('not a Telegram file id');
    const max = this.maxBytes;
    let meta: { file_path?: string; file_size?: number };
    try {
      meta = await this.bot.call<{ file_path?: string; file_size?: number }>('getFile', { file_id: fileId });
    } catch (e) {
      // Telegram refuses getFile for a file over 20 MB ("file is too big"): that is the limit, not a fetch failure.
      if (e instanceof ChannelError && /too big/i.test(e.message)) throw new MediaTooLarge(max);
      throw new ChannelError('Telegram did not give the file', e instanceof ChannelError ? e.status : null, e instanceof ChannelError ? e.providerCode : null);
    }
    if (typeof meta.file_size === 'number' && meta.file_size > max) throw new MediaTooLarge(max);
    const filePath = meta.file_path;
    if (typeof filePath !== 'string' || !/^[A-Za-z0-9_\-./]{1,256}$/.test(filePath) || filePath.startsWith('/') || filePath.split('/').includes('..')) {
      throw new ChannelError('Telegram gave no usable file path');
    }
    const url = `${telegramBase(this.cfg)}/file/bot${this.cfg.token}/${filePath}`;
    if (!allowedTelegramFileUrl(url, this.cfg.baseUrl)) throw new ChannelError('Telegram file address is on an unexpected host');

    let res: Response;
    try { res = await (this.cfg.fetch ?? fetch)(url, { signal: AbortSignal.timeout(60_000), redirect: 'error' }); } catch {
      throw new ChannelError('the Telegram file could not be downloaded');
    }
    if (!res.ok) throw new ChannelError(`the Telegram file could not be downloaded (HTTP ${res.status})`, res.status);
    const length = Number(res.headers.get('content-length') ?? NaN);
    if (Number.isFinite(length) && length > max) throw new MediaTooLarge(max);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > max) throw new MediaTooLarge(max);
    if (typeof meta.file_size === 'number' && bytes.byteLength !== meta.file_size) throw new ChannelError('the Telegram file is not the size Telegram gave');
    const type = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? null;
    // Telegram serves files as octet-stream: the type comes from the message (intake uses it), not from here.
    return { bytes, mimeType: type && type !== 'application/octet-stream' ? type : null };
  }
}
