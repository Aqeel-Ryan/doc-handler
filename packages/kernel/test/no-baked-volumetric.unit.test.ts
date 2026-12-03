import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx|mjs)$/.test(name) && !name.endsWith('.d.ts')) yield p;
  }
}

describe('no volumetric factor is baked into the code', () => {
  it('the literal 167 and a KG_PER_CBM / kgPerCbm constant appear nowhere in packages/*/src or apps/*/src: the divisor is the company setting', () => {
    const roots = [...readdirSync(join(ROOT, 'packages')).map((d) => join(ROOT, 'packages', d, 'src')), ...readdirSync(join(ROOT, 'apps')).map((d) => join(ROOT, 'apps', d, 'src'))];
    const hits: string[] = [];
    for (const r of roots) {
      try { statSync(r); } catch { continue; }
      for (const f of sources(r)) {
        readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (/\b167\b|KG_PER_CBM|kgPerCbm/i.test(line)) hits.push(`${f.slice(ROOT.length + 1)}:${i + 1}`); });
      }
    }
    expect(hits).toEqual([]);
  });
});
