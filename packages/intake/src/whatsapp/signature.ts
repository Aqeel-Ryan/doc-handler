import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Meta signs every webhook body with the app secret: X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the RAW body> (WHATSAPP-INBOX 4.5 and 10). The check is on the exact bytes received, in constant time.
 * A missing, malformed or wrong signature is refused before anything in the body is read.
 */
export function validSignature(raw: Uint8Array, header: string | string[] | undefined, secret: string): boolean {
  const h = (Array.isArray(header) ? header[0] : header)?.trim() ?? '';
  const m = /^sha256=([0-9a-fA-F]{64})$/.exec(h);
  if (!m || !secret) return false;
  const want = createHmac('sha256', secret).update(raw).digest();
  const got = Buffer.from(m[1]!, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The signature header for a body (the in-test fake of Meta and the browser test stack sign with it). */
export const signBody = (raw: Uint8Array | string, secret: string): string => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

/** The registry keeps only the hash of a line's webhook key (the key is in the webhook address Meta is given). */
export const keyHash = (key: string): string => createHash('sha256').update(`marsa:wa-key:${key}`).digest('hex');

/** The webhook handshake: Meta sends hub.verify_token; the line keeps only its hash. */
export const verifyHash = (value: string): string => createHash('sha256').update(`marsa:wa-verify:${value}`).digest('hex');
export function sameVerify(value: string, hash: string | null): boolean {
  if (!hash || !value) return false;
  const a = Buffer.from(verifyHash(value), 'hex'), b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
