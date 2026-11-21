import { describe, expect, it } from 'vitest';
import { parsePieceLines } from '../lib/pieces';

describe('pieces typed on the job form', () => {
  it('reads one line per size, with and without a weight', () => {
    expect(parsePieceLines('3 x 120 x 80 x 100 cm, 150 kg each\n2 x 60.5 x 50 x 40')).toEqual([
      { qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }, { qty: 2, length_cm: 60.5, width_cm: 50, height_cm: 40, weight_kg: null }]);
  });
  it('empty text is no pieces; a line it cannot read refuses the whole list', () => {
    expect(parsePieceLines('  \n')).toEqual([]);
    expect(parsePieceLines('3 pallets big')).toBeNull();
  });
});
