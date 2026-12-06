import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARGO_LIMITS, cargoFactLines, cargoFlags, cleanCargoFacts, limitValue, referenceFor, toCelsius, toKg, toMetres, type CargoFacts } from '../src/cargo.ts';

const ev = 'The customer wrote this.';
const size = (l: number, w: number | null, h: number | null, unit: 'm' | 'cm' | 'mm' | 'in' | 'ft' = 'm'): CargoFacts => ({ piece_size: { value: { length: l, width: w, height: h }, unit, evidence: ev, how: 'read_by_rules' } });

describe('the table of limits (decision 49)', () => {
  it('every limit has a value, a unit and an honest source: a standard dimension or an assumption', () => {
    expect(CARGO_LIMITS.length).toBeGreaterThan(20);
    for (const l of CARGO_LIMITS) {
      expect(l.value, l.key).toBeGreaterThan(-100);
      expect(['m', 'kg', 'degC']).toContain(l.unit);
      expect(['standard dimension', 'assumption']).toContain(l.source);
      expect(l.note.length, l.key).toBeGreaterThan(10);
    }
    expect(new Set(CARGO_LIMITS.map((l) => l.key)).size).toBe(CARGO_LIMITS.length);
  });
  it('honest labels: the inside sizes of a box are typical carrier figures (an assumption, to be confirmed), only the EU 13.6 m trailer length is a standard dimension', () => {
    expect(limitValue('box.40HC.inside_length')).toBe(12.032);
    expect(limitValue('box.20GP.inside_length')).toBe(5.898);
    expect(limitValue('box.40HC.inside_height')).toBeGreaterThan(limitValue('box.40GP.inside_height'));
    for (const l of CARGO_LIMITS.filter((x) => x.key.startsWith('box.'))) { expect(l.source, l.key).toBe('assumption'); if (!l.key.endsWith('.payload')) expect(l.note, l.key).toMatch(/to be confirmed/); }
    expect(CARGO_LIMITS.filter((x) => x.source === 'standard dimension').map((x) => x.key)).toEqual(['trailer.inside_length']);
    expect(CARGO_LIMITS.find((x) => x.key === 'trailer.inside_length')!.note).toMatch(/96\/53\/EC/);
  });
  it('is the same table docs/records/REVIEW-LATER.md lists: every key with its value, unit and source', () => {
    const doc = fs.readFileSync(path.resolve(import.meta.dirname, '../../../docs/records/REVIEW-LATER.md'), 'utf8');
    for (const l of CARGO_LIMITS) {
      const row = doc.split('\n').find((x) => x.includes(`\`${l.key}\``));
      expect(row, `${l.key} is not listed in REVIEW-LATER.md`).toBeTruthy();
      expect(row, l.key).toContain(`${l.value} ${l.unit}`);
      expect(row, l.key).toContain(l.source);
    }
  });
});

describe('units', () => {
  it('converts the stated unit and nothing else', () => {
    expect(toMetres(1320, 'cm')).toBeCloseTo(13.2);
    expect(toMetres(13200, 'mm')).toBeCloseTo(13.2);
    expect(toMetres(43, 'ft')).toBeCloseTo(13.1064);
    expect(toKg(3.2, 't')).toBe(3200);
    expect(toKg(1000, 'lb')).toBeCloseTo(453.59, 1);
    expect(toCelsius(32, 'F')).toBe(0);
    expect(toCelsius(-18, 'C')).toBe(-18);
  });
});

