import {
  CreateBucketCommand, DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, ListObjectVersionsCommand,
  PutBucketVersioningCommand, PutObjectCommand, S3Client,
} from '@aws-sdk/client-s3';
import type { ObjectStore } from '@marsa/kernel';

/** The stored object (or the recorded version of it) no longer exists. Re-running will not bring it back. */
export class ObjectMissing extends Error {}

/** S3 reports a missing key or version by name; an unknown version id format comes back as InvalidArgument. */
function isMissing(err: unknown): boolean {
  const e = err as { name?: string; message?: string };
  return e.name === 'NoSuchKey' || e.name === 'NoSuchVersion' || (e.name === 'InvalidArgument' && /version/i.test(e.message ?? ''));
}

/** S3-compatible, versioned object store for raw documents and evidence (SPEC §4). */
export class S3ObjectStore implements ObjectStore {
  private readonly s3: S3Client;

  constructor(private readonly bucket: string, opts: { endpoint?: string; region: string; accessKeyId?: string; secretAccessKey?: string }) {
    this.s3 = new S3Client({
      region: opts.region,
      endpoint: opts.endpoint,
      forcePathStyle: !!opts.endpoint,
      credentials: opts.accessKeyId ? { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey ?? '' } : undefined,
    });
  }

  static fromEnv(): S3ObjectStore {
    return new S3ObjectStore(process.env.S3_BUCKET ?? 'marsa-documents', {
      endpoint: process.env.S3_ENDPOINT || undefined,
      region: process.env.S3_REGION ?? 'me-central-1',
      accessKeyId: process.env.S3_ACCESS_KEY,
      secretAccessKey: process.env.S3_SECRET_KEY,
    });
  }

  async ensureReady(): Promise<void> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      try {
        await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch (e) {
        // API and worker start together; whichever loses the create race sees this.
        if ((e as { name?: string }).name !== 'BucketAlreadyOwnedByYou') throw e;
      }
    }
    await this.s3.send(new PutBucketVersioningCommand({ Bucket: this.bucket, VersioningConfiguration: { Status: 'Enabled' } }));
  }

  async put(key: string, bytes: Uint8Array, contentType: string) {
    const r = await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: contentType }));
    return { versionId: r.VersionId ?? null };
  }

  async get(key: string, versionId?: string | null): Promise<Uint8Array> {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, VersionId: versionId ?? undefined }));
      return new Uint8Array(await r.Body!.transformToByteArray());
    } catch (err) {
      if (isMissing(err)) throw new ObjectMissing(`${key}${versionId ? ` (version ${versionId})` : ''}: ${(err as Error).message}`);
      throw err;
    }
  }

  async purge(key: string): Promise<number> {
    // The bucket is versioned: deleting by key only adds a delete marker, so remove each version by id.
    let removed = 0;
    for (;;) {
      const list = await this.s3.send(new ListObjectVersionsCommand({ Bucket: this.bucket, Prefix: key }));
      const ids = [...(list.Versions ?? []), ...(list.DeleteMarkers ?? [])]
        .filter((v) => v.Key === key)
        .map((v) => ({ Key: key, VersionId: v.VersionId }));
      if (!ids.length) return removed;
      const r = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: ids, Quiet: true } }));
      if (r.Errors?.length) throw new Error(`could not delete ${key}: ${r.Errors[0]!.Message ?? r.Errors[0]!.Code}`);
      removed += ids.length;
    }
  }
}

/** In-memory store for tests. */
export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  async ensureReady() {}
  async put(key: string, bytes: Uint8Array) {
    this.objects.set(key, bytes);
    return { versionId: null };
  }
  async get(key: string) {
    const v = this.objects.get(key);
    if (!v) throw new ObjectMissing(`no object ${key}`);
    return v;
  }
  async purge(key: string) {
    return this.objects.delete(key) ? 1 : 0;
  }
}
