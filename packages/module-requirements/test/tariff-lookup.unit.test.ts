import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { TariffLookup, TARIFF_NOT_FOUND_MESSAGE, normaliseTariffCode } from '../src/tariff-lookup.ts';

// The tariff sqlite is local data, kept out of git (CI has none): without it the lookup tests are skipped.
const DB = process.env.CUSTOMS_LOOKUP_DB ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/marsa_customs_lookup.sqlite');
const haveDb = fs.existsSync(DB);

describe('tariff code normalisation', () => {
  it('strips spaces and dots only', () => {
    expect(normaliseTariffCode(' 02 01 10 00 00 01 ')).toBe('020110000001');
    expect(normaliseTariffCode('0201.10.00.00.01')).toBe('020110000001');
    expect(normaliseTariffCode('0201-10-00-00-01')).toBe('0201-10-00-00-01');
  });
});

describe.skipIf(!haveDb)('tariff lookup', () => {
  const t = haveDb ? new TariffLookup(DB) : (null as unknown as TariffLookup);
  afterAll(() => t?.close());

  it('returns the printed line as stored', () => {
    expect(t.lookup('0201.10.00.00.01')).toEqual({
      status: 'found',
      code12: '020110000001',
      description_en: 'Fresh carcasses of bovine animals',
      description_ar: 'ذبائح أبقار كاملة طازجة',
      hierarchy_en: 'Meat of bovine animals, fresh or chilled. > Carcasses and half-carcasses : > Fresh carcasses of bovine animals',
      hierarchy_ar: 'لحوم فصيلة الأبقار، طازجة أو مبردة. > ذبائح كاملة وأنصاف ذبائح : > ذبائح أبقار كاملة طازجة',
      duty_printed: '0%',
      duty_percent: 0,
      is_prohibited: false,
      is_special_goods: false,
      unit_amount: null,
      page: 5,
    });
  });

  it('reports prohibited and special goods flags without interpreting them', () => {
    expect(t.lookup('010310000000')).toMatchObject({ status: 'found', duty_printed: 'PROHIBITED', duty_percent: null, is_prohibited: true, is_special_goods: false });
    expect(t.lookup('020311000000')).toMatchObject({ status: 'found', duty_printed: 'Special Goods', duty_percent: null, is_prohibited: false, is_special_goods: true });
  });

  it('returns the printed unit amount', () => {
    expect(t.lookup('240110100000')).toMatchObject({ status: 'found', unit_amount: 40 });
  });

  it('leaves a missing duty as null, not 0%', () => {
    expect(t.lookup('550111000000')).toMatchObject({ status: 'found', duty_printed: null, duty_percent: null });
  });

  it('returns empty printed text as null', () => {
    expect(t.lookup('850511100000')).toMatchObject({ status: 'found', description_en: null, duty_printed: '5%' });
  });

  it('says "not found in this edition, check" for any non-match, never invalid', () => {
    for (const input of ['999999999999', '0201100000', '0201-10-00-00-01', 'abc', '']) {
      const r = t.lookup(input);
      expect(r).toEqual({ status: 'not_found', code12: normaliseTariffCode(input), message: TARIFF_NOT_FOUND_MESSAGE });
      expect(JSON.stringify(r)).not.toMatch(/invalid/i);
    }
    expect(TARIFF_NOT_FOUND_MESSAGE).toBe('not found in this edition, check');
  });

  it('cannot write to the database', () => {
    const db = (t as unknown as { db: { exec(sql: string): void } }).db;
    expect(() => db.exec(`UPDATE tariff_lines SET duty_printed = 'x' WHERE code12 = '020110000001'`)).toThrow();
    expect(t.lookup('020110000001')).toMatchObject({ duty_printed: '0%' });
  });
});
