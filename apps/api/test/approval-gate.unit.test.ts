import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Brief rule 1: no outbound adapter runs without an approval record. Proven structurally, so a new adapter that skips
 * the ApprovalGate fails CI:
 *   - every outbound method listed in ADAPTERS takes a grant and calls requireGrant() before anything else;
 *   - every call to one of them passes a variable named `grant` as its first argument;
 *   - requireGrant is the only way to get past, and ApprovalGrant has no public constructor (kernel unit test).
 * To add an adapter (TMS push, customs filing, chat to a customer...): add it here in the same change.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

const ADAPTERS: Array<{ file: string; method: string }> = [
  { file: 'packages/mail/src/google.ts', method: 'sendRaw' },
  { file: 'packages/mail/src/send-door.ts', method: 'sendRaw' },
];

function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(ts|tsx|mts)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('every outbound adapter requires an approval grant', () => {
  for (const a of ADAPTERS) {
    it(`${a.file}: ${a.method}(grant, ...) calls requireGrant first`, () => {
      const text = read(a.file);
      const starts = [...text.matchAll(new RegExp(`async ${a.method}\\(`, 'g'))].map((m) => m.index!);
      expect(starts.length).toBeGreaterThan(0);
      for (const i of starts) {
        const body = text.slice(i, i + 700);
        expect(body).toMatch(new RegExp(`^async ${a.method}\\(grant: ApprovalGrant`));
        const guard = body.indexOf('requireGrant(grant');
        expect(guard).toBeGreaterThan(0);
        // nothing that does work (await / new / fetch) may come before the guard
        expect(body.slice(0, guard)).not.toMatch(/\bawait\b|\bfetch\(|\bnew [A-Z]/);
      }
    });
  }

  it('every call site passes a grant first', () => {
    const calls: string[] = [];
    for (const f of ['packages', 'apps', 'tools'].flatMap((d) => sources(path.join(root, d)))) {
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/\.sendRaw\(([^,)]*)/g)) {
        if (m[1]!.trim() !== 'grant') calls.push(`${path.relative(root, f)}: sendRaw(${m[1]})`);
      }
    }
    expect(calls).toEqual([]);
  });
});
