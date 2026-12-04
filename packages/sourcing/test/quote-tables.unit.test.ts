import { describe, expect, it } from 'vitest';
import { BLANK_MODEL_QUOTE, containerKind, groundModelRead, headerAbove, placeMatches, type ModelQuote } from '../src/quote/index.ts';

const ctx = { reader: null, today: new Date('2026-11-12T00:00:00Z'), lane: { mode: 'FCL' as const, equipment: { container_type: '40HC', count: 1 } }, incoterm: null };
const TABLE = 'Local charges are payable in QAR\n\nOcean freight (USD per container)\nLane | 40HC\nShanghai - Hamad | 1,450';
const quote = (o: Partial<ModelQuote> = {}): ModelQuote => ({ ...BLANK_MODEL_QUOTE, outcome: 'quote', currency: 'USD', unit_amount: 1450, unit: 'per_container', price_evidence: 'Shanghai - Hamad | 1,450', ...o });

describe('a text table', () => {
  it('finds the header over a row, and none over prose', () => {
    expect(headerAbove(TABLE, 'Shanghai - Hamad | 1,450')).toBe('Ocean freight (USD per container) | Lane | 40HC');
    expect(headerAbove('Rates in USD\nWe can offer you a very good price of 1,450 for this one.', 'price of 1,450')).toBeNull();
  });
  it('a currency stated in the header counts for the cell, even when the mail names two', () => {
    expect(groundModelRead(quote(), TABLE, ctx, null).read).toMatchObject({ kind: 'quote', currency: 'USD', unit: 'per_container' });
  });
  it('not for another currency than the header states', () => {
    expect(groundModelRead(quote({ currency: 'QAR' }), TABLE, ctx, null).read).toMatchObject({ kind: 'options', reason: 'needs_person' });
  });
});

describe('matching a row to the lane', () => {
  it('compares places by code, else by name, and never guesses', () => {
    const hamad = { locode: 'QAHMD', names: ['Hamad Port'] };
    expect(placeMatches('ميناء حمد', hamad)).toBe(true);
    expect(placeMatches('Doha', hamad)).toBe(false);
    expect(placeMatches('Hamad', hamad, () => 'QADOH')).toBe(false);
    expect(placeMatches('', hamad)).toBe(false);
  });
  it('reads container size and kind', () => {
    expect([containerKind("40' HQ"), containerKind('20ft DC'), containerKind('40')]).toEqual(['40HC', '20GP', null]);
  });
});
