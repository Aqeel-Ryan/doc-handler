// The name shield's matching, placeholders and restore (decision 28; docs/plans/NAME-SHIELD.md sections 3 to 5). Pure: no model, no network, no database.
import { describe, expect, it } from 'vitest';
import { hasPlaceholderShape, PLACEHOLDER_CLASSES, placeholderExact } from '@spot/kernel';
import { foldArabic } from '../../intake/src/read/arabic.ts';
import { squash } from '../../intake/src/read/ground.ts';
import { buildDictionary, EMPTY_DICTIONARY, foldToken, MAX_DICTIONARY_KEYS, restoreDeep, restoreString, shieldText, type DictionaryRecords } from '../src/index.ts';

const RECORDS: DictionaryRecords = {
  customers: [{ id: 'c1', name: 'ABC Trading LLC' }, { id: 'c2', name: 'Al Noor Trading' }, { id: 'c3', name: 'Al Noor Logistics' }, { id: 'c4', name: 'Hamad Steel Ltd' }, { id: 'c5', name: 'Café Délice' }, { id: 'c6', name: 'الفجر للتجارة' }, { id: 'c7', name: 'Gulf Star' }],
  partners: [{ id: 'p1', name: 'Seaway Lines' }, { id: 'p2', name: 'Gulf Star' }],
  persons: [{ id: 'u1', name: 'Ahmed Saleh', kind: 'CUSTOMER' }, { id: 'u2', name: 'Mona Farid', kind: 'PARTNER' }, { id: 'u3', name: 'Sara Haddad', handle: 'sara', kind: 'COLLEAGUE' }],
  parties: [{ id: 'y1', name: 'Zamil Ceramics' }],
  ownCompany: [{ id: 'o1', name: 'Marsa Logistics W.L.L.' }],
  emails: [{ address: 'ahmed@abc-trading.test', kind: 'CUSTOMER' }, { address: 'rates@seaway.test', kind: 'PARTNER' }, { address: 'abc.buyer@gmail.com', kind: 'CUSTOMER' }],
  ownDomains: ['marsa.example'],
  phones: [{ phone: '+974 5555 1234', kind: 'CUSTOMER' }],
  protectedNames: ['Hamad', 'Hamad Port', 'Jebel Ali', 'Shanghai', 'Doha'],
};
const DICT = buildDictionary(RECORDS);
const sh = (t: string) => shieldText(t, DICT);

