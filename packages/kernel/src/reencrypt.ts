import { withoutTenant, withTenant, type Db } from '@marsa/db';
import { audit } from './audit.ts';
import { keyIdOf, loadKeyring, needsReencrypt, open, seal, type KeyPurpose } from './keyring.ts';

/**
 * The re-encrypt job (D-57): moves every encrypted value to the active key of its purpose, so a key can be rotated and then dropped.
 * It lists the places that hold encrypted values (below; add a row here when something new is stored encrypted, a test fails if a
 * `*_ciphertext` column is missing from this list). It never logs a value or a key; a value that cannot be opened is counted and named by
 * table and id only, and left as it is. Safe to run again and to run while the app is live: a row is changed only if it still holds the
 * value that was read.
 */
export const ENCRYPTED_COLUMNS: ReadonlyArray<{ purpose: KeyPurpose; table: string; idColumn: string; column: string }> = [
  { purpose: 'MFA', table: 'user_mfa', idColumn: 'user_id', column: 'secret_ciphertext' },
  { purpose: 'MAIL', table: 'mailbox', idColumn: 'id', column: 'token_ciphertext' },
  { purpose: 'MAIL', table: 'mailbox', idColumn: 'id', column: 'password_ciphertext' },
];

async function tenantIds(db: Db, only?: string): Promise<string[]> {
  return withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE ($1::uuid IS NULL OR tenant_id = $1) ORDER BY tenant_id`, [only ?? null])).rows.map((r) => r.tenant_id as string));
}

export interface KeyUse { table: string; column: string; keyId: string; count: number }

/** How many values each key seals (by the id the value names; UNVERSIONED = from before key ids). Opens nothing. */
export async function keyStatus(db: Db, opts: { tenant?: string } = {}): Promise<KeyUse[]> {
  const counts = new Map<string, number>();
  for (const t of await tenantIds(db, opts.tenant)) {
    await withTenant(db, t, async (tx) => {
      for (const c of ENCRYPTED_COLUMNS) {
        for (const r of (await tx.query(`SELECT ${c.column} AS v FROM ${c.table} WHERE ${c.column} IS NOT NULL`)).rows) {
          const k = `${c.table}\t${c.column}\t${keyIdOf(r.v as string) ?? 'unreadable'}`;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
      }
    });
  }
  return [...counts].map(([k, count]) => { const [table, column, keyId] = k.split('\t'); return { table: table!, column: column!, keyId: keyId!, count }; })
    .sort((a, b) => (a.table + a.column + a.keyId).localeCompare(b.table + b.column + b.keyId));
}

export interface ReencryptResult { scanned: number; alreadyCurrent: number; rewritten: number; changedMeanwhile: number; failed: Array<{ table: string; column: string; id: string; reason: string }> }

export async function reencryptAll(db: Db, env: NodeJS.ProcessEnv = process.env, opts: { dryRun?: boolean; tenant?: string } = {}): Promise<ReencryptResult> {
  for (const p of new Set(ENCRYPTED_COLUMNS.map((c) => c.purpose))) {
    if (!loadKeyring(p, env).active) throw new Error(`no ${p} key is configured: nothing can be re-encrypted`);
  }
  const out: ReencryptResult = { scanned: 0, alreadyCurrent: 0, rewritten: 0, changedMeanwhile: 0, failed: [] };
  for (const t of await tenantIds(db, opts.tenant)) {
    const tenantTally = { rewritten: 0, failed: 0 };
    await withTenant(db, t, async (tx) => {
      for (const c of ENCRYPTED_COLUMNS) {
        const rows = (await tx.query(`SELECT ${c.idColumn}::text AS id, ${c.column} AS v FROM ${c.table} WHERE ${c.column} IS NOT NULL`)).rows;
        for (const r of rows) {
          out.scanned++;
          const old = r.v as string;
          if (!needsReencrypt(c.purpose, old, env)) { out.alreadyCurrent++; continue; }
          let next: string;
          try { next = seal(c.purpose, open(c.purpose, old, env).plaintext, env); }
          catch (e) { out.failed.push({ table: c.table, column: c.column, id: r.id, reason: e instanceof Error ? e.message : 'cannot be opened' }); tenantTally.failed++; continue; }
          if (opts.dryRun) { out.rewritten++; continue; }
          const res = await tx.query(`UPDATE ${c.table} SET ${c.column} = $3 WHERE ${c.idColumn} = $1::uuid AND ${c.column} = $2`, [r.id, old, next]);
          if (res.rowCount) { out.rewritten++; tenantTally.rewritten++; } else out.changedMeanwhile++;
        }
      }
      if (!opts.dryRun && (tenantTally.rewritten || tenantTally.failed)) {
        await audit(tx, { actor: 'system:key-rotation', action: 'keys.reencrypt', entity: 'tenant', entityId: t, data: { rewritten: tenantTally.rewritten, failed: tenantTally.failed } });
      }
    });
  }
  return out;
}
