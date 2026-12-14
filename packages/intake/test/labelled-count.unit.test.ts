// Owner, 14 Dec 2026: "Pieces: 12" is a count; a labelled weight, volume or container figure is never one; "each load" is per truck.
import { describe, expect, it } from 'vitest';
import { PortResolver } from '@spot/kernel';
import { readFacts } from '../src/read/enquiry-rules.ts';

const read = (text: string) => readFacts(text, { resolver: new PortResolver([]), companyCountry: 'QA', today: new Date('2026-12-14T00:00:00Z') });

describe('a labelled count', () => {
  it('is read with a thousands separator and multiplies the one size given per box', () => {
    expect(read('Air freight.\nPieces: 12 insulated boxes\nDims per box: 60 x 40 x 40 cm').pieces?.[0]?.qty).toBe(12);
    expect(read('Qty: 1,200 cartons').pieceCount).toBe(1200);
  });
  it('is never a weight, a volume or containers', () => {
    for (const t of ['Quantity: 500 kg', 'Quantity: 3 cbm', 'Qty: 2 x 40HC', 'Quantity: 2 containers', 'Qty: 1.5 tons']) expect(read(t).pieceCount, t).toBeUndefined();
  });
  it('"each load is about 24 tons" with two trucks is 48 tonnes', () => {
    expect(read('Please quote two trucks Dammam to Doha. Each load is about 24 tons.').weightKg).toBe(48000);
  });
});
