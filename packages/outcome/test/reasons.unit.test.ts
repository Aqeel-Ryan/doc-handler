import { describe, expect, it } from 'vitest';
import { OUTCOME_REASONS } from '@spot/db';
import { LOST_REASON_CODES, LOST_REASONS } from '../src/reasons.ts';

describe('the reasons the screen shows are the reasons the data keeps', () => {
  it('the screen list and the code list in @spot/db hold the same codes in the same order, and the words are the same', () => {
    expect([...LOST_REASON_CODES]).toEqual(OUTCOME_REASONS.map((r) => r.code));
    expect(LOST_REASONS.map((r) => r.en)).toEqual(OUTCOME_REASONS.map((r) => r.label));
  });
});