describe('matching', () => {
  it('replaces a known customer, keeps the places, cargo words, Incoterms, currencies, units, references, dates and figures', () => {
    const t = 'Please quote ABC Trading LLC: 2 x 40HC FOB Shanghai to Jebel Ali, USD, 18,000 kg, ready 12 Jan 2027, our ref RFQ-2026-0042. MARSA Spot';
    const s = sh(t);
    expect(s.text).toBe('Please quote CUSTOMER_1: 2 x 40HC FOB Shanghai to Jebel Ali, USD, 18,000 kg, ready 12 Jan 2027, our ref RFQ-2026-0042. MARSA Spot');
  });
  it('never takes digits inside a record id for a phone (round 3.3 finish: a UUID in the planner\'s known-id list was mangled)', () => {
    const t = 'Known: partner Seaway Lines id 0a000000-0000-4000-8000-0000000000a1; rfq id 0a000000-0000-4000-8000-000000000042; hex 00a1b2c3d4e5f6; call +974 5555 1234';
    const s = sh(t);
    expect(s.text).toContain('0a000000-0000-4000-8000-0000000000a1');
    expect(s.text).toContain('0a000000-0000-4000-8000-000000000042');
    expect(s.text).toContain('00a1b2c3d4e5f6');
    expect(s.text).toContain('CUSTOMER_PHONE_1');
    expect(s.text).not.toMatch(/PHONE_\d+[0-9a-f]/);
  });
  it('folds Latin accents and case like the readers (squash)', () => {
    expect(sh('order for CAFE DELICE and cafe delice').text).toBe('order for CUSTOMER_1 and CUSTOMER_1');
    expect(foldToken('Délice')).toBe(squash('Délice'));
  });
  it('folds Arabic like the readers (foldArabic): alef forms, ta marbuta, tatweel, marks; with or without the article; a clitic stays outside', () => {
    for (const w of ['الفجر للتجارة', 'الفجـــر للتجاره', 'الفَجْر للتِّجارة', 'فجر للتجارة']) expect(sh(`طلب من ${w} اليوم`).text, w).toBe('طلب من CUSTOMER_1 اليوم');
    expect(sh('والفجر للتجارة').text).toBe('وCUSTOMER_1');
    expect(foldToken('أإآ')).toBe(foldArabic('أإآ'));
  });
  it('longest first: the full name wins over a shorter record', () => {
    const s = sh('Al Noor Trading and Al Noor Logistics');
    expect(s.text).toBe('CUSTOMER_1 and CUSTOMER_2');
    expect(s.mapping.get('CUSTOMER_1')).toBe('Al Noor Trading');
  });
  it('class priority: a customer and a partner with the same name are a customer', () => {
    expect(sh('Gulf Star sent it').text).toBe('CUSTOMER_1 sent it');
  });
  it('variants of one company share one placeholder; two companies never do', () => {
    const s = sh('ABC Trading LLC wrote. ABC Trading confirms. Al Noor Trading too.');
    expect(s.text).toBe('CUSTOMER_1 wrote. CUSTOMER_1 confirms. CUSTOMER_2 too.');
    expect(s.mapping.get('CUSTOMER_1')).toBe('ABC Trading LLC');   // the first written form
  });
  it('a name that is a port, or a short or common form, needs a cue: "Hamad" the port stays', () => {
    const d = buildDictionary({ customers: [{ id: 'h', name: 'Hamad Trading' }], protectedNames: ['Hamad'] });
    expect(shieldText('2x40HC to Hamad. Port of Hamad please.', d).text).toBe('2x40HC to Hamad. Port of Hamad please.');
    expect(shieldText('Hamad Trading needs 2x40HC to Hamad', d).text).toBe('CUSTOMER_1 needs 2x40HC to Hamad');
    expect(shieldText('Customer: Hamad\nto Hamad', d).text).toBe('Customer: CUSTOMER_1\nto Hamad');
    expect(sh('Hamad Steel Ltd ships to Hamad Port').text).toBe('CUSTOMER_1 ships to Hamad Port');
  });
  it('a first name alone needs a cue, or the full name in the same text', () => {
    expect(sh('Ahmed will ship').text).toBe('Ahmed will ship');
    expect(sh('Dear Ahmed, please quote').text).toBe('Dear CUSTOMER_PERSON_1, please quote');
    expect(sh('Ahmed Saleh wrote. Ahmed will ship.').text).toBe('CUSTOMER_PERSON_1 wrote. CUSTOMER_PERSON_1 will ship.');
  });
  it('the sender display name, a labelled party and a signature name are hidden even when not in the records', () => {
    const t = 'From: Rashid Kareem <rashid@zamzam.test>\nSubject: rate\n\nConsignee: Zamzam Foods, Doha\nKindly quote.\n\nRegards,\nLayla Nour';
    const s = shieldText(t, EMPTY_DICTIONARY);
    expect(s.text).toBe('From: OUTSIDE_PERSON_1 <OUTSIDE_EMAIL_1>\nSubject: rate\n\nConsignee: OUTSIDE_1, Doha\nKindly quote.\n\nRegards,\nOUTSIDE_PERSON_2');
    expect(shieldText('Rashid called about it', buildDictionary({})).text).toBe('Rashid called about it');
    expect(shieldText('From: Rashid Kareem <r@z.test>\nRashid called', EMPTY_DICTIONARY).text).toBe('From: OUTSIDE_PERSON_1 <OUTSIDE_EMAIL_1>\nOUTSIDE_PERSON_1 called');
  });
  it('every address goes whole, with its kind; a known bare domain goes, a free-mail one stays', () => {
    const s = sh('Write to ahmed@abc-trading.test or ops@marsa.example; see www.abc-trading.test. My gmail.com box: x.y@gmail.com');
    expect(s.text).toBe('Write to CUSTOMER_EMAIL_1 or COLLEAGUE_EMAIL_1; see CUSTOMER_DOMAIN_1. My gmail.com box: OUTSIDE_EMAIL_1');
  });
  it('phones: international form, after a phone word (also Arabic-Indic digits), or a known number; never a figure with a unit, a date, a container or a reference', () => {
    const s = sh('Call +974 4412 3456, mob: 5512 3456, جوال: ٥٥١٢٣٤٥٧ or 5555 1234. 18000 kg, 12/01/2027, MSCU1234567, RFQ-2026-0042, 2 x 40HC');
    expect(s.text).toBe('Call OUTSIDE_PHONE_1, mob: OUTSIDE_PHONE_2, جوال: OUTSIDE_PHONE_3 or CUSTOMER_PHONE_1. 18000 kg, 12/01/2027, MSCU1234567, RFQ-2026-0042, 2 x 40HC');
  });
  it('a carrier or company that is not in the records is not hidden (no list, no name finder: the stated gap)', () => {
    expect(sh('Carrier Maersk via Salalah, airline Qatar Airways').text).toBe('Carrier Maersk via Salalah, airline Qatar Airways');
  });
  it('placeholders are per class, in order of first appearance, and the same input gives the same output', () => {
    const t = 'Mona Farid at Al Noor Trading, cc Ahmed Saleh of ABC Trading LLC (ahmed@abc-trading.test).';
    const a = sh(t), b = sh(t);
    expect(a.text).toBe('PARTNER_PERSON_1 at CUSTOMER_1, cc CUSTOMER_PERSON_1 of CUSTOMER_2 (CUSTOMER_EMAIL_1).');
    expect(b).toEqual(a);
    expect(a.counts).toEqual({ PARTNER_PERSON: 1, CUSTOMER: 2, CUSTOMER_PERSON: 1, CUSTOMER_EMAIL: 1 });
  });
  it('the own company is hidden; the product name never', () => {
    expect(sh('Marsa Logistics W.L.L. uses MARSA Spot').text).toBe('OWN_COMPANY_1 uses MARSA Spot');
  });
  it('a dictionary over the key limit is refused (fail closed)', () => {
    expect(MAX_DICTIONARY_KEYS).toBe(500_000);
    expect(() => buildDictionary({ customers: Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, name: `Company Number${i}` })) }, { maxKeys: 10 })).toThrow(/too_many_keys/);
  });
});

