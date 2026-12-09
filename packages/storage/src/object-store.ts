import {
  CreateBucketCommand, DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, ListObjectsV2Command, ListObjectVersionsCommand,
  PutBucketVersioningCommand, PutObjectCommand, S3Client,
} from '@aws-sdk/client-s3';

export interface ObjectStore {
  ensureReady(): Promise<void>;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<{ versionId: string | null }>;
  get(key: string, versionId?: string | null): Promise<Uint8Array>;
  /** Remove every version of the key; returns how many were removed. */
  purge(key: string): Promise<number>;
  /** The keys stored under a prefix, with when each was last written. Used by the sweeps that remove objects no row holds any more (the hand-over PDFs, decision 66). */
  list?(prefix: string): Promise<Array<{ key: string; modifiedAt: Date }>>;
  /**
   * Remove only the versions OLDER than `checkedVersionId` (the version the job opened or read back), and only while it is still the newest: when something newer was written since, nothing is removed and
   * null is returned (the caller flags it; the next run finishes). Returns how many versions were removed. Round 5.2: a file sealed again in place must not leave its plain or old-key copies behind,
   * and must never delete a copy nobody checked.
   */
  purgeOlderThan?(key: string, checkedVersionId: string): Promise<number | null>;
  /** Round 5.2 (the sealing job's race checks): the latest bytes with their version id; every version id of the key, newest first (delete markers included); one version removed. */
  getVersioned?(key: string): Promise<{ bytes: Uint8Array; versionId: string | null }>;
  versionIds?(key: string): Promise<string[]>;
  deleteVersion?(key: string, versionId: string): Promise<void>;
}

/** The stored object (or the recorded version of it) no longer exists. Re-running will not bring it back. */
export class ObjectMissing extends Error {}

function isMissing(err: unknown): boolean {
  const e = err as { name?: string; message?: string };
  return e.name === 'NoSuchKey' || e.name === 'NoSuchVersion' || (e.name === 'InvalidArgument' && /version/i.test(e.message ?? ''));
}

/** S3-compatible, versioned object store (MinIO in development). Path-style addressing when an endpoint is given. */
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

  static fromEnv(env: NodeJS.ProcessEnv = process.env): S3ObjectStore {
    return new S3ObjectStore(env.S3_BUCKET?.trim() || 'spot-files', {
      endpoint: env.S3_ENDPOINT?.trim() || undefined,
      region: env.S3_REGION?.trim() || 'me-central-1',
      accessKeyId: env.S3_ACCESS_KEY || undefined,
      secretAccessKey: env.S3_SECRET_KEY || undefined,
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
    // Versioned bucket: deleting by key only adds a delete marker, so remove each version by id.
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

  async getVersioned(key: string): Promise<{ bytes: Uint8Array; versionId: string | null }> {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return { bytes: new Uint8Array(await r.Body!.transformToByteArray()), versionId: r.VersionId ?? null };
    } catch (err) {
      if (isMissing(err)) throw new ObjectMissing(`${key}: ${(err as Error).message}`);
      throw err;
    }
  }

  async versionIds(key: string): Promise<string[]> {
    // S3 lists a key's versions newest first: that order is kept (times have only second precision); a delete marker is placed by its time, ties after the versions
    const all: Array<{ id: string; latest: boolean; at: number; n: number }> = [];
    let keyMarker: string | undefined, versionMarker: string | undefined, n = 0;
    do {
      const list = await this.s3.send(new ListObjectVersionsCommand({ Bucket: this.bucket, Prefix: key, KeyMarker: keyMarker, VersionIdMarker: versionMarker }));
      for (const v of list.Versions ?? []) if (v.Key === key && v.VersionId) all.push({ id: v.VersionId, latest: !!v.IsLatest, at: v.LastModified?.getTime() ?? 0, n: n++ });
      for (const m of list.DeleteMarkers ?? []) if (m.Key === key && m.VersionId) all.push({ id: m.VersionId, latest: !!m.IsLatest, at: m.LastModified?.getTime() ?? 0, n: 1e9 + n++ });
      keyMarker = list.IsTruncated ? list.NextKeyMarker : undefined;
      versionMarker = list.IsTruncated ? list.NextVersionIdMarker : undefined;
    } while (keyMarker);
    const versionsOnly = all.filter((v) => v.n < 1e9);
    if (all.length === versionsOnly.length) return versionsOnly.sort((a, b) => Number(b.latest) - Number(a.latest) || a.n - b.n).map((v) => v.id);
    return all.sort((a, b) => Number(b.latest) - Number(a.latest) || b.at - a.at || a.n - b.n).map((v) => v.id);
  }

  async deleteVersion(key: string, versionId: string): Promise<void> {
    const r = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: [{ Key: key, VersionId: versionId }], Quiet: true } }));
    if (r.Errors?.length) throw new Error(`could not delete a version of ${key}: ${r.Errors[0]!.Message ?? r.Errors[0]!.Code}`);
  }

  async purgeOlderThan(key: string, checkedVersionId: string): Promise<number | null> {
    const ids = await this.versionIds(key);
    if (ids[0] !== checkedVersionId) return null;   // something newer was written (or the latest is a delete marker): nothing is removed
    const old = ids.slice(1).map((VersionId) => ({ Key: key, VersionId }));
    let removed = 0;
    for (let i = 0; i < old.length; i += 1000) {
      const part = old.slice(i, i + 1000);
      const r = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: part, Quiet: true } }));
      if (r.Errors?.length) throw new Error(`could not delete an older version of ${key}: ${r.Errors[0]!.Message ?? r.Errors[0]!.Code}`);
      removed += part.length;
    }
    return removed;
  }

  async list(prefix: string): Promise<Array<{ key: string; modifiedAt: Date }>> {
    const out: Array<{ key: string; modifiedAt: Date }> = [];
    let token: string | undefined;
    do {
      const r = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents ?? []) if (o.Key) out.push({ key: o.Key, modifiedAt: o.LastModified ?? new Date(0) });
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }
}

