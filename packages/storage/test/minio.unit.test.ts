import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { ObjectMissing, S3ObjectStore } from '../src/index.ts';

const HOST = '127.0.0.1';
const PORT = 4576;

const reachable = await new Promise<boolean>((resolve) => {
  const s = net.createConnection({ host: HOST, port: PORT });
  const done = (ok: boolean) => { s.destroy(); resolve(ok); };
  s.setTimeout(500, () => done(false));
  s.on('connect', () => done(true));
  s.on('error', () => done(false));
});

// Skipped (not failed) when the dev MinIO container is not running.
describe.skipIf(!reachable)(reachable ? 'MinIO integration' : `MinIO integration (SKIPPED: nothing listening on ${HOST}:${PORT}; run docker compose up -d)`, () => {
  it('put/get/versioning/purge', async () => {
    const store = new S3ObjectStore(`spot-test-${Date.now()}`, {
      endpoint: `http://${HOST}:${PORT}`,
      region: process.env.S3_REGION ?? 'me-central-1',
      accessKeyId: process.env.S3_ACCESS_KEY ?? 'spot-dev',
      secretAccessKey: process.env.S3_SECRET_KEY ?? 'spot-dev-secret',
    });
    await store.ensureReady();
    const key = `t/${Date.now()}.txt`;
    const enc = (s: string) => new TextEncoder().encode(s);
    const dec = (b: Uint8Array) => new TextDecoder().decode(b);
    const v1 = await store.put(key, enc('one'), 'text/plain');
    const v2 = await store.put(key, enc('two'), 'text/plain');
    expect(v1.versionId).toBeTruthy();
    expect(v2.versionId).not.toBe(v1.versionId);
    expect(dec(await store.get(key))).toBe('two');
    expect(dec(await store.get(key, v1.versionId))).toBe('one');
    expect(await store.purge(key)).toBe(2);
    await expect(store.get(key)).rejects.toBeInstanceOf(ObjectMissing);
  });

  it('round 5.2: purgeOlderThan removes only versions older than the checked one (a file sealed again in place leaves no plain or old-key copy), nothing when something newer exists, and never touches another key', async () => {
    const store = new S3ObjectStore(`spot-test-${Date.now()}-v`, {
      endpoint: `http://${HOST}:${PORT}`, region: process.env.S3_REGION ?? 'me-central-1',
      accessKeyId: process.env.S3_ACCESS_KEY ?? 'spot-dev', secretAccessKey: process.env.S3_SECRET_KEY ?? 'spot-dev-secret',
    });
    await store.ensureReady();
    const enc = (s: string) => new TextEncoder().encode(s);
    const key = `t/${Date.now()}.bin`, other = `${key}.other`;
    const v1 = await store.put(key, enc('plain'), 'application/octet-stream');
    await store.put(key, enc('sealed-old'), 'application/octet-stream');
    const v3 = await store.put(key, enc('sealed-new'), 'application/octet-stream');
    await store.put(other, enc('x'), 'application/octet-stream');
    await store.put(other, enc('y'), 'application/octet-stream');
    expect(await store.purgeOlderThan(key, v1.versionId!)).toBeNull();   // v1 is not the newest: nothing is deleted
    expect(await store.versionIds(key)).toHaveLength(3);
    expect(await store.purgeOlderThan(key, v3.versionId!)).toBe(2);
    expect(new TextDecoder().decode(await store.get(key))).toBe('sealed-new');
    await expect(store.get(key, v1.versionId)).rejects.toBeInstanceOf(ObjectMissing);
    expect(await store.purgeOlderThan(key, v3.versionId!)).toBe(0);
    // the sealing job's race checks: the latest with its version id, the ids newest first, one version removed
    const v4 = await store.put(key, enc('product'), 'application/octet-stream');
    const latest = await store.getVersioned(key);
    expect([new TextDecoder().decode(latest.bytes), latest.versionId]).toEqual(['product', v4.versionId]);
    const ids = await store.versionIds(key);
    expect(ids[0]).toBe(v4.versionId);
    expect(ids).toHaveLength(2);
    await store.deleteVersion(key, v4.versionId!);
    expect(new TextDecoder().decode(await store.get(key))).toBe('sealed-new');
    expect(await store.purge(other)).toBe(2);   // the other key, sharing the prefix, kept both of its versions
    await store.purge(key);
  });
});
