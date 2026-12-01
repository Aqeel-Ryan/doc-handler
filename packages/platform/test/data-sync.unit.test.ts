import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSafeDataPath, mergeManifest, planFetch, scanLocal, sha256File, type Manifest } from '../src/data-sync.ts';

describe('data sync', () => {
  it('only paths inside the data roots are allowed', () => {
    for (const ok of ['fixtures/corpora/argus/documents/a.pdf', 'packages/module-requirements/data/marsa_customs_lookup.sqlite', 'fixtures/pdf/05_packing_list.pdf']) expect(isSafeDataPath(ok), ok).toBe(true);
    for (const bad of ['', '/etc/passwd', '../x', 'fixtures/corpora/../../.env', 'fixtures/corpora/./a', '.env', 'apps/api/src/main.ts', 'fixtures/corporax/a', 'fixtures\\pdf\\a.pdf', 'fixtures/pdf/a\0.pdf']) expect(isSafeDataPath(bad), bad).toBe(false);
  });

  it('plans download, keep and refresh, and refuses an unsafe manifest', () => {
    const m: Manifest = { version: 1, files: [
      { path: 'fixtures/pdf/a.pdf', sha256: 'aa', bytes: 1 }, { path: 'fixtures/pdf/b.pdf', sha256: 'bb', bytes: 1 }, { path: 'fixtures/pdf/c.pdf', sha256: 'cc', bytes: 1 },
    ] };
    const have: Record<string, string> = { 'fixtures/pdf/a.pdf': 'aa', 'fixtures/pdf/b.pdf': 'stale' };
    expect(planFetch(m, (p) => have[p] ?? null).map((a) => a.action)).toEqual(['keep', 'refresh', 'download']);
    expect(() => planFetch({ version: 1, files: [{ path: '../evil', sha256: 'x', bytes: 1 }] }, () => null)).toThrow(/not allowed/);
  });

  it('hashes files, scans the roots, and merges without losing entries held elsewhere', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marsa-data-'));
    fs.mkdirSync(path.join(root, 'fixtures/pdf'), { recursive: true });
    fs.mkdirSync(path.join(root, 'fixtures/scans'), { recursive: true });
    fs.writeFileSync(path.join(root, 'fixtures/pdf/a.pdf'), 'hello');
    fs.writeFileSync(path.join(root, 'fixtures/scans/expected.json'), '{}');
    fs.writeFileSync(path.join(root, 'fixtures/scans/bl.jpeg'), 'img');
    fs.writeFileSync(path.join(root, 'README.md'), 'not data');
    expect(sha256File(path.join(root, 'fixtures/pdf/a.pdf'))).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    const local = scanLocal(root);
    expect(local.map((e) => e.path)).toEqual(['fixtures/pdf/a.pdf', 'fixtures/scans/bl.jpeg']);
    const merged = mergeManifest({ version: 1, files: [{ path: 'fixtures/corpora/x.pdf', sha256: 'kept', bytes: 9 }, { path: 'fixtures/pdf/a.pdf', sha256: 'old', bytes: 1 }] }, local);
    expect(merged.files.map((e) => [e.path, e.sha256 === 'old'])).toEqual([['fixtures/corpora/x.pdf', false], ['fixtures/pdf/a.pdf', false], ['fixtures/scans/bl.jpeg', false]]);
    expect(merged.files.find((e) => e.path === 'fixtures/corpora/x.pdf')!.sha256).toBe('kept');
  });
});
