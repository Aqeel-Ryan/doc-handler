import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { allRoutes, HAIKU, isTask, modelFor } from '../src/index.ts';

// A reader that names its task differently from the routing table silently gets the default model (this happened once: "enquiry-read" in the table, "enquiry" in the reader).
// Every task name a reader uses in source must be a row of the routing table.
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []));

describe('task names', () => {
  const files = ['packages/intake/src', 'packages/llm/src', 'packages/sourcing/src', 'packages/vision/src', 'packages/answers/src', 'packages/aqeel/src', 'apps/api/src', 'apps/worker/src'].flatMap((d) => walk(path.join(root, d)));
  const used = new Map<string, string>();
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/askModel(?:<[^>]*>)?\(\s*'([a-z][a-z-]*)'/g)) used.set(m[1]!, path.relative(root, f));
    for (const m of text.matchAll(/CUSTOMER_ANSWER_TASK\s*=\s*'([a-z][a-z-]*)'/g)) used.set(m[1]!, path.relative(root, f));
    for (const m of text.matchAll(/PARTNER_QUOTE_TASK\s*=\s*'([a-z][a-z-]*)'/g)) used.set(m[1]!, path.relative(root, f));
    for (const m of text.matchAll(/AQEEL_[A-Z]+_TASK\s*=\s*'([a-z][a-z-]*)'/g)) used.set(m[1]!, path.relative(root, f));
    for (const m of text.matchAll(/VISION_READ_TASK\s*=\s*'([a-z][a-z-]*)'/g)) used.set(m[1]!, path.relative(root, f));
    for (const m of text.matchAll(/readJson\(\{\s*name:\s*'([a-z][a-z-]*)'/g)) used.set(m[1]!, path.relative(root, f));
  }
  it('finds the readers', () => { expect([...used.keys()].sort()).toEqual(expect.arrayContaining(['enquiry', 'plain-request', 'mail-classify', 'partner-quote', 'customer-answer', 'vision-read', 'aqeel-plan', 'aqeel-answer', 'aqeel-polish'])); });
  it.each([...used.entries()])('%s (used in %s) is in the routing table', (name) => { expect(isTask(name), `${name} is not a task in packages/llm/src/routing.ts`).toBe(true); });
  it('every task in the table routes to a model, and the readers\' tasks to Haiku', () => {
    expect(allRoutes().length).toBeGreaterThanOrEqual(6);
    for (const t of ['enquiry', 'plain-request', 'mail-classify'] as const) expect(modelFor(t, {})).toBe(HAIKU);
  });
});
