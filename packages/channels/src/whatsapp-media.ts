import { createHash } from 'node:crypto';
import { ChannelError, type MediaSource } from './types.ts';
import { graphBase } from './whatsapp-cloud.ts';

/** The largest forwarded file read, the same limit as a web upload. */
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

export interface WhatsAppMediaConfig {
  accessToken: string;
  graphVersion: string;
  /** For tests: a fake Graph API. Its host is then also allowed for downloads. */
  fetch?: typeof fetch;
  baseUrl?: string;
  maxBytes?: number;
}

/** Hosts Meta serves media from. The token is sent to these only. */
const META_MEDIA_HOSTS = ['fbsbx.com', 'facebook.com', 'whatsapp.net'];

/** The download URL is Meta's (or the configured fake's): https and a known host, or the token would leak. */
export function allowedMediaUrl(raw: string, baseUrl?: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (baseUrl) {
    try { if (u.host === new URL(baseUrl).host) return true; } catch { /* a bad baseUrl allows nothing extra */ }
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return META_MEDIA_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/**
 * Meta's sha256 for a media file. Meta's documentation shows it as a hex string on GET /{media-id}, while webhook
 * payloads have been seen carrying base64; we cannot be sure which one a given response uses, so both are accepted.
 * The check itself is never skipped when Meta gives a hash.
 */
export function sha256Matches(bytes: Uint8Array, given: string): boolean {
  const digest = createHash('sha256').update(bytes).digest();
  const g = given.trim();
  return g.toLowerCase() === digest.toString('hex') || g === digest.toString('base64') || g === digest.toString('base64url');
}

/**
 * Reads a forwarded document or photo from WhatsApp: GET /{version}/{media-id} with the token gives a short-lived
 * URL, type, size and hash; then GET that URL with the token gives the bytes. Errors never carry the token or the
 * URL (they end up in logs).
 */
export class WhatsAppMedia implements MediaSource {
  constructor(private readonly cfg: WhatsAppMediaConfig) {}

  async fetch(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string | null }> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(mediaId)) throw new ChannelError('not a WhatsApp media id');
    const max = this.cfg.maxBytes ?? MAX_MEDIA_BYTES;
    const auth = { authorization: `Bearer ${this.cfg.accessToken}` };
    const doFetch = this.cfg.fetch ?? fetch;

    let res: Response;
    try {
      res = await doFetch(`${graphBase(this.cfg)}/${this.cfg.graphVersion}/${mediaId}`, { headers: auth, signal: AbortSignal.timeout(15_000) });
    } catch { throw new ChannelError('WhatsApp media could not be reached'); }
    const meta = (await res.json().catch(() => ({}))) as { url?: string; mime_type?: string; sha256?: string; file_size?: number | string; error?: { code?: number } };
    if (!res.ok || typeof meta.url !== 'string') throw new ChannelError(`WhatsApp did not give the media (HTTP ${res.status})`, res.status, meta.error?.code ?? null);
    if (!allowedMediaUrl(meta.url, this.cfg.baseUrl)) throw new ChannelError('WhatsApp gave a media address on an unexpected host');
    const declared = meta.file_size === undefined ? null : Number(meta.file_size);
    if (declared !== null && Number.isFinite(declared) && declared > max) throw new ChannelError(`the file is over ${Math.round(max / 1024 / 1024)} MB`);

    let file: Response;
    try {
      // A redirect is followed; fetch drops the authorization header on a cross-origin redirect, so the token stays
      // with Meta's host, and the size and hash checks below still hold for whatever comes back.
      file = await doFetch(meta.url, { headers: auth, signal: AbortSignal.timeout(60_000) });
    } catch { throw new ChannelError('the WhatsApp file could not be downloaded'); }
    if (!file.ok) throw new ChannelError(`the WhatsApp file could not be downloaded (HTTP ${file.status})`, file.status);
    const length = Number(file.headers.get('content-length') ?? NaN);
    if (Number.isFinite(length) && length > max) throw new ChannelError(`the file is over ${Math.round(max / 1024 / 1024)} MB`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength > max) throw new ChannelError(`the file is over ${Math.round(max / 1024 / 1024)} MB`);
    if (declared !== null && Number.isFinite(declared) && bytes.byteLength !== declared) throw new ChannelError('the WhatsApp file is not the size WhatsApp gave');
    if (meta.sha256 && !sha256Matches(bytes, meta.sha256)) throw new ChannelError('the WhatsApp file does not match the hash WhatsApp gave');
    return { bytes, mimeType: meta.mime_type?.trim() || file.headers.get('content-type')?.split(';')[0]?.trim() || null };
  }
}
