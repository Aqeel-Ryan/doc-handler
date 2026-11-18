import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CATALOGUE, DOC_FIELDS, DOC_TYPES, FIELD_CATALOGUE, GROUPS_V2, SCALARS_V2, checkContainerNumber, documentFieldsMarkdown, iso6346CheckDigit, presenceOf, shownPaths, typeOfPath,
} from '../src/index.ts';

const known = (p: string) => p in FIELD_CATALOGUE || p in GROUPS_V2 || p in SCALARS_V2;

describe('field catalogue v2', () => {
  it('every listed field exists, and none is both expected and optional', () => {
    for (const [k, e] of Object.entries(CATALOGUE)) {
      for (const p of [...e.expected, ...e.optional]) expect(known(p), `${k}: ${p}`).toBe(true);
      expect(e.expected.filter((p) => e.optional.includes(p)), k).toEqual([]);
    }
  });
  it('every document type has an entry', () => {
    for (const t of DOC_TYPES) expect(CATALOGUE[t], t).toBeDefined();
  });
  it('a field that is not on this document type is "not_on_document" and is not shown', () => {
    expect(presenceOf('arrival_notice', 'refs.invoice_no')).toBe('not_on_document');
    expect(shownPaths('arrival_notice')).not.toContain('refs.invoice_no');
    expect(presenceOf('packing_list', 'commercial.total_amount')).toBe('not_on_document');
    expect(presenceOf('commercial_invoice', 'cutoffs.si')).toBe('not_on_document');
    expect(presenceOf('commercial_invoice', 'commercial.total_amount')).toBe('expected');
    expect(presenceOf('commercial_invoice', 'commercial.lines[2].amount')).toBe('expected');
    expect(presenceOf('packing_list', 'cargo.volume_cbm')).toBe('optional');
  });
  it('an unknown document type never claims a field is absent', () => {
    expect(presenceOf(null, 'refs.invoice_no')).toBe('optional');
  });
  it('types not yet reviewed have no expected fields (nothing is called missing)', () => {
    expect(CATALOGUE.customs_declaration.expected).toEqual([]);
    expect(CATALOGUE.customs_declaration.optional).toEqual(DOC_FIELDS.customs_declaration);
  });
  it('master and house B/L differ in which B/L number is named', () => {
    expect(CATALOGUE.bill_of_lading_house.optional).toContain('refs.master_bl_no');
    expect(CATALOGUE.bill_of_lading_master.optional).toContain('refs.house_bl_no');
    expect(presenceOf('final_bill_of_lading', 'refs.house_bl_no', 'master')).toBe('optional');
    expect(presenceOf('final_bill_of_lading', 'refs.house_bl_no', 'house')).toBe('not_on_document');
  });
  it('group sub-fields have types (so values are normalised)', () => {
    expect(typeOfPath('routing.legs[1].departure')).toBe('date');
    expect(typeOfPath('commercial.lines[0].hs_code')).toBe('hs_code');
    expect(typeOfPath('cargo.containers[0].weight_kg')).toBe('weight_kg');
    expect(typeOfPath('cargo.gross_weight_kg')).toBe('weight_kg');
  });
  it('docs/reference/DOCUMENT-FIELDS.md is up to date (run pnpm docs:fields)', () => {
    expect(fs.readFileSync('docs/reference/DOCUMENT-FIELDS.md', 'utf8').trim()).toBe(documentFieldsMarkdown().trim());
  });
});

describe('ISO 6346 container check digit', () => {
  it('known examples', () => {
    expect(iso6346CheckDigit('CSQU305438')).toBe(3);
    expect(iso6346CheckDigit('KOCU490569')).toBe(4);
    expect(iso6346CheckDigit('abc')).toBeNull();
  });
  it('accepts a valid number with separators', () => {
    expect(checkContainerNumber('CSQU 305438-3')).toEqual({ ok: true, number: 'CSQU3054383' });
  });
  it('flags a wrong check digit and says what it should be', () => {
    expect(checkContainerNumber('CSQU3054384')).toEqual({ ok: false, number: 'CSQU3054384', reason: 'check_digit', expected: 3 });
  });
  it('flags a bad shape and a bad category letter', () => {
    expect(checkContainerNumber('CSQU30543')).toMatchObject({ ok: false, reason: 'shape' });
    expect(checkContainerNumber('CSQX3054383')).toMatchObject({ ok: false, reason: 'category' });
  });
});

import { reviewOrder, wasAsked } from '../src/index.ts';
describe('what was asked of the model', () => {
  it('v2 asked every catalogue field of the type; v1 only its own list', () => {
    expect(wasAsked('packing_list', 'packing.lines', 'v2')).toBe(true);
    expect(wasAsked('packing_list', 'packing.lines', 'v1')).toBe(false);
    expect(wasAsked('packing_list', 'refs.invoice_no', 'v1')).toBe(true);
    expect(wasAsked('arrival_notice', 'refs.invoice_no', 'v2')).toBe(false);
  });
  it('review order: expected first for reviewed types, the v1 list otherwise', () => {
    expect(reviewOrder('packing_list').slice(0, 2)).toEqual(['refs.invoice_no', 'parties.consignee_name']);
    expect(reviewOrder('customs_declaration')).toEqual(DOC_FIELDS.customs_declaration);
    expect(reviewOrder(null)).toEqual([]);
  });
});
