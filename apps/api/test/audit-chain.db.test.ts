import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAuditVerification } from '@marsa/access';
import { createPool, withoutTenant, withTenant, type Db, type Tx } from '@marsa/db';
import { audit, verifyChain, type ChainReport } from '@marsa/kernel';
import { newTenant, setupDb } from './helpers.ts';

// The audit log's hash chain (D-58): every entry is linked as it is written, verification passes on honest data and names the break in
// each kind of tampering. Tampering is done as the schema OWNER (the strongest attacker the app role is not), inside a transaction that is
// ROLLED BACK, so the shared test database never holds a broken chain.
let db: Db;
let ownerPool: Db;
let owner: Tx;
type Q = (sql: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
beforeAll(async () => { db = await setupDb(); ownerPool = createPool(process.env.DATABASE_OWNER_URL); owner = await ownerPool.connect(); });
afterAll(async () => { owner.release(); await ownerPool.end(); await db.end(); });

async function company(n = 6): Promise<string> {
  const t = await newTenant(db);
  for (let i = 0; i < n; i++) await withTenant(db, t, (tx) => audit(tx, { actor: 'user:test', action: `thing.${i}`, entity: 'shipment', entityId: String(i), data: { n: i, note: 'ünïcode ✓', nested: { a: [1, 2, { b: null }] } } }));
  return t;
}
/** Runs `tamper` as the owner for one company, verifies in the same transaction, and rolls everything back. */
async function tampered(t: string, tamper: (q: Q) => Promise<void>, opts: { fromCheckpoint?: boolean } = {}): Promise<ChainReport> {
  await owner.query('BEGIN');
  try {
    await owner.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]);
    await tamper((sql, p) => owner.query(sql, p));
    return await verifyChain(owner, t, opts);
  } finally { await owner.query('ROLLBACK'); }
}
const kinds = (r: ChainReport) => [...new Set(r.breaks.map((b) => b.kind))].sort();
const seqOf = async (t: string, n: number) => (await withTenant(db, t, async (tx) => (await tx.query(`SELECT entry_id, seq FROM audit_chain ORDER BY seq`)).rows))[n - 1] as unknown as { entry_id: string; seq: string };

