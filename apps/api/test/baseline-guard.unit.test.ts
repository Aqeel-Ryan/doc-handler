import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs tool without types
import { check, drops, scores } from '../../../tools/dev/baseline-guard.mjs';

const F = 'fixtures/golden/routing.baseline.json';
const base = { corpus: 'synthetic', hits: { routed: { 'supplier-invoice-scan': 146, 'structure-scan': 227 } } };
const lower = { corpus: 'synthetic', hits: { routed: { 'supplier-invoice-scan': 145, 'structure-scan': 227 } } };
const entry = (extra = '') => `- Baseline change 2026-11-22 \`${F}\` hits.routed.supplier-invoice-scan 146 -> 145. Why: the re-recorded scans read one value differently ${extra}`;

describe('the baseline guard', () => {
  it('sees scores, not totals or case counts', () => {
    expect(scores({ cases: 14, rules: { hit: 75, total: 75 }, model: { hit: 71, total: 75 } })).toEqual({ 'rules.hit': 75, 'model.hit': 71 });
    expect(scores({ overall: { hits: 5, total: 9 }, perType: { a: { hits: 2, total: 3 } } })).toEqual({ 'overall.hits': 5, 'perType.a.hits': 2 });
  });
  it('a drop is found; a rise or no change is not', () => {
    expect(drops(base, lower)).toEqual([{ path: 'hits.routed.supplier-invoice-scan', from: 146, to: 145 }]);
    expect(drops(lower, base)).toEqual([]);
    expect(drops(base, base)).toEqual([]);
    expect(drops(base, { hits: { routed: { 'structure-scan': 227 } } })).toHaveLength(1); // a score that vanished is a drop
  });
  it('a drop with no entry fails; with an entry naming the file and the score and a reason it passes', () => {
    expect(check({ [F]: { base, cur: lower } }, [])).toHaveLength(1);
    expect(check({ [F]: { base, cur: lower } }, [entry()])).toEqual([]);
  });
  it('an entry that does not name the dropped score, names another file, or gives no real reason does not count', () => {
    expect(check({ [F]: { base, cur: lower } }, [`- Baseline change 2026-11-22 \`${F}\` something else 1 -> 0. Why: a long enough reason for the guard`])).toHaveLength(1);
    expect(check({ [F]: { base, cur: lower } }, [entry().replace(F, 'fixtures/alex/baseline.json')])).toHaveLength(1);
    expect(check({ [F]: { base, cur: lower } }, [`- Baseline change \`${F}\` hits.routed.supplier-invoice-scan 146 -> 145. Why: noise`])).toHaveLength(1);
  });
  it('a new baseline file, or a rise, needs nothing', () => {
    expect(check({ [F]: { base: null, cur: lower } }, [])).toEqual([]);
    expect(check({ [F]: { base: lower, cur: base } }, [])).toEqual([]);
  });
});
