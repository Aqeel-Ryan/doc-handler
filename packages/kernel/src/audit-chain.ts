import { withoutTenant, withTenant, type Db, type Tx } from '@marsa/db';
import { readAnchors, type Anchor, type AnchorStore } from './anchors.ts';

/**
 * Verification of the audit log's hash chain (D-58; migration 0094). Per company, in chain order, a row is a BREAK when
 *   - its audit entry is gone (deleted),
 *   - its stored hash is not the hash of its entry's content and the previous link (an entry was changed),
 *   - its previous-hash is not the previous link's hash, or its sequence number skips (a link was removed or inserted behind),
 * and the chain as a whole is broken when
 *   - an audit entry has no link (written around the trigger),
 *   - the head (the newest link, kept apart) does not match the last link (the end was cut off),
 *   - an earlier verification saw a link that is no longer there or has changed (history was rewritten, even with every hash recomputed),
 *   - an ANCHOR (anchors.ts: the head written daily to a locked bucket) names a link that is no longer there or has another hash: this is the one that still holds when chain, head and
 *     checkpoints were all rewritten together, because the anchors are outside the database. An anchor store that cannot be read is reported too (`anchor_unreadable`), never skipped.
 * The hash is computed by the database (audit_row_hash) so there is one definition of it. What this cannot catch: someone with write access
 * to the whole database who rewrites the chain, the head AND the checkpoints together; keep the head hash from the daily run somewhere
 * they cannot reach (the run logs it, and the operator alert carries it) to close that.
 */
export type BreakKind = 'entry_missing' | 'entry_changed' | 'link_broken' | 'unchained_entry' | 'head_mismatch' | 'checkpoint_changed' | 'anchor_mismatch' | 'anchor_unreadable';
export interface ChainBreak { kind: BreakKind; seq: number | null; entryId: number | null; detail: string }
export interface ChainReport { tenantId: string; links: number; checkedFromSeq: number; headSeq: number; headHash: string | null; breaks: ChainBreak[]; ok: boolean }

const ZERO = Buffer.alloc(32);
const hex = (b: Buffer | null | undefined) => (b ? b.toString('hex') : null);