describe('hash chain of the audit log', () => {
  it('links every entry as it is written, in order, each to the one before; an honest log verifies', async () => {
    const t = await company(6);
    const rows = await withTenant(db, t, async (tx) => (await tx.query(`SELECT seq, encode(prev_hash, 'hex') AS prev, encode(hash, 'hex') AS hash FROM audit_chain ORDER BY seq`)).rows);
    expect(rows.map((r) => Number(r.seq))).toEqual(rows.map((_, i) => i + 1));
    expect(rows.length).toBeGreaterThanOrEqual(6); // newTenant itself audits
    expect(rows[0]!.prev).toBe('0'.repeat(64));
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.prev).toBe(rows[i - 1]!.hash);
    const rep = await withTenant(db, t, (tx) => verifyChain(tx, t));
    expect(rep).toMatchObject({ ok: true, breaks: [], headSeq: rows.length });
    expect(rep.headHash).toBe(rows[rows.length - 1]!.hash);
  });

  it('companies are chained apart: another company writing does not change this one', async () => {
    const a = await company(2), b = await company(2);
    const head = async (t: string) => (await withTenant(db, t, async (tx) => (await tx.query(`SELECT seq, encode(hash,'hex') AS h FROM audit_chain_head`)).rows[0]));
    const before = await head(a);
    await withTenant(db, b, (tx) => audit(tx, { actor: 'user:test', action: 'more', entity: 'x' }));
    expect(await head(a)).toEqual(before);
  });

  it('concurrent writers in one company still make one unbroken chain', async () => {
    const t = await newTenant(db);
    await Promise.all(Array.from({ length: 12 }, (_, i) => withTenant(db, t, async (tx) => { await audit(tx, { actor: 'user:test', action: `par.${i}`, entity: 'x' }); await audit(tx, { actor: 'user:test', action: `par2.${i}`, entity: 'x' }); })));
    const rep = await withTenant(db, t, (tx) => verifyChain(tx, t));
    expect(rep.ok).toBe(true);
    expect(rep.headSeq).toBeGreaterThanOrEqual(24);
  });

  it('detects an entry that was changed (the data of one row)', async () => {
    const t = await company();
    const target = await seqOf(t, 3);
    const rep = await tampered(t, async (q) => {
      await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`);
      await q(`UPDATE audit_entry SET data = '{"n": 999}' WHERE id = $1`, [target.entry_id]);
      await q(`ALTER TABLE audit_entry ENABLE TRIGGER audit_entry_no_update`);
    });
    expect(rep.ok).toBe(false);
    expect(kinds(rep)).toEqual(['entry_changed']);
    expect(rep.breaks[0]!).toMatchObject({ seq: 3, entryId: Number(target.entry_id) });
  });

  it('detects a changed actor, action or time too', async () => {
    const t = await company();
    for (const set of [`actor = 'user:someone-else'`, `action = 'thing.renamed'`, `at = at + interval '1 second'`]) {
      const target = await seqOf(t, 2);
      const rep = await tampered(t, async (q) => {
        await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`);
        await q(`UPDATE audit_entry SET ${set} WHERE id = $1`, [target.entry_id]);
      });
      expect(kinds(rep), set).toEqual(['entry_changed']);
    }
  });

  it('detects an entry that was deleted', async () => {
    const t = await company();
    const target = await seqOf(t, 4);
    const rep = await tampered(t, async (q) => {
      await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`);
      await q(`ALTER TABLE audit_chain DROP CONSTRAINT audit_chain_entry_id_fkey`); // the owner can drop the foreign key too (rolled back with the rest)
      await q(`DELETE FROM audit_entry WHERE id = $1`, [target.entry_id]);
    });
    expect(kinds(rep)).toEqual(['entry_missing']);
    expect(rep.breaks[0]!.seq).toBe(4);
  });

  it('detects an entry deleted together with its link (the chain skips a number and no longer continues)', async () => {
    const t = await company();
    const target = await seqOf(t, 3);
    const rep = await tampered(t, async (q) => {
      await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`);
      await q(`ALTER TABLE audit_chain DISABLE TRIGGER audit_chain_no_change`);
      await q(`DELETE FROM audit_chain WHERE entry_id = $1`, [target.entry_id]);
      await q(`DELETE FROM audit_entry WHERE id = $1`, [target.entry_id]);
    });
    expect(rep.ok).toBe(false);
    expect(kinds(rep)).toContain('link_broken');
  });

  it('detects an entry written around the trigger (no link)', async () => {
    const t = await company();
    const rep = await tampered(t, async (q) => {
      await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_chain`);
      await q(`INSERT INTO audit_entry (tenant_id, actor, action, entity) VALUES ($1, 'user:forged', 'forged.entry', 'x')`, [t]);
    });
    expect(kinds(rep)).toEqual(['unchained_entry']);
  });

  it('detects the end of the chain being cut off (the newest entries and links removed)', async () => {
    const t = await company();
    const rows = await withTenant(db, t, async (tx) => (await tx.query(`SELECT entry_id FROM audit_chain ORDER BY seq DESC LIMIT 2`)).rows);
    const rep = await tampered(t, async (q) => {
      await q(`ALTER TABLE audit_chain DROP CONSTRAINT audit_chain_entry_id_fkey`);
      await q(`ALTER TABLE audit_chain DISABLE TRIGGER audit_chain_no_change`);
      await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`);
      for (const r of rows) {
        await q(`DELETE FROM audit_chain WHERE entry_id = $1`, [r.entry_id]);
        await q(`DELETE FROM audit_entry WHERE id = $1`, [r.entry_id]);
      }
    });
    expect(kinds(rep)).toEqual(['head_mismatch']);
  });

  it('a rewrite with every hash recomputed passes the chain itself, but is caught once a checkpoint remembers the old hash', async () => {
    const rewriteFor = (entryId: string) => async (q: Q) => {
      await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`);
      await q(`ALTER TABLE audit_chain DISABLE TRIGGER audit_chain_no_change`);
      await q(`UPDATE audit_entry SET data = '{"n": 123}' WHERE id = $1`, [entryId]);
      // recompute every link from the changed row on, and the head: the attacker knows the algorithm
      await q(`DO $$ DECLARE r record; prev bytea; h bytea; e audit_entry; BEGIN
          SELECT hash INTO prev FROM audit_chain WHERE seq = 1;
          FOR r IN SELECT seq, entry_id FROM audit_chain WHERE seq >= 2 ORDER BY seq LOOP
            SELECT * INTO e FROM audit_entry WHERE id = r.entry_id;
            h := audit_row_hash(prev, e);
            UPDATE audit_chain SET prev_hash = prev, hash = h WHERE seq = r.seq;
            prev := h;
          END LOOP;
          UPDATE audit_chain_head SET hash = prev;
        END $$`);
    };
    // no checkpoint yet: nothing remembers, so a perfect rewrite is invisible (the limit stated in audit-chain.ts)
    const t1 = await company();
    const blind = await tampered(t1, rewriteFor((await seqOf(t1, 2)).entry_id));
    expect(blind.ok).toBe(true);
    // a clean daily run records a checkpoint; the same rewrite is now caught
    const t2 = await company();
    await withTenant(db, t2, async (tx) => {
      const rep = await verifyChain(tx, t2);
      await tx.query(`INSERT INTO audit_chain_checkpoint (tenant_id, seq, hash) VALUES (app_current_tenant(), $1, decode($2, 'hex'))`, [rep.headSeq, rep.headHash]);
    });
    const rep = await tampered(t2, rewriteFor((await seqOf(t2, 2)).entry_id));
    expect(kinds(rep)).toEqual(['checkpoint_changed']);
  });

  it('an incremental verification starts after the last checkpoint and still catches a change after it', async () => {
    const t = await company(4);
    await withTenant(db, t, async (tx) => {
      const rep = await verifyChain(tx, t);
      await tx.query(`INSERT INTO audit_chain_checkpoint (tenant_id, seq, hash) VALUES (app_current_tenant(), $1, decode($2, 'hex'))`, [rep.headSeq, rep.headHash]);
      await audit(tx, { actor: 'user:test', action: 'after.checkpoint', entity: 'x' });
    });
    const clean = await withTenant(db, t, (tx) => verifyChain(tx, t, { fromCheckpoint: true }));
    expect(clean).toMatchObject({ ok: true, links: 1 });
    const newest = (await withTenant(db, t, async (tx) => (await tx.query(`SELECT entry_id FROM audit_chain ORDER BY seq DESC LIMIT 1`)).rows[0])).entry_id;
    const rep = await tampered(t, async (q) => { await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`); await q(`UPDATE audit_entry SET action = 'edited' WHERE id = $1`, [newest]); }, { fromCheckpoint: true });
    expect(kinds(rep)).toEqual(['entry_changed']);
  });
});

