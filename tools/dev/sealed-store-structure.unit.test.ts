import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { open } from '../../packages/kernel/src/keyring.ts';
import { FILE_PREFIXES, SEALED_COLUMNS } from '../../packages/kernel/src/key-rotation.ts';
import { tokenBind } from '../../packages/mail/src/google.ts';
import { passwordBind } from '../../packages/mail/src/imap-mailbox.ts';
import { sealSecret } from '../../packages/access/src/mfa.ts';
import { waBind } from '../../packages/intake/src/whatsapp/keys.ts';

/**
 * ROUND 5.2, STRUCTURE: every stored file goes through the ONE sealed store, and the rotation knows every sealed column (docs/records/SEALING.md).
 *  1. No code that runs against a real store (apps/<x>/src, packages/<x>/src, tools/scripts, e2e) builds a raw object store (S3 or in-memory, or objectStoreFromEnv) unless it is wrapped at once in
 *     sealedObjectStore(...). Only packages/storage/src defines them. So every put and get of the product reaches the store through the sealing.
 *  2. Nothing outside the rotation job reaches past the wrapper to the raw store (`.raw.put` / `.raw.get`), and nothing outside packages/kernel seals or opens a file by hand.
 *  3. Every sealed column the code writes (a waBind of a table and field; a migration's *_sealed / *_ciphertext column; the learning secret) is in SEALED_COLUMNS, with the bind the code uses.
 *  4. tools/ops copies whole buckets only (mc mirror): no script writes new content into a bucket. apps/api/test/sealed-deps.unit.test.ts checks by TYPE that the app's file store is a SealedObjectStore.
 *  5. Every object-key prefix the product writes is a `<kind>/<company>/` key listed in FILE_PREFIXES (so it can be bound to its company).
 */
