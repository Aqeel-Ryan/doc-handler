import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAuditAnchoring } from '@marsa/access';
import { createPool, withTenant, type Db, type Tx } from '@marsa/db';
import { anchorKey, audit, MemoryAnchorStore, readAnchors, verifyAllChains, verifyChain, type AnchorStore } from '@marsa/kernel';
import { newTenant, setupDb } from './helpers.ts';

// Audit anchors (D-61): the daily head of each chain goes to a store that cannot be rewritten, and the verifier compares the chain with it. Tampering is done as the schema owner inside a
// rolled-back transaction, as in audit-chain.db.test.ts.
let db: Db, ownerPool: Db, owner: Tx;
beforeAll(async () => { db = await setupDb(); ownerPool = createPool(process.env.DATABASE_OWNER_URL); owner = await ownerPool.connect(); });
afterAll(async () => { owner.release(); await ownerPool.end(); await db.end(); });
type Q = (sql: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
const BASE = Date.UTC(2050, 0, 1) + Math.floor(Math.random() * 20000) * 86_400_000;
const day = (n: number) => new Date(BASE + n * 86_400_000 + 3_600_000);
const iso = (n: number) => day(n).toISOString().slice(0, 10);

async function company(n = 5) {
  const t = await newTenant(db);
  for (let i = 0; i < n; i++) await withTenant(db, t, (tx) => audit(tx, { actor: 'user:test', action: `a.${i}`, entity: 'x', data: { i } }));
  return t;
}
async function inTamper<T>(t: string, tamper: (q: Q) => Promise<void>, fn: () => Promise<T>) {
  await owner.query('BEGIN');
  try { await owner.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]); await tamper((s, p) => owner.query(s, p)); return await fn(); } finally { await owner.query('ROLLBACK'); }
}
const headOf = (t: string) => withTenant(db, t, async (tx) => (await tx.query(`SELECT seq, encode(hash, 'hex') AS hash FROM audit_chain_head`)).rows[0]!);

describe('the daily anchoring job', () => {
  it('does nothing without a store (off until configured)', async () => {
    expect(await runAuditAnchoring(db, day(1), null)).toEqual([]);
  });

  it('writes one anchor per company with a chain, once a day, and never overwrites one', async () => {
    const t = await company();
    const store = new MemoryAnchorStore(`mem-${randomUUID()}`);
    expect(await runAuditAnchoring(db, day(2), store)).toEqual([]);
    const a = JSON.parse(store.objects.get(anchorKey(t, iso(2)))!);
    const h = await headOf(t);
    expect(a).toMatchObject({ tenantId: t, day: iso(2), seq: Number(h.seq), hash: h.hash });
    // more audit rows, the job again the same day: it already ran, and the first head of the day stands
    await withTenant(db, t, (tx) => audit(tx, { actor: 'user:test', action: 'later', entity: 'x' }));
    const before = store.objects.size;
    await runAuditAnchoring(db, day(2), store);
    expect(store.objects.size).toBe(before);
    expect(JSON.parse(store.objects.get(anchorKey(t, iso(2)))!).seq).toBe(Number(h.seq));
    // the next day it writes the new head
    await runAuditAnchoring(db, day(3), store);
    expect(JSON.parse(store.objects.get(anchorKey(t, iso(3)))!).seq).toBe(Number(h.seq) + 1);
  });

  it('a store that refuses a write is reported and recorded, not ignored, and the job tries again later the same day', async () => {
    await company(1);
    const broken: AnchorStore = Object.assign(new MemoryAnchorStore(`mem-${randomUUID()}`), { putIfAbsent: async () => { throw new Error('bucket is read-only'); } });
    const lines = await runAuditAnchoring(db, day(4), broken);
    expect(lines.join(' ')).toMatch(/was not written: bucket is read-only/);
    expect(lines.length).toBeGreaterThan(0);
    // a failed day is not "done": the next pass tries again
    expect((await runAuditAnchoring(db, day(4), broken)).length).toBeGreaterThan(0);
  });
});