describe('the flags are arithmetic: the figure and the limit it crosses', () => {
  it('"Longest piece 13.2 m; the inside length of a 40HC is 12.03 m": the figure, the limit, where it comes from', () => {
    const f = cargoFlags(size(13.2, null, null), { mode: 'FCL', containerType: '40HC' });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: 'long_piece', what: 'length', figure: { value: 13.2, unit: 'm' }, limit: { value: 12.032, unit: 'm' }, ref: { kind: 'box', box: '40HC' }, source: 'assumption', crosses: true, evidence: ev });
  });
  it('no flag when the figure is within the limit, or when the customer did not state it', () => {
    expect(cargoFlags(size(12, 2.3, 2.5), { mode: 'FCL', containerType: '40HC' })).toEqual([]);
    expect(cargoFlags({}, { mode: 'FCL', containerType: '40HC' })).toEqual([]);
    expect(cargoFlags(null, { mode: 'FCL', containerType: '40HC' })).toEqual([]);
    expect(cargoFlags(undefined, { mode: null, containerType: null })).toEqual([]);
  });
  it('compares with the box the RFQ asks for: the same 6 m piece crosses a 20GP and not a 40HC; centimetres are converted', () => {
    const f = size(600, null, null, 'cm');
    expect(cargoFlags(f, { mode: 'FCL', containerType: '20GP' }).map((x) => x.kind)).toEqual(['long_piece']);
    expect(cargoFlags(f, { mode: 'FCL', containerType: '40HC' })).toEqual([]);
    expect(referenceFor({ mode: 'LCL', containerType: null })).toMatchObject({ kind: 'box', box: '40HC' });   // no box named: the largest standard box
    expect(referenceFor({ mode: 'FCL', containerType: 'RF40' })).toMatchObject({ box: '40HC' });   // a type the table does not hold: compared with the largest standard box, never with a guess
  });
  it('width and height are compared with the door, not the inside; an air shipment has no box to compare with', () => {
    const f = cargoFlags(size(5, 2.4, 2.6), { mode: 'FCL', containerType: '40HC' });
    expect(f.map((x) => x.what)).toEqual(['width', 'height']);
    expect(f[0]!.limit!.value).toBe(2.34);
    expect(cargoFlags(size(20, 5, 5), { mode: 'AIR', containerType: null })).toEqual([]);
  });
  it('a road shipment is measured against a standard trailer', () => {
    const f = cargoFlags(size(14, null, null), { mode: 'FTL', containerType: null });
    expect(f[0]).toMatchObject({ what: 'length', limit: { value: 13.6 }, ref: { kind: 'trailer' } });
  });
  it('a heavy piece crosses the forklift and, when it is that heavy, the payload of the box', () => {
    const w = (v: number, unit: 'kg' | 't' | 'lb'): CargoFacts => ({ piece_weight: { value: v, unit, evidence: ev, how: 'read_by_rules' } });
    expect(cargoFlags(w(2000, 'kg'), { mode: 'FCL', containerType: '40HC' })).toEqual([]);
    const one = cargoFlags(w(3.2, 't'), { mode: 'FCL', containerType: '40HC' });
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ kind: 'heavy_piece', figure: { value: 3200, unit: 'kg' }, limit: { value: 2500, unit: 'kg' }, ref: { kind: 'forklift' }, source: 'assumption' });
    expect(cargoFlags(w(30, 't'), { mode: 'FCL', containerType: '40HC' }).map((x) => x.ref!.kind)).toEqual(['forklift', 'box']);
  });
  it('not stackable: a plain fact; with the size and the number of pieces, the floor in one layer against the floor of the box', () => {
    const ns = (value: boolean): CargoFacts => ({ ...size(2.4, 1.2, 1.5), stackable: { value, unit: null, evidence: ev, how: 'read_by_rules' } });
    expect(cargoFlags({ stackable: { value: true, unit: null, evidence: ev, how: 'read_by_rules' } }, { mode: 'FCL', containerType: '40HC' })).toEqual([]);   // stackable: nothing to flag
    const plain = cargoFlags({ stackable: { value: false, unit: null, evidence: ev, how: 'read_by_rules' } }, { mode: 'FCL', containerType: '40HC' });
    expect(plain[0]).toMatchObject({ kind: 'not_stackable', limit: null, crosses: false });
    const f = cargoFlags(ns(false), { mode: 'FCL', containerType: '40HC' }, { count: 12 }).find((x) => x.kind === 'not_stackable')!;
    expect(f.figure).toEqual({ value: 34.56, unit: 'm2' });   // 2.4 x 1.2 x 12
    expect(f.limit!.unit).toBe('m2');
    expect(f.limit!.value).toBeCloseTo(12.032 * 2.352, 1);
    expect(f.crosses).toBe(true);
    expect(cargoFlags(ns(false), { mode: 'FCL', containerType: '40HC' }, { count: 4 }).find((x) => x.kind === 'not_stackable')!.crosses).toBe(false);
  });
  it('dangerous goods: the UN numbers and classes as stated; no limit is invented', () => {
    const f = cargoFlags({ dangerous_goods: { value: { un: ['1950'], classes: ['2.1'] }, unit: null, evidence: ev, how: 'read_by_rules' } }, { mode: 'FCL', containerType: '40HC' });
    expect(f[0]).toMatchObject({ kind: 'dangerous_goods', figure: { value: 'UN 1950, class 2.1' }, limit: null, crosses: false });
    expect(cargoFlags({ dangerous_goods: { value: { un: [], classes: [] }, unit: null, evidence: ev, how: 'read_by_rules' } }, { mode: 'AIR', containerType: null })[0]!.figure.value).toBe('');
  });
  it('temperature: the stated range; it crosses the reefer range only when it lies outside it; Fahrenheit is converted', () => {
    const t = (min: number | null, max: number | null, unit: 'C' | 'F' | null = 'C', mode: 'range' | 'frozen' = 'range'): CargoFacts => ({ temperature: { value: { min, max, mode }, unit, evidence: ev, how: 'read_by_rules' } });
    expect(cargoFlags(t(2, 8), { mode: 'FCL', containerType: '40HC' })[0]).toMatchObject({ kind: 'temperature', figure: { value: '2 to 8', unit: 'degC' }, limit: null, crosses: false });
    expect(cargoFlags(t(-40, -35), { mode: 'FCL', containerType: '40HC' })[0]).toMatchObject({ limit: { value: -30, unit: 'degC' }, crosses: true, limitKey: 'reefer.set_min' });
    expect(cargoFlags(t(32, 32, 'F'), { mode: 'FCL', containerType: '40HC' })[0]!.figure.value).toBe('0');
    expect(cargoFlags(t(null, null, null, 'frozen'), { mode: 'FCL', containerType: '40HC' })[0]).toMatchObject({ figure: { value: 'frozen', unit: '' }, detail: { mode: 'frozen' } });
  });
  it('no flag says what to do: no advice words anywhere in a flag', () => {
    const facts: CargoFacts = { ...size(13.2, 2.5, 3), piece_weight: { value: 5, unit: 't', evidence: ev, how: 'read_by_rules' }, stackable: { value: false, unit: null, evidence: ev, how: 'read_by_rules' },
      dangerous_goods: { value: { un: ['1950'], classes: [] }, unit: null, evidence: ev, how: 'read_by_rules' }, temperature: { value: { min: -40, max: -40, mode: 'range' }, unit: 'C', evidence: ev, how: 'read_by_rules' } };
    const all = JSON.stringify(cargoFlags(facts, { mode: 'FCL', containerType: '40HC' }, { count: 3 }));
    expect(all).not.toMatch(/\b(should|must|consider|recommend|advise|ought|need to|please)\b/i);
  });
});

