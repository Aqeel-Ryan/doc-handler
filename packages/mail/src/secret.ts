import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Mailbox secrets at rest (Google tokens, IMAP passwords): AES-256-GCM with MAIL_TOKEN_KEY (32 bytes, base64).
 * Record format "v1.<iv>.<tag>.<ciphertext>", all base64. Never logged; never returned to the browser.
 */

export function mailKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const k = env.MAIL_TOKEN_KEY ? Buffer.from(env.MAIL_TOKEN_KEY, 'base64') : null;
  return k && k.length === 32 ? k : null;
}

export function encryptJson(value: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const key = mailKey(env);
  if (!key) throw new Error('MAIL_TOKEN_KEY is not set');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}

export function decryptJson<T>(s: string, env: NodeJS.ProcessEnv = process.env): T {
  const key = mailKey(env);
  if (!key) throw new Error('MAIL_TOKEN_KEY is not set');
  const [v, iv, tag, body] = s.split('.');
  if (v !== 'v1' || !iv || !tag || !body) throw new Error('unreadable token record');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8'));
}
