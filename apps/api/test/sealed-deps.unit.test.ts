import { describe, expect, it } from 'vitest';
import { MemoryObjectStore } from '@spot/storage';
import { randomUUID } from 'node:crypto';
import { sealedObjectStore, SealedObjectStore } from '@spot/kernel';
import { guardedStore, STORAGE_DOWN } from '../src/common/storage.ts';
import { Coded } from '../src/common/errors.ts';
import type { Files } from '../src/common/deps.ts';
import type { PollAllOptions } from '../../worker/src/intake.ts';
import type { whatsappAll } from '../../worker/src/wa-customer.ts';

/**
 * ROUND 5.2, BY TYPE: the API's and the worker's file store can only be a SEALED store. These lines are checked by the typecheck (apps/api's tsconfig includes test/): a raw store given where the app
 * keeps files does not compile. tools/dev/sealed-store-structure.unit.test.ts checks the same by reading the source.
 */
type Is<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const apiStore: Is<Files['store'], SealedObjectStore> = true;
const pollStore: Is<NonNullable<PollAllOptions['files']>['store'], SealedObjectStore> = true;
const waStore: Is<NonNullable<NonNullable<Parameters<typeof whatsappAll>[1]['files']>>['store'], SealedObjectStore> = true;
// @ts-expect-error a raw in-memory store is not a file store of the app
const raw: Files['store'] = new MemoryObjectStore();

describe('the app is given a sealed store only (by type)', () => {
  it('[seal:deps-type] Deps.files.store, the worker poll and the WhatsApp pass take a SealedObjectStore; the raw store does not fit', () => {
    expect([apiStore, pollStore, waStore]).toEqual([true, true, true]);
    expect(sealedObjectStore(new MemoryObjectStore())).toBeInstanceOf(SealedObjectStore);
    expect(raw).toBeInstanceOf(MemoryObjectStore);
  });
});

describe('a file that does not open is not "storage down"', () => {
  it('[seal:coded-errors] a changed object is file_not_openable (500), a missing FILE key at a write is files_not_sealable (503), a store that does not answer stays storage_down; the sealing mark passes the wrapper', async () => {
    const raw = new MemoryObjectStore();
    const env = { FILE_KEY: Buffer.alloc(32, 4).toString('base64') } as NodeJS.ProcessEnv;
    const key = `quotes/${randomUUID()}/${randomUUID()}/v1.pdf`;
    const g = guardedStore(sealedObjectStore(raw, env));
    expect((g as { sealed?: boolean }).sealed).toBe(true);
    await g.put(key, new TextEncoder().encode('%PDF-1.4'), 'application/pdf');
    const b = await raw.get(key); b[b.length - 1] = b[b.length - 1]! ^ 1; await raw.put(key, b, 'x');
    const err = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as Coded);
    const opened = await err(g.get(key));
    expect([opened?.getStatus(), opened?.code]).toEqual([500, 'file_not_openable']);
    const strict = guardedStore(sealedObjectStore(raw, { ...env, FILES_REQUIRE_SEALED: '1' }));
    const plainKey = `quotes/${randomUUID()}/${randomUUID()}/v1.pdf`; await raw.put(plainKey, new Uint8Array([1]), 'x');
    expect((await err(strict.get(plainKey)))?.code).toBe('file_not_openable');
    expect((await err(guardedStore(sealedObjectStore(raw, {} as NodeJS.ProcessEnv)).put(key, new Uint8Array([1]), 'x')))?.code).toBe('files_not_sealable');
    const down = guardedStore(sealedObjectStore({ ...raw, ensureReady: async () => {}, put: async () => { throw new Error('ECONNREFUSED'); }, get: async () => { throw new Error('ECONNREFUSED'); }, purge: async () => 0 }, env));
    const d = await err(down.get(key));
    expect([d?.code, (d?.getResponse() as { message: string }).message]).toEqual(['storage_down', STORAGE_DOWN]);
  });
});
