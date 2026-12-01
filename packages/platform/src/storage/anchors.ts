import fs from 'node:fs';
import path from 'node:path';
import { Storage } from '@google-cloud/storage';
import type { AnchorStore } from '@marsa/kernel';

/** The subset of a GCS bucket the anchor store uses (so a test can stand in for it). */
export interface AnchorBucket {
  name: string;
  exists(): Promise<[boolean]>;
  file(key: string): { save(body: string, opts: Record<string, unknown>): Promise<void>; download(): Promise<[Buffer]> };
  getFiles(opts: { prefix: string }): Promise<[Array<{ name: string }>]>;
}

/**
 * Anchors in a Google Cloud Storage bucket with a locked retention policy (END-CHECKLIST L): signed in as the worker's service account, which needs create, read and list on the bucket
 * and no delete. `ifGenerationMatch: 0` makes a write create-only: a second write for the same key answers 412 and is reported as 'exists'.
 */
export class GcsAnchorStore implements AnchorStore {
  readonly id: string;
  constructor(private readonly bucket: AnchorBucket) { this.id = `gcs:${bucket.name}`; }
  static fromName(name: string, storage = new Storage()) { return new GcsAnchorStore(storage.bucket(name) as unknown as AnchorBucket); }

  async ensureReady() {
    const [ok] = await this.bucket.exists();
    if (!ok) throw new Error(`the audit anchor bucket ${this.bucket.name} does not exist: create it with a retention policy first (END-CHECKLIST L)`);
  }
  async putIfAbsent(key: string, body: string) {
    try { await this.bucket.file(key).save(body, { contentType: 'application/json', resumable: false, preconditionOpts: { ifGenerationMatch: 0 } }); return 'written' as const; }
    catch (e) { if ((e as { code?: number }).code === 412) return 'exists' as const; throw e; }
  }
  async get(key: string) {
    try { return (await this.bucket.file(key).download())[0].toString('utf8'); }
    catch (e) { if ((e as { code?: number }).code === 404) return null; throw e; }
  }
  async list(prefix: string) { return (await this.bucket.getFiles({ prefix }))[0].map((f) => f.name); }
}

/** A folder, for a developer machine: create-only like the bucket, but NOT tamper-proof (whoever can write the database can write the folder). Never for a pilot. */
export class FileAnchorStore implements AnchorStore {
  readonly id: string;
  constructor(private readonly dir: string) { this.id = `file:${dir}`; }
  async ensureReady() { fs.mkdirSync(this.dir, { recursive: true }); }
  async putIfAbsent(key: string, body: string) {
    const f = path.join(this.dir, key);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    try { fs.writeFileSync(f, body, { flag: 'wx' }); return 'written' as const; } catch (e) { if ((e as { code?: string }).code === 'EEXIST') return 'exists' as const; throw e; }
  }
  async get(key: string) { try { return fs.readFileSync(path.join(this.dir, key), 'utf8'); } catch { return null; } }
  async list(prefix: string) {
    const d = path.join(this.dir, prefix);
    return fs.existsSync(d) ? fs.readdirSync(d).map((n) => `${prefix}${n}`) : [];
  }
}

/** AUDIT_ANCHOR_BUCKET (GCS) or AUDIT_ANCHOR_DIR (a folder, development only); neither set: anchoring is off and null is returned. */
export function anchorStoreFromEnv(env: NodeJS.ProcessEnv = process.env): AnchorStore | null {
  if (env.AUDIT_ANCHOR_BUCKET?.trim()) return GcsAnchorStore.fromName(env.AUDIT_ANCHOR_BUCKET.trim());
  if (env.AUDIT_ANCHOR_DIR?.trim()) return new FileAnchorStore(env.AUDIT_ANCHOR_DIR.trim());
  return null;
}
