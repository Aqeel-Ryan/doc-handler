import type { Tx } from '@spot/db';
import { bsuidHmac } from './keys.ts';

/**
 * THE STOP RECORD (round 5.0; the owner, 9 Dec 2026: "A STOP is kept as a keyed hash only, also for a number not yet held and while the line is off"). A customer's STOP is final for templates (the owner,
 * round 4.3). The number's own row (wa_party) is deleted 90 days after its last message unless a person linked it to a customer contact (./purge.ts), so the STOP is ALSO kept here, apart from it, as the
 * keyed hash only: the number's hash (WA_PHONE_KEY, the same hash wa_party is found by) or the hash of Meta's username id; when, and whether the words were unsure. No number, no name, no text, ever.
 * Kept for good (nothing deletes a row: the app role has no DELETE on it). Every template check consults it (./outgoing.ts sendTarget); a number that writes again later starts stopped (./store.ts).
 */
export interface StopKeys { numberHmac: string | null; bsuid: string | null }
export interface StopRecord { at: Date; unsure: boolean }

/** The hashes a STOP is kept under: the number's, and the username id's when Meta gave one. */
export const stopHashes = (k: StopKeys): string[] => [k.numberHmac, k.bsuid ? bsuidHmac(k.bsuid) : null].filter((x): x is string => !!x);

/** Records a STOP under the hashes. Never backwards: a late, older STOP never moves the time before a newer one, and a definite stop is never lowered to unsure. */
export async function recordStopHash(tx: Tx, k: StopKeys, at: Date, stop: 'stop' | 'unsure'): Promise<number> {
  let n = 0;
  for (const h of stopHashes(k)) {
    await tx.query(
      `INSERT INTO wa_stop_hash (tenant_id, key_hash, stopped_at, unsure) VALUES (app_current_tenant(), $1, $2, $3)
       ON CONFLICT (tenant_id, key_hash) DO UPDATE SET stopped_at = greatest(wa_stop_hash.stopped_at, EXCLUDED.stopped_at), unsure = wa_stop_hash.unsure AND EXCLUDED.unsure`,
      [h, at, stop === 'unsure']);
    n++;
  }
  return n;
}

/** The STOP kept for these keys (the latest of them), or null. */
export async function stopRecordOf(tx: Tx, k: StopKeys): Promise<StopRecord | null> {
  const hashes = stopHashes(k);
  if (!hashes.length) return null;
  const r = (await tx.query(`SELECT max(stopped_at) AS at, bool_and(unsure) AS unsure FROM wa_stop_hash WHERE key_hash = ANY($1::text[])`, [hashes])).rows[0];
  return r?.at ? { at: new Date(r.at), unsure: r.unsure === true } : null;
}