describe('the kind each placeholder carries is decided by code from the records (NAME-SHIELD.md 16)', () => {
  const K: DictionaryRecords = {
    customers: [{ id: 'c1', name: 'Argus Trading LLC' }], partners: [{ id: 'p1', name: 'Seaway Lines' }], parties: [{ id: 'y1', name: 'Zamil Ceramics' }],
    ownCompany: [{ id: 'o1', name: 'Marsa Logistics W.L.L.' }],
    persons: [{ id: 'k1', name: 'Ahmed Saleh', kind: 'CUSTOMER' }, { id: 'k2', name: 'Wei Lin Chen', kind: 'PARTNER' }, { id: 'k3', name: 'Sara Haddad', handle: 'sara', kind: 'COLLEAGUE' }],
    emails: [{ address: 'buyer@argus.test', kind: 'CUSTOMER' }, { address: 'rates@seaway.test', kind: 'PARTNER' }, { address: 'sara@marsa.example', kind: 'COLLEAGUE' }, { address: 'argus.boss@gmail.com', kind: 'CUSTOMER' }],
    ownDomains: ['marsa.example'],
    phones: [{ phone: '+974 5555 1234', kind: 'CUSTOMER' }],
  };
  const d = buildDictionary(K);
  it('companies and people: customer, partner, our own (OWN_COMPANY, COLLEAGUE), a party is OUTSIDE', () => {
    expect(shieldText('Argus Trading LLC, Seaway Lines, Marsa Logistics W.L.L. and consignee Zamil Ceramics', d).text).toBe('CUSTOMER_1, PARTNER_1, OWN_COMPANY_1 and consignee OUTSIDE_1');
    expect(shieldText('Ahmed Saleh, Wei Lin Chen and Sara Haddad met.', d).text).toBe('CUSTOMER_PERSON_1, PARTNER_PERSON_1 and COLLEAGUE_1 met.');
  });
  it('addresses: a known one has its record\'s kind, else its domain\'s; an unknown domain, an unknown free-mail address, is OUTSIDE', () => {
    const s = shieldText('a buyer@argus.test b ops@argus.test c x@mail.argus.test d bookings@seaway.test e it@marsa.example f argus.boss@gmail.com g stranger@gmail.com h info@unknown.test', d);
    expect(s.text).toBe('a CUSTOMER_EMAIL_1 b CUSTOMER_EMAIL_2 c CUSTOMER_EMAIL_3 d PARTNER_EMAIL_1 e COLLEAGUE_EMAIL_1 f CUSTOMER_EMAIL_4 g OUTSIDE_EMAIL_1 h OUTSIDE_EMAIL_2');
  });
  it('bare domains and phones carry the kind too', () => {
    expect(shieldText('see www.argus.test, seaway.test, marsa.example and unknown.test; mail info@unknown.test', d).text)
      .toBe('see CUSTOMER_DOMAIN_1, PARTNER_DOMAIN_1, COLLEAGUE_DOMAIN_1 and OUTSIDE_DOMAIN_1; mail OUTSIDE_EMAIL_1');
    expect(shieldText('call 5555 1234 or +44 20 7946 0000', d).text).toBe('call CUSTOMER_PHONE_1 or OUTSIDE_PHONE_1');
  });
  it('a sender display name not in the records takes the kind of the sender\'s address; a name found only by a cue is OUTSIDE', () => {
    expect(shieldText('From: Nadia Rahman <nadia@argus.test>\nNadia asks.', d).text).toBe('From: CUSTOMER_PERSON_1 <CUSTOMER_EMAIL_1>\nCUSTOMER_PERSON_1 asks.');
    expect(shieldText('From: Jun Park <jun@seaway.test>\nDear Layla,', d).text).toBe('From: PARTNER_PERSON_1 <PARTNER_EMAIL_1>\nDear OUTSIDE_PERSON_1,');
    expect(shieldText('From: Omar Zaid <omar@nowhere.test>', d).text).toBe('From: OUTSIDE_PERSON_1 <OUTSIDE_EMAIL_1>');
  });
  it('the same kind of record in another company gives the same placeholder: the token says nothing of who it is', () => {
    const other = buildDictionary({ customers: [{ id: 'z', name: 'Zebrafinch Foods' }], emails: [{ address: 'q@zebrafinch.test', kind: 'CUSTOMER' }] });
    expect(shieldText('Zebrafinch Foods (q@zebrafinch.test)', other).text).toBe(shieldText('Argus Trading LLC (buyer@argus.test)', d).text);
  });
  it('identity leak: no record name, address, local part, domain or phone digits survive, and every placeholder is a kind and a number only', () => {
    const t = 'From: Ahmed Saleh <buyer@argus.test>\nArgus Trading LLC asks Seaway Lines (rates@seaway.test, www.seaway.test) via Sara Haddad <sara@marsa.example>.\nCall +974 5555 1234 or 5555 1234. Consignee: Zamil Ceramics. Write to argus.boss@gmail.com.\nRegards,\nAhmed';
    const s = shieldText(t, d);
    const low = s.text.toLowerCase();
    for (const n of ['ahmed', 'saleh', 'argus', 'seaway', 'sara', 'haddad', 'zamil', 'marsa', 'buyer@', 'rates@', 'boss', '5555', '1234', 'argus.test', 'seaway.test', 'marsa.example']) expect(low, n).not.toContain(n);
    const issued = new RegExp(`^(?:${PLACEHOLDER_CLASSES.join('|')})_\\d{1,3}$`);
    for (const k of s.mapping.keys()) expect(k, k).toMatch(issued);
    expect([...s.text.matchAll(placeholderExact())].every((m) => s.mapping.has(m[0]))).toBe(true);
    expect(restoreDeep(s.text, s.mapping)).toEqual({ ok: true, value: t.replace(/\nAhmed$/, '\nAhmed Saleh') });   // the first name alone comes back as the first written form (3.1)
  });
});

