import { createHmac, randomBytes } from 'node:crypto';
import type { Tx } from '@spot/db';
import { open, seal } from '../keyring.ts';
import { fullKey } from '../ports/port-resolver.ts';

/**
 * THE EXACT-TEXT KEY (docs/plans/LEARNING.md section 7). The normalised phrase is hashed with HMAC-SHA256 under a PER-COMPANY secret, so a leaked table shows hashes, not mail, and two companies
 * never share a key. The secret is random, made on first use, sealed with the kernel keyring (bound to its row) and backed up with the other keys: lose it and every entry stops matching, which is safe
 * (nothing is suggested until it is learned again).
 *
 * Normalisation: Arabic-Indic digits become digits; then the same folding the place resolver uses (accents and Arabic vowel marks dropped, one alef, alef maksura as ya, ta marbuta as ha, case, punctuation and
 * whitespace collapsed). No stemming, no translation, no fuzzy match: two phrases make one key only when they differ in nothing but those.
 */
const DIGITS = /[٠-٩۰-۹]/g;
const digitOf = (d: string): string => String(d.charCodeAt(0) >= 0x06f0 ? d.charCodeAt(0) - 0x06f0 : d.charCodeAt(0) - 0x0660);
export function normalisePhrase(s: string): string {
  return fullKey(s.slice(0, 300).replace(DIGITS, digitOf));
}

async function tenantOf(tx: Tx): Promise<string> { return (await tx.query(`SELECT app_current_tenant() AS t`)).rows[0].t as string; }

/**
 * The company's secret (32 bytes), sealed with its OWN keyring purpose (LEARNING_KEY). `create: false` is the read-only way (what a screen's request uses): no row, no key, or a key that does not open it all mean
 * null, and null means no suggestions. Only a review (`create: true`) ever makes the secret.
 */
export async function companySecret(tx: Tx, o: { create?: boolean } = {}): Promise<Buffer | null> {
  try {
    const tenant = await tenantOf(tx);
    const bind = `learning_secret:${tenant}`;
    let row = (await tx.query(`SELECT sealed FROM learning_secret`)).rows[0];
    if (!row) {
      if (!o.create) return null;
      await tx.query(`INSERT INTO learning_secret (tenant_id, sealed) VALUES (app_current_tenant(), $1) ON CONFLICT (tenant_id) DO NOTHING`, [seal('LEARN', randomBytes(32).toString('base64'), process.env, bind)]);
      row = (await tx.query(`SELECT sealed FROM learning_secret`)).rows[0];
    }
    return Buffer.from(open('LEARN', row.sealed as string, process.env, bind).plaintext, 'base64');
  } catch { return null; }   // no learning key (or a lost one): nothing is learned or suggested, and nothing fails
}

/** HMAC-SHA256 of the NORMALISED phrase under the company secret, as 64 hex characters. null when the phrase has nothing left after normalising, or there is no secret to key it with. */
export async function keyHash(tx: Tx, phrase: string, o: { create?: boolean } = {}): Promise<string | null> {
  const n = normalisePhrase(phrase);
  if (n.length < 1) return null;
  const secret = await companySecret(tx, o);
  return secret ? createHmac('sha256', secret).update(n).digest('hex') : null;
}

/** A sender (an email address or its domain) as a context reference: a hash, never the address. */
export async function senderRef(tx: Tx, sender: string, o: { create?: boolean } = {}): Promise<string | null> {
  const s = sender.trim().toLowerCase();
  if (!s) return null;
  const secret = await companySecret(tx, o);
  return secret ? createHmac('sha256', secret).update(`sender:${s}`).digest('hex').slice(0, 32) : null;
}
