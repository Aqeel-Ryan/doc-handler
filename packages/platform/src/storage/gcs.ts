import { Storage } from '@google-cloud/storage';
import type { ObjectStore } from '@marsa/kernel';
import { ObjectMissing, S3ObjectStore } from './s3.ts';

/**
 * Google Cloud Storage through its own API, signed in as the Cloud Run service account (no stored keys: the org
 * blocks HMAC keys, which the S3 interface would need). The bucket and its object versioning are created with
 * gcloud; the version id is the object's generation number, the same role S3's VersionId plays.
 */
export class GcsObjectStore implements ObjectStore {
  private readonly bucket;

  constructor(bucketName: string, storage = new Storage()) {
    this.bucket = storage.bucket(bucketName);
  }

  async ensureReady(): Promise<void> {
    const [exists] = await this.bucket.exists();
    if (!exists) throw new Error(`GCS bucket ${this.bucket.name} does not exist; create it (with versioning) first`);
  }

  async put(key: string, bytes: Uint8Array, contentType: string) {
    const file = this.bucket.file(key);
    await file.save(Buffer.from(bytes), { contentType, resumable: false });
    const generation = file.metadata.generation ?? (await file.getMetadata())[0].generation;
    return { versionId: generation ? String(generation) : null };
  }

  async get(key: string, versionId?: string | null): Promise<Uint8Array> {
    try {
      const file = this.bucket.file(key, versionId ? { generation: Number(versionId) } : undefined);
      const [buf] = await file.download();
      return new Uint8Array(buf);
    } catch (err) {
      const code = (err as { code?: number }).code;
      if (code === 404 || code === 400) throw new ObjectMissing(`${key}${versionId ? ` (version ${versionId})` : ''}: ${(err as Error).message}`);
      throw err;
    }
  }

  /** Versioned bucket: deleting by name only archives the live copy, so delete every generation. */
  async purge(key: string): Promise<number> {
    const [files] = await this.bucket.getFiles({ prefix: key, versions: true });
    const mine = files.filter((f) => f.name === key);
    for (const f of mine) await this.bucket.file(key, { generation: Number(f.metadata.generation) }).delete({ ignoreNotFound: true });
    return mine.length;
  }
}

/** STORAGE_BACKEND=gcs (Cloud Run) uses GCS_BUCKET; anything else is the S3 store (MinIO locally). */
export function objectStoreFromEnv(): ObjectStore {
  return process.env.STORAGE_BACKEND === 'gcs'
    ? new GcsObjectStore(process.env.GCS_BUCKET ?? 'marsa-documents')
    : S3ObjectStore.fromEnv();
}

/** A bucket handle for the data-sync tool (tools/scripts/data-sync.ts). Signs in with the caller's Google credentials. */
export const openDataBucket = (name: string) => new Storage().bucket(name);
