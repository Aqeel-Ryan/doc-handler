import { describe, expect, it } from 'vitest';
import { matchEntry, normalizeName, scoreNames, tokens } from '../src/sanctions/match.ts';

describe('normalising a name', () => {
  it('Arabic: diacritics, tatweel, alef and ya variants, digits', () => {
    expect(normalizeName('مُحَمَّد')).toBe('محمد');
    expect(normalizeName('أحمد')).toBe(normalizeName('احمد'));
    expect(normalizeName('عليّ ـــ')).toBe('علي');
    expect(normalizeName('فاطمة')).toBe(normalizeName('فاطمه'));
    expect(normalizeName('شركة ١٢٣')).toBe('شركه 123');
  });
  it('Latin: case, accents, punctuation', () => { expect(normalizeName('Müller-Al Rashid, W.L.L.')).toBe('muller al rashid w l l'); });
  it('drops company forms, the article and links, which carry no identity', () => {
    expect(tokens('Al Rashid Trading Co. LLC').map((t) => t.text)).toEqual(['rashid']);
    expect(tokens('محمد بن راشد').map((t) => t.text)).toEqual(['محمد', 'راشد']);
    expect(tokens('شركة الراشد للتجارة ذ.م.م').map((t) => t.text)).toEqual(['راشد']);
  });
});

describe('scoring names, Arabic and English', () => {
  const high = (a: string, b: string) => expect(scoreNames(a, b), `${a} / ${b}`).toBeGreaterThanOrEqual(0.9);
  const low = (a: string, b: string) => expect(scoreNames(a, b), `${a} / ${b}`).toBeLessThan(0.75);
  it('the same name in the other script', () => {
    high('Mohammed Al Rashid', 'محمد الراشد');
    high('Khalid Hussein', 'خالد حسين');
    high('Abdullah Al Mansoori', 'عبدالله المنصوري');
    high('Ahmed Hassan', 'أحمد حسن');
    high('Fatima Zahra', 'فاطمة الزهراء');
  });
  it('spelling variants and word order in one script', () => {
    high('Mohammed Al Rashid', 'Muhammad Alrashid');
    high('Mohammad Rashid', 'Rashid Muhammed');
    high('Hussein Khalil', 'Husain Khaleel');
    high('أحمد بن علي', 'احمد علي');
  });
  it('legal forms and articles do not matter', () => {
    high('Al Rashid Trading Co LLC', 'Rashid');
    high('شركة الراشد للتجارة ذ.م.م', 'Rashid Trading');
  });
  it('different people do not match', () => {
    low('Mohammed Al Rashid', 'Khalid Hussein');
    low('Mohammed Al Rashid', 'محمد المنصور');
    low('Ahmed Hassan', 'Omar Farouk');
    low('Qatar Shipping Co', 'Dubai Marine Services');
  });
  it('a one-word name must be nearly exact', () => {
    expect(scoreNames('Hamed', 'Hamad Al Thani')).toBeLessThan(0.88);
    expect(scoreNames('Rashid', 'Rashid')).toBe(1);
  });
});

describe('matching a subject to a listed entry', () => {
  const entry = { id: 'e1', ref: 'X-1', kind: 'individual', name: 'Mohammed Al Rashid', aliases: ['Abu Rashid', 'محمد الراشد'], idNumbers: ['P 1234567'], country: 'QA' };
  it('by name, by an Arabic alias, and by identifier alone (whatever the name)', () => {
    expect(matchEntry({ role: 'consignee', name: 'Muhammad Alrashid' }, entry, 0.88)).toMatchObject({ matchedOn: 'name' });
    expect(matchEntry({ role: 'consignee', name: 'محمد الراشد' }, entry, 0.88)).toMatchObject({ score: 1 });
    expect(matchEntry({ role: 'consignee', name: 'Totally Different Name', idNo: 'p-1234567' }, entry, 0.88)).toMatchObject({ matchedOn: 'id', score: 1 });
  });
  it('below the threshold nothing is returned; a short identifier is not trusted', () => {
    expect(matchEntry({ role: 'shipper', name: 'Khalid Hussein' }, entry, 0.88)).toBeNull();
    expect(matchEntry({ role: 'shipper', name: 'Khalid Hussein', idNo: '1234' }, { ...entry, idNumbers: ['1234'] }, 0.88)).toBeNull();
  });
});
