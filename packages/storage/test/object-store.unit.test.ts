import { describe, expect, it } from 'vitest';
import { MemoryObjectStore, ObjectMissing, S3ObjectStore, objectStoreFromEnv } from '../src/index.ts';

const b = (s: string) => new TextEncoder().encode(s);

describe('MemoryObjectStore', () => {
  it('stores versions, reads latest or a given version, and purges all', async () => {
    const s = new MemoryObjectStore();
    await s.ensureReady();
    const v1 = await s.put('k', b('one'), 'text/plain');
    const v2 = await s.put('k', b('two'), 'text/plain');
    expect(v1.versionId).not.toEqual(v2.versionId);
    expect(new TextDecoder().decode(await s.get('k'))).toBe('two');
    expect(new TextDecoder().decode(await s.get('k', v1.versionId))).toBe('one');
    expect(await s.purge('k')).toBe(2);
    await expect(s.get('k')).rejects.toBeInstanceOf(ObjectMissing);
    expect(await s.purge('k')).toBe(0);
  });

  it('round 5.2: purgeOlderThan removes only what is older than the checked version, and nothing when something newer was written', async () => {
    const s = new MemoryObjectStore();
    const v1 = await s.put('k', b('plain'), 'x');
    const v2 = await s.put('k', b('sealed'), 'x');
    const v3 = await s.put('k', b('product'), 'x');
    expect(await s.purgeOlderThan('k', v2.versionId!)).toBeNull();   // v3 is newer: the checked copy is not the newest, nothing is deleted
    expect(s.versionsOf('k')).toHaveLength(3);
    expect(await s.purgeOlderThan('k', v3.versionId!)).toBe(2);
    await expect(s.get('k', v1.versionId)).rejects.toBeInstanceOf(ObjectMissing);
    expect(new TextDecoder().decode(await s.get('k'))).toBe('product');
    expect(await s.purgeOlderThan('k', v3.versionId!)).toBe(0);
  });
});

describe('objectStoreFromEnv', () => {
  it('uses S3 when S3_ENDPOINT is set', () => {
    expect(objectStoreFromEnv({ S3_ENDPOINT: 'http://127.0.0.1:4576', NODE_ENV: 'production' })).toBeInstanceOf(S3ObjectStore);
  });
  it('uses memory only under NODE_ENV=test', () => {
    expect(objectStoreFromEnv({ NODE_ENV: 'test' })).toBeInstanceOf(MemoryObjectStore);
  });
  it('throws otherwise', () => {
    expect(() => objectStoreFromEnv({ NODE_ENV: 'development' })).toThrow(/S3_ENDPOINT/);
    expect(() => objectStoreFromEnv({})).toThrow();
  });
});
