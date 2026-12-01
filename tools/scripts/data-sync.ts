// The data that stays out of git (tariff database, real-document corpora, scans) lives in a private bucket in me-central1.
//   pnpm data:fetch      download what is missing or changed (checks every SHA-256); a fresh clone then passes its tests
//   pnpm data:manifest   on a machine that HAS files: list them with their hashes into tools/data/manifest.json (commit it)
//   pnpm data:push       upload every file in the manifest that exists locally (needs write access)
// Needs MARSA_DATA_BUCKET (the bucket name) and Google credentials: `gcloud auth application-default login`.
import fs from 'node:fs';
import path from 'node:path';
import { isSafeDataPath, mergeManifest, openDataBucket, planFetch, scanLocal, sha256File, type Manifest } from '@marsa/platform';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const MANIFEST = path.join(root, 'tools/data/manifest.json');
const PREFIX = 'data/';
const cmd = process.argv[2];

const readManifest = (): Manifest | null => (fs.existsSync(MANIFEST) ? (JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) as Manifest) : null);
const bucket = () => {
  const name = process.env.MARSA_DATA_BUCKET?.trim();
  if (!name) { console.error('Set MARSA_DATA_BUCKET to the bucket name (see docs/guides/running-locally.md, "Data files").'); process.exit(2); }
  return openDataBucket(name);
};
const local = (p: string) => { const f = path.join(root, p); return fs.existsSync(f) ? sha256File(f) : null; };

if (cmd === 'manifest') {
  const m = mergeManifest(readManifest(), scanLocal(root));
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, `${JSON.stringify(m, null, 2)}\n`);
  console.log(`manifest: ${m.files.length} file(s), ${(m.files.reduce((n, e) => n + e.bytes, 0) / 1e6).toFixed(1)} MB`);
} else if (cmd === 'fetch') {
  const m = readManifest();
  if (!m?.files.length) { console.log('tools/data/manifest.json lists no files yet: nothing to fetch.'); process.exit(0); }
  const b = bucket();
  let got = 0;
  for (const a of planFetch(m, local)) {
    if (a.action === 'keep') continue;
    const dest = path.join(root, a.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.part`;
    await b.file(PREFIX + a.path).download({ destination: tmp });
    if (sha256File(tmp) !== a.entry.sha256) { fs.rmSync(tmp); console.error(`REFUSED ${a.path}: the downloaded file does not match the manifest hash`); process.exit(1); }
    fs.renameSync(tmp, dest);
    got++;
    console.log(`${a.action === 'download' ? 'downloaded' : 'updated'} ${a.path}`);
  }
  console.log(`${got} file(s) fetched, ${m.files.length - got} already current`);
} else if (cmd === 'push') {
  const m = readManifest();
  if (!m) { console.error('No manifest: run pnpm data:manifest first.'); process.exit(2); }
  const b = bucket();
  const [meta] = await b.getMetadata();
  if (meta.location?.toLowerCase() !== 'me-central1') { console.error(`Refusing: the bucket is in ${meta.location}, not me-central1.`); process.exit(1); }
  let sent = 0;
  for (const e of m.files) {
    if (!isSafeDataPath(e.path) || local(e.path) !== e.sha256) continue; // only what this machine holds, unchanged since the manifest
    await b.upload(path.join(root, e.path), { destination: PREFIX + e.path });
    sent++;
    console.log(`uploaded ${e.path}`);
  }
  console.log(`${sent} file(s) uploaded`);
} else {
  console.error('usage: tsx tools/scripts/data-sync.ts fetch | manifest | push');
  process.exit(2);
}
