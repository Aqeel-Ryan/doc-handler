import { createHmac } from 'node:crypto';
import { open, seal } from '@spot/kernel';

/**
 * The WhatsApp customer line's sealed values (decision 33; WHATSAPP-INBOX section 10). Message text, a customer's number, a profile name and a line's token and app secret are sealed with the WA key ring
 * (WA_TOKEN_KEY / WA_TOKEN_KEYS / WA_TOKEN_KEY_ACTIVE, packages/kernel/src/keyring.ts), each record BOUND to its row (a record copied into another row does not open). A number is found again by a keyed hash
 * (WA_PHONE_KEY, 32 bytes base64): a phone number space is small, so a plain hash could be reversed. Nothing here logs a value.
 */
export class WaNotConfigured extends Error { constructor(what: string) { super(`the WhatsApp line is not set up on this server (${what} is missing)`); this.name = 'WaNotConfigured'; } }

/** The row a sealed record belongs to: table, column and id. */
export const waBind = (table: 'wa_message' | 'wa_party' | 'whatsapp_connection' | 'whatsapp_identity' | 'wa_staff_event' | 'wa_staff_press', column: string, id: string): string => `${table}.${column}:${id}`;

export const sealWa = (text: string, bind: string, env: NodeJS.ProcessEnv = process.env): string => seal('WA', text, env, bind);
/** The plain text of a sealed record, or null for none. A record that does not open (a wrong key, another row) is null and never throws into a list. */
export function openWa(sealed: string | null | undefined, bind: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!sealed) return null;
  try { return open('WA', sealed, env, bind).plaintext; } catch { return null; }
}

/** The digits of a number (Meta's wa_id is digits already; a typed one may carry + and spaces). */
export const digitsOf = (n: string): string => n.replace(/\D+/g, '');

function phoneKey(env: NodeJS.ProcessEnv): Buffer {
  const k = env.WA_PHONE_KEY;
  if (!k) throw new WaNotConfigured('WA_PHONE_KEY');
  const b = Buffer.from(k, 'base64');
  if (b.length !== 32) throw new WaNotConfigured('WA_PHONE_KEY of 32 bytes');
  return b;
}
/** The keyed hash a number is found by. */
export const numberHmac = (n: string, env: NodeJS.ProcessEnv = process.env): string => createHmac('sha256', phoneKey(env)).update(digitsOf(n)).digest('hex');
/** The keyed hash of Meta's username id (a customer who hides the number), for the STOP record only (round 5.0): the same key, a different input space, so it never equals a number's hash. */
export const bsuidHmac = (bsuid: string, env: NodeJS.ProcessEnv = process.env): string => createHmac('sha256', phoneKey(env)).update(`bsuid:${bsuid}`).digest('hex');

/** Both keys are set: the line can store what it receives. Without them the webhook answers 503 and nothing is kept. */
export function waKeysReady(env: NodeJS.ProcessEnv = process.env): boolean {
  try { phoneKey(env); return !!(env.WA_TOKEN_KEY || env.WA_TOKEN_KEYS); } catch { return false; }
}

/** A number as a person sees it in a list: only the last four digits ("+••• 1234"). The whole number is shown only in a chat the person opened. */
export const maskedNumber = (n: string | null): string => (n ? `+••• ${digitsOf(n).slice(-4)}` : '');

/** A file's bytes, sealed like message text (the WA key ring, bound to its row): what the object store keeps is ciphertext only. */
export const sealBytes = (bytes: Uint8Array, bind: string, env: NodeJS.ProcessEnv = process.env): Uint8Array => new TextEncoder().encode(seal('WA', Buffer.from(bytes).toString('base64'), env, bind));
/** The bytes of a sealed file; throws when it does not open (a wrong key, another row, a changed object). */
export const openBytes = (sealed: Uint8Array, bind: string, env: NodeJS.ProcessEnv = process.env): Uint8Array => new Uint8Array(Buffer.from(open('WA', new TextDecoder().decode(sealed), env, bind).plaintext, 'base64'));