describe('the words that go in the partner request (templated, never the customer\'s sentence)', () => {
  it('the stated figures as lines, in English and Arabic; nothing when nothing was stated', () => {
    const facts: CargoFacts = { ...size(13.2, 2.4, 2.5), piece_weight: { value: 3.2, unit: 't', evidence: 'SECRET customer sentence', how: 'read_by_rules' }, stackable: { value: false, unit: null, evidence: ev, how: 'read_by_rules' },
      dangerous_goods: { value: { un: ['1950'], classes: ['2.1'] }, unit: null, evidence: ev, how: 'read_by_rules' }, temperature: { value: { min: 2, max: 8, mode: 'range' }, unit: 'C', evidence: ev, how: 'read_by_rules' } };
    const l = cargoFactLines(facts);
    expect(l.en).toEqual(['Piece size: 13.2 x 2.4 x 2.5 m', 'Piece weight: 3.2 t', 'Stackable: no', 'Dangerous goods: UN 1950, class 2.1', 'Temperature: 2 to 8°C']);
    expect(l.ar).toHaveLength(5);
    expect(JSON.stringify(l)).not.toContain('SECRET');
    expect(cargoFactLines({})).toEqual({ en: [], ar: [] });
    expect(cargoFactLines(null)).toEqual({ en: [], ar: [] });
  });
});

describe('what is stored is cleaned', () => {
  it('keeps the five facts in their shape, clips the sentence to 300 characters and drops anything else', () => {
    const c = cleanCargoFacts({ piece_size: { value: { length: 5 }, unit: 'm', evidence: 'x'.repeat(500) }, piece_weight: { value: -3, unit: 'kg' }, junk: 1, stackable: { value: 'no' }, dangerous_goods: { value: { un: ['1950', 'abc'], classes: ['9', 'x'] } } });
    expect(c.piece_size!.evidence).toHaveLength(300);
    expect(c.piece_weight).toBeUndefined();
    expect(c.stackable).toBeUndefined();
    expect(c.dangerous_goods!.value).toEqual({ un: ['1950'], classes: ['9'] });
    expect(Object.keys(c).sort()).toEqual(['dangerous_goods', 'piece_size']);
    expect(cleanCargoFacts('nonsense')).toEqual({});
  });
});

import { makeInsideCheck } from '../src/inside.ts';
describe('the inside test refuses the forms that hide a second address', () => {
  const inside = makeInsideCheck({ userEmails: ['sara@co.com'], companyDomains: ['co.com', 'gmail.com'] });
  it('a plain address on a company domain, or a registered user, is inside; a free-mail domain in the list is ignored', () => {
    expect(inside('ops@co.com')).toBe(true);
    expect(inside('SARA@co.com ')).toBe(true);
    expect(inside('someone@gmail.com')).toBe(false);
  });
  it('a display name, quotes, angle brackets, a second address or a quoted local part are never inside', () => {
    for (const a of ['a@co.com <evil@x.com>', '"a@b"@co.com', '<a@co.com>', 'a@co.com, b@x.com', 'evil@x.com <a@co.com>', "a@co.com'", null, undefined, '']) expect(inside(a as never), String(a)).toBe(false);
  });
});