describe('restore and the issued-only scan', () => {
  it('restores every string of the answer, at any depth, to the first written form; keys and numbers untouched', () => {
    const s = sh('ABC Trading LLC (ahmed@abc-trading.test), contact Ahmed Saleh');
    const r = restoreDeep({ customer_name: 'CUSTOMER_1', contact: { email: 'CUSTOMER_EMAIL_1', names: ['CUSTOMER_PERSON_1', 'x'] }, count: 2, CUSTOMER_1: 'k' }, s.mapping);
    expect(r).toEqual({ ok: true, value: { customer_name: 'ABC Trading LLC', contact: { email: 'ahmed@abc-trading.test', names: ['Ahmed Saleh', 'x'] }, count: 2, CUSTOMER_1: 'k' } });
  });
  it('tolerates what a model does to a placeholder: case, space or hyphen, glued to Arabic', () => {
    const m = new Map([['CUSTOMER_1', 'ABC Trading LLC'], ['COLLEAGUE_EMAIL_1', 'ops@marsa.example'], ['CUSTOMER_PERSON_2', 'Ahmed Saleh']]);
    expect(restoreString('Customer 1 / customer-1 / CUSTOMER1 / لدىCUSTOMER_1 / colleague email 1 / Customer Person 2 / customer-person-2', m)).toBe('ABC Trading LLC / ABC Trading LLC / ABC Trading LLC / لدىABC Trading LLC / ops@marsa.example / Ahmed Saleh / Ahmed Saleh');
  });
  it('a placeholder the call did not issue (invented or mangled) means the whole answer is not used', () => {
    const m = new Map([['CUSTOMER_1', 'ABC']]);
    expect(restoreDeep({ a: 'CUSTOMER_1', b: 'CUSTOMER_99' }, m)).toEqual({ ok: false, reason: 'leak' });
    expect(restoreDeep(['PERSON_1'], m)).toEqual({ ok: false, reason: 'leak' });   // a form issued before the kinds: never issued now
    expect(restoreDeep(['OUTSIDE_EMAIL_1'], m)).toEqual({ ok: false, reason: 'leak' });
    expect(restoreDeep(['CUSTOMER_PERSON_1'], m)).toEqual({ ok: false, reason: 'leak' });
    expect(restoreDeep({ a: 'CUSTOMER_12' }, m)).toEqual({ ok: false, reason: 'leak' });
  });
  it('round trip: restore(shield(text)) is the text when each name is written one way; a variant comes back as the first form (NAME-SHIELD.md 3.1)', () => {
    const v = sh('Ahmed Saleh wrote. Regards, Ahmed');
    expect(restoreDeep(v.text, v.mapping)).toEqual({ ok: true, value: 'Ahmed Saleh wrote. Regards, Ahmed Saleh' });
    for (const t of ['From: Mona Farid <mona@x.test>\nDear Ahmed,\nAl Noor Trading needs 2x40HC, call +974 4412 3456.\nRegards,\nMona Farid', 'طلب من الفجر للتجارة\nمع تحياتي\nخالد العتيبي', '']) {
      const s = sh(t);
      expect(restoreDeep(s.text, s.mapping)).toEqual({ ok: true, value: t });
      expect(hasPlaceholderShape(t)).toBe(false);
    }
  });
});