/** In-memory store for tests. Keeps every version, like the versioned bucket. */
export class MemoryObjectStore implements ObjectStore {
  private readonly versions = new Map<string, Array<{ id: string; bytes: Uint8Array }>>();
  private readonly written = new Map<string, Date>();
  private seq = 0;
  async ensureReady() {}
  async put(key: string, bytes: Uint8Array, _contentType?: string) {
    const id = `v${++this.seq}`;
    const list = this.versions.get(key) ?? [];
    list.push({ id, bytes: new Uint8Array(bytes) });
    this.versions.set(key, list);
    this.written.set(key, new Date());
    return { versionId: id };
  }
  async get(key: string, versionId?: string | null) {
    const list = this.versions.get(key);
    const v = versionId ? list?.find((x) => x.id === versionId) : list?.[list.length - 1];
    if (!v) throw new ObjectMissing(`no object ${key}${versionId ? ` (version ${versionId})` : ''}`);
    return new Uint8Array(v.bytes);
  }
  async purge(key: string) {
    const n = this.versions.get(key)?.length ?? 0;
    this.versions.delete(key);
    this.written.delete(key);
    return n;
  }
  async getVersioned(key: string) {
    const list = this.versions.get(key);
    const v = list?.[list.length - 1];
    if (!v) throw new ObjectMissing(`no object ${key}`);
    return { bytes: new Uint8Array(v.bytes), versionId: v.id };
  }
  async versionIds(key: string) { return (this.versions.get(key) ?? []).map((v) => v.id).reverse(); }
  async deleteVersion(key: string, versionId: string) {
    const list = (this.versions.get(key) ?? []).filter((v) => v.id !== versionId);
    if (list.length) this.versions.set(key, list); else { this.versions.delete(key); this.written.delete(key); }
  }
  async purgeOlderThan(key: string, checkedVersionId: string) {
    const list = this.versions.get(key) ?? [];
    if (list[list.length - 1]?.id !== checkedVersionId) return null;
    this.versions.set(key, list.slice(-1));
    return list.length - 1;
  }
  /** Every version still held for a key, oldest first (tests: nothing older than the sealed copy is left). */
  versionsOf(key: string): Uint8Array[] { return (this.versions.get(key) ?? []).map((v) => new Uint8Array(v.bytes)); }
  async list(prefix: string) {
    return [...this.versions.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, modifiedAt: this.written.get(key) ?? new Date(0) }));
  }
}

/** S3 when S3_ENDPOINT is set; the in-memory store only under NODE_ENV=test; otherwise an error. */
export function objectStoreFromEnv(env: NodeJS.ProcessEnv = process.env): ObjectStore {
  if (env.S3_ENDPOINT?.trim()) return S3ObjectStore.fromEnv(env);
  if (env.NODE_ENV === 'test') return new MemoryObjectStore();
  throw new Error('no object store configured: set S3_ENDPOINT (and S3_BUCKET, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY); the in-memory store is only for NODE_ENV=test');
}
