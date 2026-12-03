import { activeKey, open, seal } from '@spot/kernel';

/**
 * Mailbox secrets at rest (Google and Outlook tokens, IMAP passwords): AES-256-GCM through the versioned key ring in @spot/kernel
 * (keyring.ts, D-57). Record format "v2.<keyId>.<iv>.<tag>.<ciphertext>"; records written before key ids ("v1.iv.tag.ct") still open.
 * Keys: MAIL_TOKEN_KEY (32 bytes, base64) and optionally MAIL_TOKEN_KEYS / MAIL_TOKEN_KEY_ACTIVE for a rotation. Never logged; never
 * returned to the browser.
 */

/** The key that seals new records, or null when mailbox connections are not set up. Also signs the OAuth state. */
export function mailKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  return activeKey('MAIL', env);
}

/** `bind` is the address of the row the value lives in ("mailbox.token:<id>", "mailbox.password:<id>"): the record opens only there (MARSA-SEC-039). */
export function encryptJson(value: unknown, bind: string, env: NodeJS.ProcessEnv = process.env): string {
  return seal('MAIL', JSON.stringify(value), env, bind);
}

export function decryptJson<T>(s: string, bind: string, env: NodeJS.ProcessEnv = process.env): T {
  return JSON.parse(open('MAIL', s, env, bind).plaintext);
}