describe('size (NAME-SHIELD.md 8.1)', () => {
  it('10,000 customers and 30,000 contacts build once, and a 20,000-character mail is shielded in milliseconds', () => {
    const syl = ['ka', 'mo', 'ri', 'ta', 'ne', 'su', 'lo', 'vi', 'da', 'pe'];
    const word = (i: number) => Array.from(String(i).padStart(5, '0'), (d) => syl[Number(d)]).join('');
    const t0 = performance.now();
    const d = buildDictionary({
      customers: Array.from({ length: 10_000 }, (_, i) => ({ id: `c${i}`, name: `${word(i)} Trading LLC` })),
      persons: Array.from({ length: 30_000 }, (_, i) => ({ id: `p${i}`, name: `${word(i + 10_000)} ${word(i + 50_000)}`, kind: 'CUSTOMER' as const })),
    });
    const built = performance.now() - t0;
    const mail = Array.from({ length: 400 }, (_, i) => `Line ${i}: 2x40HC Shanghai to Jebel Ali for ${word(i * 7)} Trading, contact ${word(10_000 + i)} ${word(50_000 + i)}.`).join('\n').slice(0, 20_000);
    const t1 = performance.now();
    const s = shieldText(mail, d);
    const scanned = performance.now() - t1;
    expect(s.counts.CUSTOMER).toBeGreaterThan(100);
    expect(built).toBeLessThan(10_000);
    expect(scanned).toBeLessThan(500);
  });
});
