import { describe, expect, it } from 'vitest';
import { proveFigureByText, sentencesOf } from '../src/read/image-proof.ts';

// LEARNING.md section 8, test 9 (round 3.5): a figure matching the mail's text WITH its unit, in one sentence, is "confirmed by text"; the same digits elsewhere (a phone number, a date, a bare number,
// another sentence) are not. Rule 7 (a) is pure: no history, no entry, nothing learned.
describe('image rule 7 (a): a figure stands with its unit in one sentence of the mail', () => {
  it('the weight, the volume, the containers, the pallets and the trucks, with their units', () => {
    expect(proveFigureByText('weight_kg', 12000, 'Hello. The total weight is 12,000 kg for this lot. Thanks')).toEqual({ how: 'text', sentence: 'The total weight is 12,000 kg for this lot.' });
    expect(proveFigureByText('weight_kg', 850, 'gross 850kgs')).not.toBeNull();
    expect(proveFigureByText('volume_cbm', 1.5, 'Volume 1.5 cbm, stackable.')).not.toBeNull();
    expect(proveFigureByText('volume_cbm', 28, 'about 28 m3')).not.toBeNull();
    expect(proveFigureByText('container_count', 2, 'Please quote 2 x 40HC to Doha.')).not.toBeNull();
    expect(proveFigureByText('container_count', 3, 'We have 3 containers ready.')).not.toBeNull();
    expect(proveFigureByText('container_count', 1, "1 x 20' general")).not.toBeNull();
    expect(proveFigureByText('pallets', 14, '14 pallets of tiles')).not.toBeNull();
    expect(proveFigureByText('trucks', 2, 'two loads: 2 trucks')).not.toBeNull();
  });

  it('Arabic text and Arabic-Indic digits count the same way', () => {
    expect(proveFigureByText('weight_kg', 500, 'الوزن ٥٠٠ كغ تقريباً')).not.toBeNull();
    expect(proveFigureByText('pallets', 6, '6 منصات')).not.toBeNull();
  });

  it('the same digits as a phone number, a date, a time, a reference or a bare number do not count', () => {
    const text = 'Call me on +974 5512 000. Ready on 12/05/2026 at 10:00. Ref 12000. Total 12000.';
    expect(proveFigureByText('weight_kg', 12000, text)).toBeNull();
    expect(proveFigureByText('weight_kg', 2026, 'Ready on 12/05/2026 kg')).toBeNull();   // part of a date, even with a unit after it
    expect(proveFigureByText('pallets', 5, 'Ready 2026-12-05 pallets')).toBeNull();
    expect(proveFigureByText('weight_kg', 12000, 'PO12000 kg')).toBeNull();               // digits joined to letters are a reference
    expect(proveFigureByText('weight_kg', 12000, '12000')).toBeNull();                    // no unit
  });

  it('the figure and its unit must be in ONE sentence; another figure with the unit is no proof', () => {
    expect(proveFigureByText('weight_kg', 12000, 'The weight is 12000.\nkg as usual.')).toBeNull();
    expect(proveFigureByText('weight_kg', 12000, 'Weight 11,000 kg. Ref 12000.')).toBeNull();
  });

  it('a dotted figure (12.000 kg: 12 or 12,000?) never proves anything', () => {
    expect(proveFigureByText('weight_kg', 12, 'weight 12.000 kg')).toBeNull();
    expect(proveFigureByText('weight_kg', 12000, 'weight 12.000 kg')).toBeNull();
  });

  it('only counts, pallets, trucks, weight and volume: a date, a word or an empty text is never proved', () => {
    expect(proveFigureByText('ready_date', '2026-12-05', 'Ready 2026-12-05')).toBeNull();
    expect(proveFigureByText('goods', 'tiles', 'tiles')).toBeNull();
    expect(proveFigureByText('weight_kg', 12000, '')).toBeNull();
    expect(proveFigureByText('weight_kg', 12000, null)).toBeNull();
  });

  it('the stored sentence is 300 characters at most, and keeps the figure', () => {
    const long = `${'word '.repeat(100)}weight 4,500 kg ${'more '.repeat(100)}`;
    const p = proveFigureByText('weight_kg', 4500, long)!;
    expect(p.sentence.length).toBeLessThanOrEqual(300);
    expect(p.sentence).toContain('4,500 kg');
  });

  it('sentences split at line breaks and after a stop followed by a space, not inside "1.5"', () => {
    expect(sentencesOf('A 1.5 cbm. B\nC')).toEqual(['A 1.5 cbm.', 'B', 'C']);
  });
});
