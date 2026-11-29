import { describe, expect, it } from 'vitest';
import { FIELD_CATALOGUE, GROUPS_V2, SCALARS_V2, labelOfPath } from '../src/index.ts';

/** docs/reference/WORDING.md, "Field labels": sentence case, spelled-out words, fixed abbreviations. */
const ABBREVIATIONS = new Set(['HS', 'IMO', 'ETD', 'ETA', 'SI', 'VGM', 'IBAN', 'VAT', 'SWIFT', 'QR', 'CR', 'SCAC', 'CFS', 'CY', 'QAR']);
const FORBIDDEN = [/B\/L/, /\bQty\b/i, /\bnumber\b/i, /\bNo\b(?!\.)/, /\bno\b(?!\.)/, /\//, /\bDoc\b/];

const all = (): Array<[string, string]> => [
  ...Object.entries(FIELD_CATALOGUE).flatMap(([p, d]) => [[p, d.label] as [string, string], ...(d.kind === 'list' && typeof d.item !== 'string' ? Object.entries(d.item).map(([k, v]) => [`${p}[].${k}`, v.label] as [string, string]) : [])]),
  ...Object.entries(GROUPS_V2).flatMap(([p, g]) => [[p, g.label] as [string, string], ...Object.entries(g.fields).map(([k, f]) => [`${p}[].${k}`, f.label] as [string, string])]),
  ...Object.entries(SCALARS_V2).map(([p, f]) => [p, f.label] as [string, string]),
];

describe('field labels are in one style', () => {
  it('sentence case: first word capitalised, the rest lower case unless a fixed abbreviation', () => {
    for (const [path, label] of all()) {
      const words = label.replace(/[()]/g, ' ').split(/\s+/).filter(Boolean);
      expect(/^[A-Z]/.test(words[0]!), `${path}: "${label}" starts with a capital`).toBe(true);
      for (const w of words.slice(1)) {
        const bare = w.replace(/[.,]$/, '');
        expect(bare === bare.toLowerCase() || ABBREVIATIONS.has(bare) || /^\(?[A-Z]+\)?$/.test(bare) && ABBREVIATIONS.has(bare.replace(/[()]/g, '')), `${path}: "${label}": "${w}"`).toBe(true);
      }
    }
  });
  it('no slashes, "B/L", "Qty", "number" or bare "No": the same word everywhere', () => {
    for (const [path, label] of all()) for (const re of FORBIDDEN) expect(re.test(label), `${path}: "${label}" matches ${re}`).toBe(false);
  });
  it('numbers are written "no." with the full stop, and the bill of lading is spelled out', () => {
    expect(labelOfPath('refs.bl_no')).toBe('Bill of lading no.');
    expect(labelOfPath('refs.booking_no')).toBe('Booking no.');
    expect(labelOfPath('refs.master_bl_no')).toBe('Master bill of lading no.');
    expect(labelOfPath('cargo.containers[0].number')).toBe('Container no.');
    expect(labelOfPath('routing.legs[1].imo')).toBe('IMO no.');
  });
  it('fixed wording for the common fields', () => {
    expect(labelOfPath('cargo.gross_weight_kg')).toBe('Gross weight');
    expect(labelOfPath('routing.pod')).toBe('Port of discharge');
    expect(labelOfPath('routing.eta_pod')).toBe('ETA at port of discharge');
    expect(labelOfPath('commercial.lines[0].quantity')).toBe('Quantity');
    expect(labelOfPath('cargo.containers[0].size_type')).toBe('Size and type');
  });
  it('a list is named in the plural, its items in the singular', () => {
    expect(labelOfPath('cargo.hs_codes')).toBe('HS codes');
    expect(labelOfPath('cargo.hs_codes[2]')).toBe('HS code');
    expect(labelOfPath('commercial.lines[0].hs_code')).toBe('HS code');
  });
});