/** Verifies one company's chain inside a tenant transaction. `fromCheckpoint`: start after the last verified link (after proving that link is unchanged). */
export async function verifyChain(tx: Tx, tenantId: string, opts: { fromCheckpoint?: boolean; anchors?: readonly Anchor[] } = {}): Promise<ChainReport> {
  const breaks: ChainBreak[] = [];
  const cp = opts.fromCheckpoint ? (await tx.query(`SELECT seq, hash FROM audit_chain_checkpoint ORDER BY id DESC LIMIT 1`)).rows[0] : undefined;
  const last = (await tx.query(`SELECT seq, hash FROM audit_chain ORDER BY seq DESC LIMIT 1`)).rows[0];
  const head = (await tx.query(`SELECT seq, hash FROM audit_chain_head`)).rows[0];

  // Every checkpoint ever recorded must still be a link with the same hash (cheap: one lookup per checkpoint, newest 50).
  for (const c of (await tx.query(`SELECT c.seq, c.hash, l.hash AS now_hash FROM (SELECT DISTINCT ON (seq) seq, hash FROM audit_chain_checkpoint ORDER BY seq, id DESC) c LEFT JOIN audit_chain l ON l.seq = c.seq ORDER BY c.seq DESC LIMIT 50`)).rows) {
    if (!c.now_hash || !(c.now_hash as Buffer).equals(c.hash as Buffer)) breaks.push({ kind: 'checkpoint_changed', seq: Number(c.seq), entryId: null, detail: c.now_hash ? `link ${c.seq} no longer has the hash an earlier verification recorded` : `link ${c.seq}, seen by an earlier verification, is gone` });
  }

  if (opts.anchors?.length) {
    const have = new Map((await tx.query(`SELECT seq, hash FROM audit_chain WHERE seq = ANY($1::bigint[])`, [opts.anchors.map((a) => a.seq)])).rows.map((r) => [Number(r.seq), (r.hash as Buffer).toString('hex')]));
    for (const a of opts.anchors) {
      const now = have.get(a.seq);
      if (now !== a.hash) breaks.push({ kind: 'anchor_mismatch', seq: a.seq, entryId: null, detail: now ? `link ${a.seq} no longer has the hash anchored on ${a.day}` : `link ${a.seq}, anchored on ${a.day}, is gone` });
    }
  }
  const from = cp && !breaks.length ? Number(cp.seq) : 0;
  // Walk the chain in order; the previous link (outside the window, when incremental) is read once.
  const prevSeed = from > 0 ? (await tx.query(`SELECT hash FROM audit_chain WHERE seq = $1`, [from])).rows[0]?.hash as Buffer | undefined : ZERO;
  const rows = (await tx.query(
    `SELECT c.seq, c.entry_id, c.prev_hash, c.hash, (e.id IS NULL) AS entry_gone,
            CASE WHEN e.id IS NULL THEN NULL ELSE audit_row_hash(c.prev_hash, e) END AS recomputed
       FROM audit_chain c LEFT JOIN audit_entry e ON e.id = c.entry_id
      WHERE c.seq > $1 ORDER BY c.seq`, [from])).rows;
  let prevHash: Buffer | null = prevSeed ?? null;
  let prevSeq = from;
  for (const r of rows) {
    const seq = Number(r.seq);
    if (seq !== prevSeq + 1) breaks.push({ kind: 'link_broken', seq, entryId: Number(r.entry_id), detail: `the sequence jumps from ${prevSeq} to ${seq}: a link is missing` });
    if (prevHash && !(r.prev_hash as Buffer).equals(prevHash)) breaks.push({ kind: 'link_broken', seq, entryId: Number(r.entry_id), detail: `link ${seq} does not continue from link ${prevSeq}` });
    if (r.entry_gone) breaks.push({ kind: 'entry_missing', seq, entryId: Number(r.entry_id), detail: `the audit entry of link ${seq} is gone` });
    else if (!(r.recomputed as Buffer).equals(r.hash as Buffer)) breaks.push({ kind: 'entry_changed', seq, entryId: Number(r.entry_id), detail: `audit entry ${r.entry_id} (link ${seq}) no longer matches its hash` });
    prevHash = r.hash as Buffer; prevSeq = seq;
  }
  const unchained = (await tx.query(
    `SELECT e.id FROM audit_entry e WHERE NOT EXISTS (SELECT 1 FROM audit_chain c WHERE c.entry_id = e.id)
        AND ($1::bigint = 0 OR e.id > coalesce((SELECT entry_id FROM audit_chain WHERE seq = $1), 0)) ORDER BY e.id LIMIT 20`, [from])).rows;
  for (const u of unchained) breaks.push({ kind: 'unchained_entry', seq: null, entryId: Number(u.id), detail: `audit entry ${u.id} has no link in the chain` });
  const lastSeq = last ? Number(last.seq) : 0;
  if ((head ? Number(head.seq) : 0) !== lastSeq || (last && head && !(head.hash as Buffer).equals(last.hash as Buffer))) {
    breaks.push({ kind: 'head_mismatch', seq: lastSeq, entryId: null, detail: `the head says link ${head ? head.seq : 0}, the last link is ${lastSeq}` });
  }
  return { tenantId, links: rows.length, checkedFromSeq: from + 1, headSeq: lastSeq, headHash: hex(last?.hash), breaks, ok: breaks.length === 0 };
}

/** Verifies every company; a clean run is recorded as a checkpoint (so the next run can start there and rewriting the past is caught). */
export async function verifyAllChains(db: Db, opts: { fromCheckpoint?: boolean; tenant?: string; recordCheckpoint?: boolean; anchorStore?: AnchorStore | null } = {}): Promise<ChainReport[]> {
  const ids = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE ($1::uuid IS NULL OR tenant_id = $1) ORDER BY tenant_id`, [opts.tenant ?? null])).rows.map((r) => r.tenant_id as string));
  const out: ChainReport[] = [];
  for (const t of ids) {
    let anchors: Anchor[] = [];
    const storeBreaks: ChainBreak[] = [];
    if (opts.anchorStore) {
      try {
        const r = await readAnchors(opts.anchorStore, t);
        anchors = r.anchors;
        for (const k of r.bad) storeBreaks.push({ kind: 'anchor_unreadable', seq: null, entryId: null, detail: `the anchor object ${k} is not a valid anchor for this company` });
      } catch (e) { storeBreaks.push({ kind: 'anchor_unreadable', seq: null, entryId: null, detail: `the anchor store ${opts.anchorStore.id} could not be read: ${(e as Error).message.slice(0, 120)}` }); }
    }
    out.push(await withTenant(db, t, async (tx) => {
      const rep = await verifyChain(tx, t, { fromCheckpoint: opts.fromCheckpoint, anchors });
      if (storeBreaks.length) { rep.breaks.push(...storeBreaks); rep.ok = false; }
      if (rep.ok && opts.recordCheckpoint && rep.headSeq > 0 && rep.headHash) {
        await tx.query(`INSERT INTO audit_chain_checkpoint (tenant_id, seq, hash) VALUES (app_current_tenant(), $1, decode($2, 'hex'))`, [rep.headSeq, rep.headHash]);
      }
      return rep;
    }));
  }
  return out;
}
