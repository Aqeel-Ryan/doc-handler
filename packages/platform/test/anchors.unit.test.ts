import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { anchorKey, readAnchors } from '@marsa/kernel';
import { anchorStoreFromEnv, FileAnchorStore, GcsAnchorStore, type AnchorBucket } from '../src/storage/anchors.ts';

/** A bucket that behaves like one with ifGenerationMatch: 0 (create-only). */
function fakeBucket(): AnchorBucket & { objects: Map<string, string>; saves: Array<Record<string, unknown>> } {
  const objects = new Map<string, string>(); const saves: Array<Record<string, unknown>> = [];
  return {
    name: 'test-anchors', objects, saves,
    exists: async () => [true] as [boolean],
    file: (key: string) => ({
      save: async (body: string, opts: Record<string, unknown>) => { saves.push(opts); if (objects.has(key)) throw Object.assign(new Error('precondition'), { code: 412 }); objects.set(key, body); },
      download: async () => { const v = objects.get(key); if (v === undefined) throw Object.assign(new Error('nope'), { code: 404 }); return [Buffer.from(v)] as [Buffer]; },
    }),
    getFiles: async ({ prefix }: { prefix: string }) => [[...objects.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name }))] as [Array<{ name: string }>],
  };
}
const T = '11111111-2222-3333-4444-555555555555';
const good = (day: string, seq = 5) => JSON.stringify({ tenantId: T, day, seq, hash: 'ab'.repeat(32), anchoredAt: '2026-11-22T00:00:00Z' });

describe('anchor stores', () => {
  it('the GCS store creates once with a generation precondition and never overwrites', async () => {
    const b = fakeBucket(); const s = new GcsAnchorStore(b);
    expect(await s.putIfAbsent(anchorKey(T, '2026-11-22'), good('2026-11-22'))).toBe('written');
    expect(await s.putIfAbsent(anchorKey(T, '2026-11-22'), good('2026-11-22', 99))).toBe('exists');
    expect(JSON.parse((await s.get(anchorKey(T, '2026-11-22')))!).seq).toBe(5);
    expect(b.saves.every((o) => (o.preconditionOpts as { ifGenerationMatch: number }).ifGenerationMatch === 0)).toBe(true);
    expect(await s.get('nothing')).toBeNull();
    expect(await s.list(`audit-anchors/${T}/`)).toHaveLength(1);
    await expect(s.ensureReady()).resolves.toBeUndefined();
  });
  it('another error from the bucket is raised, not swallowed', async () => {
    const b = fakeBucket(); b.file = () => ({ save: async () => { throw Object.assign(new Error('forbidden'), { code: 403 }); }, download: async () => [Buffer.from('')] as [Buffer] });
    await expect(new GcsAnchorStore(b).putIfAbsent('k', 'v')).rejects.toThrow('forbidden');
  });
  it('the file store (development) is create-only too', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchors-'));
    const s = new FileAnchorStore(dir);
    expect(await s.putIfAbsent(anchorKey(T, '2026-11-22'), good('2026-11-22'))).toBe('written');
    expect(await s.putIfAbsent(anchorKey(T, '2026-11-22'), 'other')).toBe('exists');
    expect(await s.list(`audit-anchors/${T}/`)).toEqual([anchorKey(T, '2026-11-22')]);
    fs.rmSync(dir, { recursive: true });
  });
  it('is off unless a bucket or a folder is named', () => {
    expect(anchorStoreFromEnv({})).toBeNull();
    expect(anchorStoreFromEnv({ AUDIT_ANCHOR_BUCKET: ' ' })).toBeNull();
    expect(anchorStoreFromEnv({ AUDIT_ANCHOR_DIR: '/tmp/x' })?.id).toBe('file:/tmp/x');
  });
  it('readAnchors returns valid anchors oldest first and names anything else as bad', async () => {
    const b = fakeBucket(); const s = new GcsAnchorStore(b);
    await s.putIfAbsent(anchorKey(T, '2026-11-23'), good('2026-11-23', 7));
    await s.putIfAbsent(anchorKey(T, '2026-11-22'), good('2026-11-22', 5));
    await s.putIfAbsent(`audit-anchors/${T}/2026-11-24.json`, 'not json');
    await s.putIfAbsent(`audit-anchors/${T}/2026-11-25.json`, good('2026-11-26')); // the name and the content disagree
    const r = await readAnchors(s, T);
    expect(r.anchors.map((a) => a.seq)).toEqual([5, 7]);
    expect(r.bad.sort()).toEqual([`audit-anchors/${T}/2026-11-24.json`, `audit-anchors/${T}/2026-11-25.json`]);
  });
});