describe('append-only at the database role level', () => {
  it('the application role cannot update, delete, truncate or forge any audit or chain row', async () => {
    const t = await company(2);
    const denied = async (sql: string) => withTenant(db, t, async (tx) => {
      await tx.query('SAVEPOINT s');
      try { await tx.query(sql); } catch (e) { await tx.query('ROLLBACK TO s'); return (e as Error).message; }
      await tx.query('ROLLBACK TO s'); return 'ALLOWED';
    });
    for (const sql of [
      `UPDATE audit_entry SET action = 'x'`, `DELETE FROM audit_entry`, `TRUNCATE audit_entry`,
      `UPDATE audit_chain SET hash = prev_hash`, `DELETE FROM audit_chain`, `TRUNCATE audit_chain`,
      `INSERT INTO audit_chain (entry_id, tenant_id, seq, prev_hash, hash) SELECT 1, app_current_tenant(), 999, hash, hash FROM audit_chain LIMIT 1`,
      `UPDATE audit_chain_head SET seq = 0`, `DELETE FROM audit_chain_head`, `INSERT INTO audit_chain_head (tenant_id, seq, hash) VALUES (gen_random_uuid(), 1, decode(repeat('00', 32), 'hex'))`,
      `UPDATE audit_chain_checkpoint SET seq = 0`, `DELETE FROM audit_chain_checkpoint`, `TRUNCATE audit_chain_checkpoint`,
    ]) expect(await denied(sql), sql).toMatch(/permission denied/);
  });

  it('the owner is stopped too, by the triggers (an attacker has to disable them first, which verification then notices)', async () => {
    const t = await company(2);
    await owner.query('BEGIN');
    try {
      await owner.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]);
      await owner.query('SAVEPOINT s');
      await expect(owner.query(`UPDATE audit_entry SET action = 'x'`)).rejects.toThrow(/append-only/);
      await owner.query('ROLLBACK TO s');
      await expect(owner.query(`DELETE FROM audit_chain`)).rejects.toThrow(/append-only/);
    } finally { await owner.query('ROLLBACK'); }
  });
});

