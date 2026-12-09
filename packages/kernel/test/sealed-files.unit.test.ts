import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { seal } from '../src/keyring.ts';
import { FILE_MAGIC, fileKeyIdOf, filesSealable, FilesNotSealable, openFile, openLegacyWaFile, sealedObjectStore, SealedObjectStore, sealFile, storedStateOf, tenantOfKey } from '../src/sealed-files.ts';
import { MemoryObjectStore } from '../../storage/src/index.ts';

// Round 5.2: ONE sealing for every stored file (packages/kernel/src/sealed-files.ts; docs/records/SEALING.md).
const k = () => randomBytes(32).toString('base64');
const A = k(), B = k(), W = k();
const T1 = randomUUID(), T2 = randomUUID();
const PDF = new TextEncoder().encode('%PDF-1.4\n% a quotation\n%%EOF');
const keyOf = (t: string, rest = `${randomUUID()}/v1.pdf`) => `quotes/${t}/${rest}`;

describe('sealing a stored file', () => {
  it('[seal:roundtrip] seals with the active FILE key, the header names the key, and only the same object key and company open it', () => {
    const env = { FILE_KEY: A };
    const key = keyOf(T1);
    const s = sealFile(key, PDF, env);
    expect(Buffer.from(s.subarray(0, 8)).equals(FILE_MAGIC)).toBe(true);
    expect(fileKeyIdOf(s)).toBe('default');
    expect(Buffer.from(s).includes(Buffer.from('%PDF'))).toBe(false);   // ciphertext only
    expect(Buffer.from(openFile(key, s, env).bytes).equals(Buffer.from(PDF))).toBe(true);
    // bound to the object key and to the company: copied anywhere else it does not open
    expect(() => openFile(keyOf(T1), s, env)).toThrow(/does not open/);
    expect(() => openFile(key.replace(T1, T2), s, env)).toThrow(/does not open/);
    // changed: the tag check fails
    const bad = new Uint8Array(s); bad[bad.length - 1] = bad[bad.length - 1]! ^ 1;
    expect(() => openFile(key, bad, env)).toThrow(/does not open/);
    // another key value under the same id: refused
    expect(() => openFile(key, s, { FILE_KEY: B })).toThrow(/does not open/);
  });

  it('[seal:no-key] no FILE key, or an object key that names no company: nothing is sealed (and so nothing is kept)', () => {
    expect(() => sealFile(keyOf(T1), PDF, {})).toThrow(FilesNotSealable);
    expect(filesSealable({})).toBe(false);
    expect(filesSealable({ FILE_KEY: A })).toBe(true);
    expect(() => sealFile('e2e/abc/rates.jpg', PDF, { FILE_KEY: A })).toThrow(FilesNotSealable);
    expect(tenantOfKey(`partner-replies/${T1}/r/f.jpg`)).toBe(T1);
    expect(tenantOfKey(`partner-replies/${T1}/../x`)).toBeNull();
    expect(tenantOfKey('footers/not-a-company/x.png')).toBeNull();
  });

  it('[seal:rotation-header] after a new key is made active, new files use it and old ones still open with the key their header names', () => {
    const key = keyOf(T1);
    const old = sealFile(key, PDF, { FILE_KEY: A });
    const env = { FILE_KEY: A, FILE_KEYS: `k2027=${B}`, FILE_KEY_ACTIVE: 'k2027' };
    const now = sealFile(key, PDF, env);
    expect([fileKeyIdOf(old), fileKeyIdOf(now)]).toEqual(['default', 'k2027']);
    expect(openFile(key, old, env).keyId).toBe('default');
    expect(openFile(key, now, env).keyId).toBe('k2027');
    expect(() => openFile(key, old, { FILE_KEYS: `k2027=${B}` })).toThrow(/not loaded/);
  });
});

describe('the sealed object store', () => {
  it('[seal:store] seals on put and opens on get; the raw store underneath holds ciphertext only; one wrapper only', async () => {
    const raw = new MemoryObjectStore();
    const env = { FILE_KEY: A } as NodeJS.ProcessEnv;
    const store = sealedObjectStore(raw, env);
    expect(store).toBeInstanceOf(SealedObjectStore);
    expect(sealedObjectStore(store, env)).toBe(store);
    const key = keyOf(T1);
    await store.put(key, PDF, 'application/pdf');
    expect(fileKeyIdOf(await raw.get(key))).toBe('default');
    expect(Buffer.from(await store.get(key)).equals(Buffer.from(PDF))).toBe(true);
    expect((await store.list!(`quotes/${T1}/`)).map((o) => o.key)).toEqual([key]);
    expect(await store.purge(key)).toBe(1);
    await expect(store.get(key)).rejects.toThrow();
  });

  it('[seal:legacy] a plain object from before round 5.2 is read as it is until FILES_REQUIRE_SEALED=1; a WhatsApp file sealed with the WA ring (round 4.3) still opens', async () => {
    const raw = new MemoryObjectStore();
    const env = { FILE_KEY: A, WA_TOKEN_KEY: W } as NodeJS.ProcessEnv;
    const store = sealedObjectStore(raw, env);
    const plainKey = `partner-replies/${T1}/${randomUUID()}/f.txt`;
    await raw.put(plainKey, PDF, 'application/pdf');
    expect(storedStateOf(plainKey, await raw.get(plainKey), env)).toEqual({ state: 'plain' });
    expect(Buffer.from(await store.get(plainKey)).equals(Buffer.from(PDF))).toBe(true);
    const row = randomUUID(), waKey = `whatsapp/${T1}/${row}`;
    const PNG = randomBytes(64);
    await raw.put(waKey, new TextEncoder().encode(seal('WA', PNG.toString('base64'), env, `wa_message.media:${row}`)), 'application/octet-stream');
    expect(storedStateOf(waKey, await raw.get(waKey), env)).toEqual({ state: 'wa_legacy' });
    expect(Buffer.from(await store.get(waKey)).equals(PNG)).toBe(true);
    // bound to its row: under another row's key it does not open as a WhatsApp file
    expect(openLegacyWaFile(`whatsapp/${T1}/${randomUUID()}`, await raw.get(waKey), env)).toBeNull();
    const strict = sealedObjectStore(raw, { ...env, FILES_REQUIRE_SEALED: '1' });
    await expect(strict.get(plainKey)).rejects.toThrow(/not sealed/);
    expect(Buffer.from(await strict.get(waKey)).equals(PNG)).toBe(true);   // the WA ring still seals it: allowed until pnpm files:seal moves it
  });
});
