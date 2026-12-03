import { describe, expect, it } from 'vitest';
import { matchEntry, normalizeName, scoreNames, tokens } from '../src/match.ts';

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

describe('Arabic and Latin, the cases a company meets', () => {
  it('"Mohammed Al Rashid" and "محمد الراشد" are the same name', () => {
    expect(scoreNames('Mohammed Al Rashid', 'محمد الراشد')).toBeGreaterThanOrEqual(0.9);
    expect(scoreNames('محمد الراشد', 'Mohammed Al Rashid')).toBeGreaterThanOrEqual(0.9);
  });
  it('diacritics and tatweel do not change a name', () => {
    expect(scoreNames('مُحَمَّد الرَّاشِد', 'محمد الراشد')).toBe(1);
    expect(scoreNames('محـــمد الراشد', 'محمد الراشد')).toBe(1);
    expect(scoreNames('José Müller', 'Jose Muller')).toBe(1);
  });
  it('word order does not matter', () => {
    expect(scoreNames('Rashid Mohammed Al', 'Mohammed Al Rashid')).toBe(1);
    expect(scoreNames('الراشد محمد', 'محمد الراشد')).toBe(1);
    expect(scoreNames('Hassan Ahmed Omar', 'Omar Ahmed Hassan')).toBe(1);
  });
  it('a one-word name only matches a near-exact one-word name, never a longer name that contains it', () => {
    expect(scoreNames('Rashid', 'Rashid')).toBe(1);
    expect(scoreNames('Rashid', 'Mohammed Rashid Hassan')).toBeLessThan(0.88);
    expect(scoreNames('Rashid', 'Rasheed Trading')).toBeLessThan(0.88 + 0.12);
    expect(scoreNames('Hamed', 'Hamad')).toBeLessThan(1);
    expect(scoreNames('Zephyr', 'Mohammed Al Rashid')).toBeLessThan(0.6);
  });
});

describe('identifiers', () => {
  const entry = { id: 'e', ref: 'X', kind: 'person', name: 'Someone Else', aliases: [], idNumbers: ['AB-12345', 'IMO 9999990'], country: null };
  it('an identifier of five or more characters matches exactly, whatever the name, ignoring spaces, dashes and case', () => {
    expect(matchEntry({ role: 'customer', name: 'Totally Different', idNo: 'ab 12345' }, entry, 0.88)).toMatchObject({ matchedOn: 'id', score: 1 });
    expect(matchEntry({ role: 'customer', name: 'Totally Different', idNo: 'IMO9999990' }, entry, 0.88)).toMatchObject({ matchedOn: 'id' });
    expect(matchEntry({ role: 'customer', name: 'Totally Different', idNo: '9999990' }, entry, 0.88)).toMatchObject({ matchedOn: 'id' });
  });
  it('a shorter identifier, or one that differs by a character, is not a match', () => {
    expect(matchEntry({ role: 'customer', name: 'Totally Different', idNo: 'AB12' }, { ...entry, idNumbers: ['AB12'] }, 0.88)).toBeNull();
    expect(matchEntry({ role: 'customer', name: 'Totally Different', idNo: 'AB-12346' }, entry, 0.88)).toBeNull();
  });
});
