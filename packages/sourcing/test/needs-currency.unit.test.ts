// Figures with no currency stated are offered with the currency blank, never with a guessed one and never as an empty list.
import { describe, expect, it } from 'vitest';
import { groundModelRead } from '../src/quote/index.ts';
import { modelAnswer } from './model-kit.ts';

const ctx = { reader: null, today: new Date('2026-12-01T00:00:00Z'), lane: { mode: 'FCL' as const, equipment: { container_type: '40HC', count: 1 } }, incoterm: 'FOB' };
const option = (unit_amount: number, evidence: string, currency = '') => ({ currency, unit_amount, unit: 'per_container' as const, unit_said: '', label: `${unit_amount}`, evidence });

describe('no currency stated', () => {
  it('a single price: one option, currency blank', () => {
    const text = 'Our rate 1,150 per container.';
    const { read } = groundModelRead(modelAnswer({ currency: '', unit: 'per_container', unit_amount: 1150, price_evidence: text }), text, ctx, null);
    expect(read).toMatchObject({ kind: 'options', reason: 'needs_currency', options: [{ currency: '', unit_amount: 1150 }] });
  });
  it('a currency the model invented is not taken', () => {
    const text = 'Our rate 1,150 per container.';
    const { read } = groundModelRead(modelAnswer({ currency: 'USD', unit: 'per_container', unit_amount: 1150, price_evidence: text }), text, ctx, null);
    expect(read).toMatchObject({ kind: 'options', reason: 'needs_currency', options: [{ currency: '' }] });
  });
  it('rows of a table: all offered blank', () => {
    const text = 'A per container 900\nB per container 940';
    const { read } = groundModelRead(modelAnswer({ outcome: 'options', options: [option(900, 'A per container 900'), option(940, 'B per container 940')] }), text, ctx, null);
    expect(read).toMatchObject({ kind: 'options', reason: 'needs_currency', options: [{ currency: '' }, { currency: '' }] });
  });
  it('a row whose sentence names another currency than the model said is still dropped', () => {
    const text = 'A per container EUR 900';
    const { read } = groundModelRead(modelAnswer({ outcome: 'options', options: [option(900, text, 'USD')] }), text, ctx, null);
    expect(read).toBeNull();
  });
});