describe('the daily check and the operator alert', () => {
  // platform_audit is append-only and shared, so each run uses days nobody used before (a random stretch of three consecutive days far ahead).
  const BASE = Date.UTC(2100, 0, 1) + Math.floor(Math.random() * 1_000_000) * 86_400_000 % (400 * 365 * 86_400_000);
  const day = (n: number) => new Date(BASE + (n - 1) * 86_400_000 + 6 * 3_600_000);
  const iso = (n: number) => day(n).toISOString().slice(0, 10);
  const broken = (t: string): ChainReport => ({ tenantId: t, links: 5, checkedFromSeq: 1, headSeq: 5, headHash: 'ab'.repeat(32), ok: false, breaks: [{ kind: 'entry_changed', seq: 3, entryId: 77, detail: 'x' }] });
  const clean = (t: string): ChainReport => ({ tenantId: t, links: 5, checkedFromSeq: 1, headSeq: 5, headHash: 'cd'.repeat(32), ok: true, breaks: [] });

  it('a clean run records the heads once a day and alerts no one', async () => {
    const t = await company(1);
    const sent: string[] = [];
    const lines = await runAuditVerification(db, day(1), { verify: async () => [clean(t)], deliver: async (m) => { sent.push(m.subject); return [{ channel: 'email', status: 'sent' }]; } });
    expect(lines).toEqual([]);
    expect(sent).toEqual([]);
    const run = await withoutTenant(db, async (tx) => (await tx.query(`SELECT data FROM platform_audit WHERE action = 'audit_chain.run' AND data->>'day' = $1 AND data->'heads' ? $2`, [iso(1), t])).rows);
    expect(run).toHaveLength(1);
    expect(run[0]!.data.heads[t]).toEqual({ seq: 5, hash: 'cd'.repeat(32) });
    // the same day again does not run again
    await runAuditVerification(db, day(1), { verify: async () => { throw new Error('should not run twice'); } });
  });

  it('a break is recorded, the operator is alerted with the company and the link, retried until a channel accepts, and repeated the next day', async () => {
    const t = await company(1);
    const name = (await withoutTenant(db, async (tx) => (await tx.query(`SELECT name FROM tenant_directory WHERE tenant_id = $1`, [t])).rows[0].name)) as string;
    const mails: Array<{ subject: string; body: string }> = [];
    const refuse = async () => [{ channel: 'email', status: 'failed' as const, detail: 'smtp down' }];
    let lines = await runAuditVerification(db, day(2), { verify: async () => [broken(t)], deliver: refuse });
    expect(lines.join('\n')).toContain('fails verification');
    expect(lines.join('\n')).toContain('reached no one');
    // the next pass (same day) retries the delivery without verifying again
    lines = await runAuditVerification(db, day(2), { verify: async () => { throw new Error('no second run'); }, deliver: async (m) => { mails.push(m); return [{ channel: 'email', status: 'sent' }]; } });
    expect(lines).toEqual([]);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain(name);
    expect(mails[0]!.body).toContain('entry_changed at link 3');
    expect(mails[0]!.body).not.toMatch(/entry 77|entryId/); // no entry id (the company name is random hex and can contain digits)
    // once delivered, a further pass says nothing
    await runAuditVerification(db, day(2), { deliver: async () => { throw new Error('already delivered'); } });
    const rows = await withoutTenant(db, async (tx) => (await tx.query(`SELECT action, data FROM platform_audit WHERE tenant_id = $1 AND data->>'day' = $2 ORDER BY id`, [t, iso(2)])).rows);
    expect(rows.map((r) => r.action)).toEqual(['audit_chain.break', 'audit_chain.alert_delivery', 'audit_chain.alert_delivery']);
    expect(rows[0]!.data.breaks).toEqual([{ kind: 'entry_changed', seq: 3, entryId: 77 }]);
    // still broken the next day: reported again
    const again: string[] = [];
    await runAuditVerification(db, day(3), { verify: async () => [broken(t)], deliver: async (m) => { again.push(m.subject); return [{ channel: 'email', status: 'sent' }]; } });
    expect(again).toHaveLength(1);
  });

  it('the real verifier runs through the same path on real data and finds nothing wrong', async () => {
    await company(2);
    const lines = await runAuditVerification(db, day(3 + 7), { full: true });
    expect(lines).toEqual([]);
  });
});
