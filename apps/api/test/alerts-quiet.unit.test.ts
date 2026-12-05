import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * QUIET BY DEFAULT (decision 37 item 7): an alert is raised only when someone is waiting on that person. docs/records/ALERTS-QUIET.md lists every kind with who receives it and why; this test
 * reads the source and fails when a kind is raised that the record does not list (so a new kind cannot slip in without its reason), or the record lists one the code no longer raises.
 */
const root = resolve(import.meta.dirname, '../../..');
const files = (p: string): string[] => (statSync(p).isDirectory() ? readdirSync(p).flatMap((f) => (f === 'node_modules' || f === 'test' ? [] : files(join(p, f)))) : /\.ts$/.test(p) ? [p] : []);
const sources = ['packages', 'apps/api/src', 'apps/worker/src'].flatMap((d) => files(join(root, d)));

/** Every kind a line of code writes into the alert table. */
function raised(): Set<string> {
  const out = new Set<string>();
  for (const f of sources) {
    const t = readFileSync(f, 'utf8');
    for (const m of t.matchAll(/INTO alert \([^)]*\) VALUES \(app_current_tenant\(\), \$1, '([a-z_]+)'/g)) out.add(m[1]!);
    for (const m of t.matchAll(/alertAssignee\([^,]+,[^,]+,[^,]+, '([a-z_]+)'/g)) out.add(m[1]!);
    for (const m of t.matchAll(/noteAlert\(tx, \{[\s\S]{0,200}?kind: '([a-z_]+)'/g)) out.add(m[1]!);
    for (const m of t.matchAll(/needsPerson \? '([a-z_]+)' : '([a-z_]+)'/g)) { out.add(m[1]!); out.add(m[2]!); }
    if (/'customer_answered', \$2/.test(t)) out.add('customer_answered');
  }
  return out;
}
const record = readFileSync(join(root, 'docs/records/ALERTS-QUIET.md'), 'utf8');
const listed = new Set([...record.matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]!));

describe('every alert kind is listed, with who gets it and who is waiting', () => {
  it('the kinds the code raises are exactly the kinds docs/records/ALERTS-QUIET.md lists as raised', () => {
    const rows = [...record.matchAll(/^\| `([a-z_]+)` \| ([^|]*)\|/gm)].map((m) => ({ kind: m[1]!, status: m[2]!.trim() }));
    const stillRaised = new Set(rows.filter((r) => !/^removed/i.test(r.status)).map((r) => r.kind));
    expect([...raised()].filter((k) => !stillRaised.has(k)).sort(), 'raised in code but not listed as raised').toEqual([]);
    expect([...stillRaised].filter((k) => !raised().has(k)).sort(), 'listed as raised but no longer in code').toEqual([]);
    expect(listed.size).toBeGreaterThan(10);
  });
});
