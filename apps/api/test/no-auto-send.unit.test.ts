import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * MARSA never sends a message by itself. Proven structurally:
 *   - Gmail's send is called in exactly one place, the "Send now" route (apps/api/src/modules/send/send.controller.ts);
 *   - nothing reachable from the worker (which runs every scheduled and background job) or from the
 *     draft generator can reach that route or call send;
 *   - only the Send route ever creates an outgoing message (through apps/api/src/modules/send/outbound.ts, which nothing else imports).
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rel = (f: string) => path.relative(root, f);

function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(ts|tsx|mts)$/.test(e.name)) out.push(p);
  }
  return out;
}
const all = ['packages', 'apps', 'tools'].flatMap((d) => sources(path.join(root, d)));
const text = new Map(all.map((f) => [f, fs.readFileSync(f, 'utf8')]));

const PKG: Record<string, string> = {
  '@marsa/mail': 'packages/mail/src/index.ts', '@marsa/access': 'packages/access/src/index.ts', '@marsa/db': 'packages/db/src/index.ts',
  '@marsa/kernel': 'packages/kernel/src/index.ts', '@marsa/module-consistency': 'packages/module-consistency/src/index.ts',
  '@marsa/module-requirements': 'packages/module-requirements/src/index.ts', '@marsa/module-tracking': 'packages/module-tracking/src/index.ts',
  '@marsa/platform': 'packages/platform/src/index.ts',
};

/** Every repo file reachable by imports from an entry point. */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [path.join(root, entry)];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f) || !text.has(f)) continue;
    seen.add(f);
    for (const m of text.get(f)!.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = (m[1] ?? m[2])!;
      if (PKG[spec]) stack.push(path.join(root, PKG[spec]!));
      else if (spec.startsWith('.')) stack.push(path.resolve(path.dirname(f), spec));
    }
  }
  return seen;
}

describe('no code path from the draft generator or any scheduler can send', () => {
  it('Gmail send is called only by the Send route', () => {
    const callers = all.filter((f) => /\.sendRaw\(/.test(text.get(f)!)).map(rel);
    expect(callers).toEqual(['apps/api/src/modules/send/send.controller.ts']);
  });

  it('the Send route is wired only into the API app, never imported elsewhere', () => {
    const importers = all.filter((f) => /from\s+['"][./]*(?:modules\/send\/)?send\.controller\.ts['"]/.test(text.get(f)!)).map(rel);
    expect(importers).toEqual(['apps/api/src/app.module.ts']);
    const outboundImporters = all.filter((f) => /from\s+['"][./]*(?:modules\/send\/)?outbound\.ts['"]/.test(text.get(f)!)).map(rel);
    expect(outboundImporters).toEqual(['apps/api/src/modules/send/send.controller.ts']);
  });

  it('the worker (background and scheduled jobs) cannot reach the Send route or call send', () => {
    const r = reachable('apps/worker/src/main.ts');
    expect(r.size).toBeGreaterThan(20);
    expect([...r].map(rel)).not.toContain('apps/api/src/modules/send/send.controller.ts');
    expect([...r].map(rel)).not.toContain('apps/api/src/modules/send/outbound.ts');
    expect([...r].filter((f) => /\.sendRaw\(/.test(text.get(f)!)).map(rel)).toEqual([]);
  });

  it('the draft generator and the finding code cannot reach send', () => {
    for (const entry of ['packages/module-consistency/src/findings/draft.ts', 'packages/module-consistency/src/findings/state.ts', 'packages/module-consistency/src/index.ts']) {
      const r = [...reachable(entry)].map(rel);
      expect(r.some((f) => f.startsWith('packages/mail/') || f.startsWith('apps/'))).toBe(false);
    }
  });

  it('only the Send route creates outgoing messages; nothing schedules one', () => {
    const inserts = all.filter((f) => /INSERT INTO outbound_message/i.test(text.get(f)!)).map(rel);
    expect(inserts).toEqual(['apps/api/src/modules/send/outbound.ts']);
    const schedulers = all.filter((f) => /INSERT INTO scheduled_action/i.test(text.get(f)!)).map(rel);
    expect(schedulers).toEqual([]);
  });
});
