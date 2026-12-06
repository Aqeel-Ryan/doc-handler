import { describe, expect, it } from 'vitest';
import { readinessLine } from '../lib/readiness-text';
import { AR } from '../lib/ar-strings';

/** What the server says is missing reaches the Arabic page in Arabic: whole sentences by their entry, place names and lane numbers by their shape, everything else by its field. */
describe('readinessLine', () => {
  it('English keeps the API sentence', () => {
    expect(readinessLine({ field: 'origin', text: 'Missing: where it ships from.' }, 'en')).toBe('Missing: where it ships from.');
  });
  it('a whole sentence with its own entry', () => {
    expect(readinessLine({ field: 'customer_name', text: 'The customer name is not confirmed: confirm it or correct it.' }, 'ar')).toBe(AR['The customer name is not confirmed: confirm it or correct it.']);
    expect(readinessLine({ field: 'customer', text: 'Pick the customer.' }, 'ar')).toBe(AR['Pick the customer.']);
    expect(readinessLine({ field: 'customer', text: 'Pick the customer contact.' }, 'ar')).toBe(AR['Pick the customer contact.']);
    expect(readinessLine({ field: 'duplicate', text: 'This may be a duplicate of an earlier RFQ: decide, then release the hold.' }, 'ar')).toBe(AR['This may be a duplicate of an earlier RFQ: decide, then release the hold.']);
    expect(readinessLine({ field: 'image_unconfirmed', text: 'Fields were read from an image: confirm them before asking partners' }, 'ar')).toBe(AR['Fields were read from an image: confirm them before asking partners']);
  });
  it('a place name is carried into the Arabic sentence', () => {
    const a = readinessLine({ field: 'origin', text: 'The origin ("Shanghai") is not confirmed: pick the place.' }, 'ar');
    expect(a).toContain('Shanghai');
    expect(a).toMatch(/[؀-ۿ]/);
  });
  it('a lane number leads the line, and a field is put into words by its field', () => {
    const a = readinessLine({ field: 'lane2.origin', text: 'Lane 2: Missing: where it ships from.' }, 'ar');
    expect(a.startsWith('المسار 2')).toBe(true);
    expect(a).toContain(AR['Where it ships from']!);
  });
  it('two lanes that do not join', () => {
    const a = readinessLine({ field: 'lane2.join', text: 'Lane 1 ends at CNSHA but lane 2 starts at AEJEA: the lanes must join.' }, 'ar');
    expect(a).toContain('CNSHA');
    expect(a).toContain('AEJEA');
  });
});
