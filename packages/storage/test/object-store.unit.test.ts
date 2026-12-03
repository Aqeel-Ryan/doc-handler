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
