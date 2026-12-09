// Round 5.1: a row of figures is not a phone number. A decimal figure among spaced digit groups ("00 4.45 3.95 3.65 3.30 3", a rate table's row read by the local OCR) is left alone; a number
// written only with dots (+44.20.7946.0958) and the ordinary forms are still hidden.
import { describe, expect, it } from 'vitest';
import { ALL_RULES, EMPTY_DICTIONARY, shieldText } from '../src/index.ts';

const shield = (t: string) => shieldText(t, EMPTY_DICTIONARY, ALL_RULES).text;

describe('phones and rows of figures', () => {
  it('a row of figures with decimals is not a phone: the text is unchanged', () => {
    for (const t of ['Doha 85 5.20 4.60 4.10 3.85 3.50 2', '00 4.45 3.95 3.65 3.30 3', 'Tel: 1.38 2.18 2.24 22']) expect(shield(t), t).toBe(t);
  });
  it('real numbers are still hidden: international, after a phone word, dots only', () => {
    expect(shield('Call +974 4412 3456 today')).toMatch(/OUTSIDE_PHONE_1/);
    expect(shield('Tel: 4412 3456')).toMatch(/OUTSIDE_PHONE_1/);
    expect(shield('Mobile +44.20.7946.0958 ok')).toMatch(/OUTSIDE_PHONE_1/);
    expect(shield('WhatsApp 00971 50 000 1234')).toMatch(/OUTSIDE_PHONE_1/);
    // a real number with a dot beside spaces is not a row of decimals
    for (const t of ['Call +1 212.555.0100 now', 'Call +44 20 7946.0958 now', 'Tel: 212 555.0100', 'Call +974 4412 3456 now', 'Call +44.20.7946.0958 now']) { const r = shield(t); expect(r, t).toMatch(/OUTSIDE_PHONE_1/); expect(r, t).not.toMatch(/\d{3}[. ]\d{4}/); }
    // a number with a single decimal-shaped group (one dotted group of 1 or 2 digits) is still a phone: the rule needs a row
    // and the decimal figure that follows a number stays visible: the number ends before it
    const tail = shield('Call +86 532 00009 2 2.1 1 now');
    expect(tail).toMatch(/OUTSIDE_PHONE_1/);
    expect(tail).toContain('2.1 1');
    expect(tail).not.toContain('00009');
  });
  it('a number followed by a decimal figure: the number is hidden, the figure stays visible (the tail trim)', () => {
    for (const [t, figure, digits] of [['+974 4412 3456 1.5', '1.5', '4412'], ['Tel 4412 3456 2.5', '2.5', '4412'], ['+1 212 555 0100 5.00', '5.00', '0100']] as const) {
      const r = shield(t);
      expect(r, t).toMatch(/OUTSIDE_PHONE_1/);
      expect(r, t).toContain(figure);
      expect(r, t).not.toContain(digits);
    }
  });
  it('an Arabic-Indic number and a 00 number are still hidden', () => {
    expect(shield('هاتف: ٠٥٠ ١٢٣ ٤٥٦٧')).toMatch(/OUTSIDE_PHONE_1/);
    expect(shield('اتصل +٩٧٤ ٤٤١٢ ٣٤٥٦')).toMatch(/OUTSIDE_PHONE_1/);
    expect(shield('00971 50 000 1234')).toMatch(/OUTSIDE_PHONE_1/);
    expect(shield('00971 50 000 1234')).not.toContain('1234');
  });
});