const root = path.resolve(import.meta.dirname, '../..');
function files(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', '.results', '.report', '.logs', '.auth'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files(p, out); else if (/\.(ts|tsx|mts)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}
const rel = (p: string) => path.relative(root, p).split(path.sep).join('/');
const productSources = (): string[] => [
  ...fs.readdirSync(path.join(root, 'apps')).flatMap((a) => files(path.join(root, 'apps', a, 'src'))),
  ...fs.readdirSync(path.join(root, 'packages')).flatMap((p) => files(path.join(root, 'packages', p, 'src'))),
  ...files(path.join(root, 'tools/scripts')),
  ...fs.readdirSync(path.join(root, 'e2e')).filter((f) => f.endsWith('.ts')).map((f) => path.join(root, 'e2e', f)),
].filter((f) => !rel(f).startsWith('packages/storage/src/'));

describe('every stored file goes through the sealed store', () => {
  it('[seal:no-raw-store] no product code builds a raw object store that is not wrapped at once by sealedObjectStore(...)', () => {
    const RAW = /(new\s+(?:MemoryObjectStore|S3ObjectStore)\s*\(|S3ObjectStore\.fromEnv\s*\(|\bobjectStoreFromEnv\s*\()/g;
    const bad: string[] = [];
    let wrapped = 0;
    for (const f of productSources()) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(RAW)) {
        if (/import\s*\{[^}]*$/.test(src.slice(Math.max(0, m.index! - 200), m.index!))) continue;   // an import list, not a call
        if (/sealedObjectStore\(\s*$/.test(src.slice(Math.max(0, m.index! - 40), m.index!))) wrapped++;
        else bad.push(`${rel(f)}: ${src.slice(m.index!, m.index! + 40).split('\n')[0]}`);
      }
    }
    expect(bad, 'a raw object store in product code: wrap it in sealedObjectStore(...) (packages/kernel/src/sealed-files.ts)').toEqual([]);
    expect(wrapped, 'the API, the worker, the browser-test door, the e2e seed and the rotation command each wrap their store').toBeGreaterThanOrEqual(5);
  });

  it('[seal:no-bypass] nothing reaches past the wrapper to the raw store, and nothing outside the kernel seals or opens a file by hand', () => {
    const bad: string[] = [];
    for (const f of productSources()) {
      const r = rel(f), src = fs.readFileSync(f, 'utf8');
      if (/\.raw\.(put|get|purge)\s*\(/.test(src) && r !== 'packages/kernel/src/key-rotation.ts' && r !== 'packages/kernel/src/sealed-files.ts') bad.push(`${r}: uses the raw store`);
      if (/\b(sealFile|openFile|openLegacyWaFile)\s*\(/.test(src) && !r.startsWith('packages/kernel/src/')) bad.push(`${r}: seals or opens a file by hand`);
      if (/\b(sealBytes|openBytes)\s*\(/.test(src)) bad.push(`${r}: a second file sealing (round 4.3's sealBytes/openBytes are gone)`);
    }
    expect(bad).toEqual([]);
  });

  it('[seal:ops] tools/ops only copies the bucket byte for byte (mc mirror, which keeps each object under its key, so its seal still opens): nothing there writes new content into a bucket', () => {
    const dir = path.join(root, 'tools/ops');
    const bad: string[] = [];
    let mirrors = 0;
    for (const f of fs.readdirSync(dir)) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      mirrors += (src.match(/\bmc mirror\b/g) ?? []).length;
      if (/\bmc (cp|pipe|put)\b|aws s3 (cp|sync)|PutObject|objectStoreFromEnv|S3ObjectStore/.test(src)) bad.push(`tools/ops/${f}`);
    }
    expect(bad).toEqual([]);
    expect(mirrors).toBeGreaterThan(0);
  });

  it('[seal:prefixes] every object key the product writes starts with a listed prefix and names the company second', () => {
    const KEY = /`((?:[a-z-]+\/)+)\$\{(?:tenantId|req\.tenantId|tenant|t)\}\//g;
    const seen = new Set<string>();
    for (const f of productSources().filter((x) => /^(apps|packages)\//.test(rel(x)))) for (const m of fs.readFileSync(f, 'utf8').matchAll(KEY)) seen.add(m[1]!);
    expect([...seen].sort()).toEqual([...FILE_PREFIXES].sort());
  });
});

describe('the rotation knows every sealed column', () => {
  it('[rotate:registry-code] every waBind(table, field) the code seals with is a registered column with the same bind; mail, two-step and learning binds match the code', () => {
    const used = new Set<string>();
    for (const f of productSources()) for (const m of fs.readFileSync(f, 'utf8').matchAll(/waBind\(\s*'([a-z_]+)',\s*'([a-z_]+)'/g)) used.add(`${m[1]}.${m[2]}`);
    const reg = new Map(SEALED_COLUMNS.filter((c) => c.purpose === 'WA').map((c) => [`${c.table}.${c.column.replace(/_sealed$/, '')}`, c]));
    expect([...used].filter((u) => !reg.has(u)), 'a WhatsApp value sealed with a bind the rotation does not know').toEqual([]);
    for (const [k, c] of reg) { const [table, field] = k.split('.'); expect(c.bind('x1'), k).toBe(waBind(table as never, field!, 'x1')); }
    const col = (t: string, c: string) => SEALED_COLUMNS.find((x) => x.table === t && x.column === c)!;
    expect(col('mailbox', 'token_ciphertext').bind('m1')).toBe(tokenBind('m1'));
    expect(col('mailbox', 'password_ciphertext').bind('m1')).toBe(passwordBind('m1'));
    const env = { MFA_KEY: Buffer.alloc(32, 3).toString('base64') } as NodeJS.ProcessEnv;
    expect(open('MFA', sealSecret('S3CRET', 'u1', env), env, col('user_mfa', 'secret_ciphertext').bind('u1')).plaintext).toBe('S3CRET');
    const learn = fs.readFileSync(path.join(root, 'packages/kernel/src/learning/key.ts'), 'utf8');
    expect(learn).toContain('const bind = `learning_secret:${tenant}`');
    expect(col('learning_secret', 'sealed').bind('t1')).toBe('learning_secret:t1');
  });

  it('[rotate:registry-schema] every *_sealed and *_ciphertext column the migrations make, and learning_secret.sealed, is in the registry', () => {
    const cols = new Set<string>();
    const dir = path.join(root, 'packages/db/migrations');
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql'))) {
      const sql = fs.readFileSync(path.join(dir, f), 'utf8').replace(/--[^\n]*/g, '');
      for (const t of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)) for (const c of t[2]!.matchAll(/^\s*(\w+_(?:sealed|ciphertext))\s/gm)) cols.add(`${t[1]}.${c[1]}`);
      for (const a of sql.matchAll(/ALTER TABLE (\w+) ADD COLUMN (\w+_(?:sealed|ciphertext))\b/g)) cols.add(`${a[1]}.${a[2]}`);
    }
    cols.add('learning_secret.sealed');
    const reg = new Set(SEALED_COLUMNS.map((c) => `${c.table}.${c.column}`));
    expect([...cols].filter((c) => !reg.has(c)).sort(), 'a sealed column the rotation would leave under the old key').toEqual([]);
    expect([...reg].filter((c) => !cols.has(c)).sort(), 'a registered column no migration makes').toEqual([]);
  });
});
