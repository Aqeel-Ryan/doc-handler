import { describe, expect, it } from 'vitest';
import { limitingWords } from '../src/compare/coverage-limits.ts';

describe('excl, excluding, exclusive of are limiting words', () => {
  it.each(['Rate excl. inland', 'Rate excl inland', 'EXCL delivery', 'excluding destination charges', 'exclusive of THC'])('"%s"', (t) => { expect(limitingWords(t).length).toBeGreaterThan(0); });
  it.each(['excellent service', 'an exclusive offer', 'we excel', 'exclusive agent'])('"%s" is not', (t) => { expect(limitingWords(t)).toEqual([]); });
});
