// The rules sorter (no model) on the four pinned BLIND sets A to D, English and Arabic mails (decision 52 keeps blind sets English-only for NEW sets; these four are the pinned ones).
// Limits are the pins of packages/intake/test/sort-heldout.unit.test.ts: A 40/40, B 40/40, C 39/40, D 38/40. Under its limit an eval fails whatever the baseline says.
import { accuracy, runSet } from '../packages/intake/test/fixtures/sort-heldout-run.ts';
import type { Eval } from './lib.ts';

const LIMITS = { a: 40, b: 40, c: 39, d: 38 } as const;
export const evals: Eval[] = (['a', 'b', 'c', 'd'] as const).map((s) => ({
  name: `sorter-set-${s}`, task: 'sorter (rules, no model)', what: `rules sorter on blind set ${s.toUpperCase()}`,
  async run() { const a = accuracy(await runSet(s)); return { passed: a.right, total: a.of, limit: LIMITS[s] }; },
}));
