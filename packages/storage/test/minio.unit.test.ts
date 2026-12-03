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
});
