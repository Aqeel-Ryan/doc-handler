import { HttpException } from '@nestjs/common';
import { ObjectMissing, type ObjectStore } from '@spot/storage';
import { FileNotOpenable, FilesNotSealable } from '@spot/kernel';
import { Coded } from './errors.ts';

/** What a person is told when file storage is configured but not answering (docs/records/FAILURE-BEHAVIOUR.md). */
export const STORAGE_DOWN = 'File storage is not answering right now. Nothing was lost: try again in a few minutes.';
/** Round 5.2: a stored file that is there but does not open (sealed with a key this server does not have, changed, or not sealed while sealing is required). Not "try again": an Admin must look. */
export const FILE_NOT_OPENABLE = 'This stored file cannot be opened on this server (its seal does not open with the keys set up here, or it was changed). Nothing was sent or changed: ask your Admin.';
/** Round 5.2: no FILE key, so no file can be kept sealed. */
export const FILES_NOT_SEALABLE = 'Files cannot be kept on this server right now (file sealing is not set up). Nothing was kept: ask your Admin.';

/**
 * The store, with every failure of the store itself turned into a plain 503. A missing object (ObjectMissing) and our own coded errors pass through unchanged.
 * Used inside a transaction, the 503 also rolls the transaction back, so a quotation whose PDF could not be kept is not half made.
 */
export function guardedStore(store: ObjectStore, message = STORAGE_DOWN): ObjectStore {
  const wrap = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    try { return await fn(...a); } catch (e) {
      if (e instanceof ObjectMissing || e instanceof HttpException) throw e;
      if (e instanceof FileNotOpenable) { console.error(`[storage] a stored file does not open: ${e.message}`); throw new Coded(500, 'file_not_openable', FILE_NOT_OPENABLE); }
      if (e instanceof FilesNotSealable) { console.error(`[storage] ${e.message}`); throw new Coded(503, 'files_not_sealable', FILES_NOT_SEALABLE); }
      console.error(`[storage] ${e instanceof Error ? e.message : 'failed'}`);
      throw new Coded(503, 'storage_down', message);
    }
  };
  return {
    ...((store as { sealed?: boolean }).sealed === true ? { sealed: true as const } : {}),   // round 5.2: kept, so the WhatsApp file path still sees a sealing store through this wrapper
    ensureReady: wrap(() => store.ensureReady()),
    put: wrap((key: string, bytes: Uint8Array, contentType: string) => store.put(key, bytes, contentType)),
    get: wrap((key: string, versionId?: string | null) => store.get(key, versionId)),
    purge: wrap((key: string) => store.purge(key)),
    ...(store.list ? { list: wrap((prefix: string) => store.list!(prefix)) } : {}),
  };
}
