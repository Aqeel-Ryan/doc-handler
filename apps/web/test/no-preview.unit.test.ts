// Round 5.0 (fourth W3 review): what "Review the price" shows beside a No (lib/compare.ts noPreview) is the full set of lines the quotation will state after the No, and what our tariff adds: the SAME as
// the server's rebuilt option. Each case below is run on the server, with the same values, by packages/quoting/test/destination-rows.db.test.ts "the No preview: [no-preview:<id>]".
import { describe, expect, it } from 'vitest';
import { noPreview } from '../lib/compare';
import { translate } from '../lib/tr';

const P = { ours: true, place: 'Jebel Ali', dest: 'Hamad' } as const;
const words = (r: ReturnType<typeof noPreview>) => r.lines.map((l) => translate(l.text, 'en', l.vars));
const D = 'Delivery from Jebel Ali to Hamad not included', S = 'Destination charges at Jebel Ali not included', N = 'Destination charges not included';

const CASES: Array<[string, Parameters<typeof noPreview>[0], string[], number]> = [
  ['P1-P2', { ...P, from: 'quote', words: null, destTariff: 240, destAns: null }, [D], 240],
  ['P1-P2-no-tariff', { ...P, from: 'quote', words: null, destTariff: null, destAns: null }, [N, D], 0],
  ['I1-I2', { ...P, from: 'included', words: 'included', destTariff: 240, destAns: null }, [D], 240],
  ['C1-C2', { ...P, from: null, words: 'both', destTariff: 240, destAns: null }, [S, D], 240],
  ['C1-C2-no-tariff', { ...P, from: null, words: 'both', destTariff: null, destAns: null }, [N, S, D], 0],
  ['X1-S3', { ...P, from: 'tariff', words: 'not_included', destTariff: 240, destAns: null }, [S, D], 0],
  ['X2-S4', { ...P, from: null, words: 'not_included', destTariff: null, destAns: null }, [N, S, D], 0],
  ['Q1-included-I2', { ...P, from: null, words: null, destTariff: 240, destAns: 'included' }, [D], 240],
  ['Q1-not-included-S1', { ...P, from: null, words: null, destTariff: 240, destAns: 'not_included' }, [D], 0],
  ['Q2-not-included-S2', { ...P, from: null, words: null, destTariff: null, destAns: 'not_included' }, [N, D], 0],
];

describe('the lines beside a No equal what the quotation will state', () => {
  for (const [id, input, lines, add] of CASES) {
    it(`[no-preview:${id}]`, () => {
      const r = noPreview(input);
      expect(words(r)).toEqual(lines);
      expect(r.tariffAdd).toBe(add);
    });
  }
  it('not ours (row N): only the delivery; no place named: the delivery to the destination; no destination either: "Delivery to the destination not included"', () => {
    expect(words(noPreview({ ...P, ours: false, from: null, words: 'not_included', destTariff: 240, destAns: null }))).toEqual([D]);
    expect(words(noPreview({ ...P, place: '', from: 'tariff', words: 'not_included', destTariff: 240, destAns: null }))).toEqual(['Destination charges where the rate stops not included', 'Delivery to Hamad not included']);
    expect(words(noPreview({ ...P, place: '', dest: '', from: 'tariff', words: null, destTariff: 240, destAns: null }))).toEqual(['Delivery to the destination not included']);
  });
});