describe('verification against the anchors', () => {
  async function anchored() {
    const t = await company(6);
    const store = new MemoryAnchorStore(`mem-${randomUUID()}`);
    await runAuditAnchoring(db, day(10), store);
    return { t, store, anchors: (await readAnchors(store, t)).anchors };
  }
  const kinds = (r: { breaks: Array<{ kind: string }> }) => [...new Set(r.breaks.map((b) => b.kind))];

  it('an honest chain matches its anchors, also after it has grown', async () => {
    const { t, store } = await anchored();
    await withTenant(db, t, (tx) => audit(tx, { actor: 'user:test', action: 'grew', entity: 'x' }));
    const [r] = await verifyAllChains(db, { tenant: t, anchorStore: store });
    expect(r).toMatchObject({ ok: true });
  });

  it('a perfect rewrite (every hash recomputed, head included) passes the chain alone but not the anchors', async () => {
    const { t, anchors } = await anchored();
    const entry = (await withTenant(db, t, async (tx) => (await tx.query(`SELECT entry_id FROM audit_chain WHERE seq = 2`)).rows[0]!)).entry_id;
    const rewrite = async (q: Q) => {
      await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`); await q(`ALTER TABLE audit_chain DISABLE TRIGGER audit_chain_no_change`);
      await q(`UPDATE audit_entry SET data = '{"i": 99}' WHERE id = $1`, [entry]);
      await q(`DO $$ DECLARE r record; prev bytea; h bytea; e audit_entry; BEGIN
          SELECT hash INTO prev FROM audit_chain WHERE seq = 1;
          FOR r IN SELECT seq, entry_id FROM audit_chain WHERE seq >= 2 ORDER BY seq LOOP
            SELECT * INTO e FROM audit_entry WHERE id = r.entry_id; h := audit_row_hash(prev, e);
            UPDATE audit_chain SET prev_hash = prev, hash = h WHERE seq = r.seq; prev := h; END LOOP;
          UPDATE audit_chain_head SET hash = prev; END $$`);
    };
    const alone = await inTamper(t, rewrite, () => verifyChain(owner, t));
    expect(alone.ok).toBe(true); // the limit the anchors exist to close
    const withAnchors = await inTamper(t, rewrite, () => verifyChain(owner, t, { anchors }));
    expect(kinds(withAnchors)).toEqual(['anchor_mismatch']);
    expect(withAnchors.breaks[0]!.seq).toBe(anchors[0]!.seq);
  });

  it('the end of the chain cut off below an anchor is caught', async () => {
    const { t, anchors } = await anchored();
    const rows = await withTenant(db, t, async (tx) => (await tx.query(`SELECT entry_id FROM audit_chain ORDER BY seq DESC LIMIT 2`)).rows);
    const cut = async (q: Q) => {
      await q(`ALTER TABLE audit_chain DROP CONSTRAINT audit_chain_entry_id_fkey`); await q(`ALTER TABLE audit_chain DISABLE TRIGGER audit_chain_no_change`); await q(`ALTER TABLE audit_entry DISABLE TRIGGER audit_entry_no_update`);
      for (const r of rows) { await q(`DELETE FROM audit_chain WHERE entry_id = $1`, [r.entry_id]); await q(`DELETE FROM audit_entry WHERE id = $1`, [r.entry_id]); }
      await q(`UPDATE audit_chain_head SET seq = seq - 2, hash = (SELECT hash FROM audit_chain ORDER BY seq DESC LIMIT 1)`);
    };
    const r = await inTamper(t, cut, () => verifyChain(owner, t, { anchors }));
    expect(kinds(r)).toContain('anchor_mismatch');
    expect(r.ok).toBe(false);
  });

  it('a store that cannot be read, or holds junk, is a finding and never a quiet pass', async () => {
    const { t, store } = await anchored();
    store.objects.set(`audit-anchors/${t}/2099-01-01.json`, 'junk');
    const [junk] = await verifyAllChains(db, { tenant: t, anchorStore: store });
    expect(junk!.ok).toBe(false);
    expect(junk!.breaks.map((b) => b.kind)).toEqual(['anchor_unreadable']);
    const down = Object.assign(new MemoryAnchorStore('down'), { list: async () => { throw new Error('connection refused'); } });
    const [r] = await verifyAllChains(db, { tenant: t, anchorStore: down });
    expect(r!.ok).toBe(false);
    expect(r!.breaks[0]!.detail).toMatch(/could not be read: connection refused/);
  });
});
