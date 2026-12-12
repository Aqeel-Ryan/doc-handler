// Test helper: opens the operator's sealed authenticator secret the way the sign-in does (so a test can make a right code). Never used by product code.
import { open } from '@spot/kernel';
import type { OperatorDb } from '../src/index.ts';

export async function openOperatorSecretForTest(db: OperatorDb, operatorId: string): Promise<string> {
  const m = (await db.query(`SELECT secret_ciphertext FROM operator_mfa WHERE operator_id = $1`, [operatorId])).rows[0];
  return open('MFA', m.secret_ciphertext, process.env, `operator-mfa:${operatorId}`).plaintext;
}
