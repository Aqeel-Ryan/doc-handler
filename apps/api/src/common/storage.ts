import { HttpException } from '@nestjs/common';
import { ObjectMissing, type ObjectStore } from '@spot/storage';
import { Coded } from './errors.ts';

/** What a person is told when file storage is configured but not answering (docs/records/FAILURE-BEHAVIOUR.md). */
export const STORAGE_DOWN = 'File storage is not answering right now. Nothing was lost: try again in a few minutes.';

/**
 * The store, with every failure of the store itself turned into a plain 503. A missing object (ObjectMissing) and our own coded errors pass through unchanged.
 * Used inside a transaction, the 503 also rolls the transaction back, so a quotation whose PDF could not be kept is not half made.
 */
export function guardedStore(store: ObjectStore, message = STORAGE_DOWN): ObjectStore {
  const wrap = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    try { return await fn(...a); } catch (e) {
      if (e instanceof ObjectMissing || e instanceof HttpException) throw e;
      console.error(`[storage] ${e instanceof Error ? e.message : 'failed'}`);
      throw new Coded(503, 'storage_down', message);
    }
  };
  return {
    ensureReady: wrap(() => store.ensureReady()),
    put: wrap((key: string, bytes: Uint8Array, contentType: string) => store.put(key, bytes, contentType)),
    get: wrap((key: string, versionId?: string | null) => store.get(key, versionId)),
    purge: wrap((key: string) => store.purge(key)),
    ...(store.list ? { list: wrap((prefix: string) => store.list!(prefix)) } : {}),
  };
}
