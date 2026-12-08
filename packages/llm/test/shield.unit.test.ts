// The name shield's matching, placeholders and restore (decision 28; docs/plans/NAME-SHIELD.md sections 3 to 5). Pure: no model, no network, no database.
import { describe, expect, it } from 'vitest';
import { hasPlaceholderShape, PLACEHOLDER_CLASSES, placeholderExact } from '@spot/kernel';
import { foldArabic } from '../../intake/src/read/arabic.ts';
import { squash } from '../../intake/src/read/ground.ts';
import { ALL_RULES, buildDictionary, EMPTY_DICTIONARY, foldToken, MAX_DICTIONARY_KEYS, restoreDeep, restoreString, shieldText, type DictionaryRecords } from '../src/index.ts';
import { ShieldError } from '../src/shield/shield.ts';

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
  it('every address goes whole, with its kind; a known bare domain goes, and since round 4.0 any other domain too (a free-mail one is OUTSIDE)', () => {
    const s = sh('Write to ahmed@abc-trading.test or ops@marsa.example; see www.abc-trading.test. My gmail.com box: x.y@gmail.com');
    expect(s.text).toBe('Write to CUSTOMER_EMAIL_1 or COLLEAGUE_EMAIL_1; see CUSTOMER_DOMAIN_1. My OUTSIDE_DOMAIN_1 box: OUTSIDE_EMAIL_1');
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
    const t = 'From: Ahmed Saleh <buyer@argus.test>\nArgus Trading LLC asks Seaway Lines (rates@seaway.test, www.seaway.test) via Sara Haddad <sara@marsa.example>.\nCall +974 5555 1234 or 5555 1234. Consignee: Zamil Ceramics. Write to argus.boss@gmail.com.\n'
      + 'Also Qasimi Marine Supplies FZE (https://qasimi-marine.ae/contact, Tel: 4433 2211) and شركة الريان للتجارة, هاتف 44556677. Thanks, Rami Qudsi\nمع التحية، خالد منصور\nRegards,\nAhmed';
    const s = shieldText(t, d);
    const low = s.text.toLowerCase();
    // round 4.0: also a company named for the first time (Latin and Arabic), a domain no record knows, a local number after a phone word
    for (const n of ['ahmed', 'saleh', 'argus', 'seaway', 'sara', 'haddad', 'zamil', 'marsa', 'buyer@', 'rates@', 'boss', '5555', '1234', 'argus.test', 'seaway.test', 'marsa.example',
      'qasimi', 'marine supplies', 'qasimi-marine', '4433', '2211', 'الريان', '44556677',
      // round 5.0: names in a sign-off (same line, Latin and Arabic)
      'rami', 'qudsi', 'خالد', 'منصور']) expect(low, n).not.toContain(n);
    const issued = new RegExp(`^(?:${PLACEHOLDER_CLASSES.join('|')})_\\d{1,3}$`);
    for (const k of s.mapping.keys()) expect(k, k).toMatch(issued);
    expect([...s.text.matchAll(placeholderExact())].every((m) => s.mapping.has(m[0]))).toBe(true);
    expect(restoreDeep(s.text, s.mapping)).toEqual({ ok: true, value: t.replace(/\nAhmed$/, '\nAhmed Saleh') });   // the first name alone comes back as the first written form (3.1)
  });
});

describe('round 4.0: companies by their legal form, every domain, phones after a phone word, ids and amounts untouched (NAME-SHIELD.md "[4.0, 8 Dec]")', () => {
  const D4 = buildDictionary({ customers: [{ id: 'c1', name: 'Zamzam Foods' }], persons: [{ id: 'u1', name: 'Ahmed Saleh', kind: 'CUSTOMER' }], ownDomains: ['marsa.example'], protectedNames: ['Doha', 'Jebel Ali', 'Shanghai'] });
  const s4 = (t: string) => shieldText(t, D4).text;
  it.each([
    ['Rashidi Foods LLC'], ['Rashidi Foods L.L.C.'], ['Rashidi Foods WLL'], ['Rashidi Foods W.L.L.'], ['Rashidi Foods Co.'], ['Rashidi Foods Company'], ['Rashidi Foods Est.'],
    ['Rashidi Foods Establishment'], ['Rashidi Foods FZE'], ['Rashidi Foods FZCO'], ['Rashidi Foods FZ-LLC'], ['Rashidi Trading'], ['Rashidi Trdg'], ['Al Rashidi Trading & Contracting Co. W.L.L.'],
  ])('a company named for the first time is hidden whole by its legal form: %s', (name) => {
    // the dot of "Co." and "Est." stays outside the placeholder, as the scan of record names has always done (restore gives it back as written)
    expect(s4(`Please quote ${name} for 2x40HC FOB Shanghai.`)).toBe(`Please quote OUTSIDE_1${/(?:Co|Est)\.$/.test(name) ? '.' : ''} for 2x40HC FOB Shanghai.`);
  });
  it('the Arabic forms: شركة X، مؤسسة X، X للتجارة، X تجارة، X ذ.م.م، X ش.م.م (a clitic letter stays outside)', () => {
    expect(s4('طلب من شركة الريان اليوم')).toBe('طلب من OUTSIDE_1 اليوم');
    expect(s4('طلب من مؤسسة النجم الذهبي')).toBe('طلب من OUTSIDE_1');
    expect(s4('طلب من الريان للتجارة اليوم')).toBe('طلب من OUTSIDE_1 اليوم');
    expect(s4('طلب من الريان تجارة اليوم')).toBe('طلب من OUTSIDE_1 اليوم');
    expect(s4('طلب من الريان ذ.م.م اليوم')).toBe('طلب من OUTSIDE_1 اليوم');
    expect(s4('طلب من الريان ش.م.م اليوم')).toBe('طلب من OUTSIDE_1 اليوم');
    expect(s4('طلب من شركة الريان للتجارة اليوم')).toBe('طلب من OUTSIDE_1 اليوم');
    expect(s4('ومؤسسة النجم، ترسل')).toBe('وOUTSIDE_1، ترسل');
    expect(s4('ومؤسسة النجم ترسل')).toBe('وOUTSIDE_1');   // no suffix and no punctuation: two words are taken (Arabic has no capitals: the bound is the guess, REVIEW-LATER)
  });
  it('the name alone, later in the same text, is the same placeholder; two new companies are two', () => {
    expect(s4('Rashidi Foods LLC asks. Rashidi Foods will pay. Kareem Steel FZE too.')).toBe('OUTSIDE_1 asks. OUTSIDE_1 will pay. OUTSIDE_2 too.');
  });
  it('kind OUTSIDE unless the records say otherwise: a record\'s name with a legal form after it is that record', () => {
    expect(s4('Zamzam Foods FZE and Zamzam Foods')).toBe('CUSTOMER_1 and CUSTOMER_1');
    expect(s4('Ahmed Saleh of Rashidi Trading')).toBe('CUSTOMER_PERSON_1 of OUTSIDE_1');
  });
  it('bounded: at most 5 words, never across a line break or a sentence end, never a stop word, a figure, a place or a carrier', () => {
    expect(s4('Alpha Bravo Charlie Delta Echo Foxtrot Trading')).toBe('Alpha OUTSIDE_1');
    expect(s4('Kareem\nRashidi Foods LLC')).toBe('Kareem\nOUTSIDE_1');
    expect(s4('We met Kareem. Rashidi Foods LLC called.')).toBe('We met Kareem. OUTSIDE_1 called.');
    expect(s4('Dear Rashidi Foods LLC team')).toBe('Dear OUTSIDE_1 team');
    expect(s4('Doha Rashidi Foods LLC, Jebel Ali Kareem Steel FZE')).toBe('Doha OUTSIDE_1, Jebel Ali OUTSIDE_2');
    expect(s4('Doha Trading LLC ships from Shanghai Trading Co.')).toBe('Doha Trading LLC ships from Shanghai Trading Co.');
    expect(s4('Maersk Line Co. and Qatar Airways Co. and Emirates Trading')).toBe('Maersk Line Co. and Qatar Airways Co. and Emirates Trading');
    expect(s4('2 x 40HC Trading, 500 KG Co., FOB Trading, USD Trading')).toBe('2 x 40HC Trading, 500 KG Co., FOB Trading, USD Trading');
  });
  it('not hidden: a legal form the owner did not name, a lower-case "trading" or "co", words that are all common with a weak legal form', () => {
    expect(s4('Rashidi Foods Ltd and Rashidi Group')).toBe('Rashidi Foods Ltd and Rashidi Group');
    expect(s4('a trading company, co-loader, our Company, The Company')).toBe('a trading company, co-loader, our Company, The Company');
    expect(s4('Global Shipping Trading, Sea Freight Company')).toBe('Global Shipping Trading, Sea Freight Company');
    expect(s4('Gulf Steel LLC')).toBe('OUTSIDE_1');   // two common words before a strong legal form are still a name
  });
  it('every domain or URL that is not ours is hidden (OUTSIDE_DOMAIN); ours keeps its kind; the path goes with it, an id in it stays', () => {
    expect(s4('see www.rashidi.com, rashidi.co.uk/rates, https://portal.rashidi.ae/login?x=1, http://rashidi.test.')).toBe('see OUTSIDE_DOMAIN_1, OUTSIDE_DOMAIN_2, OUTSIDE_DOMAIN_3, OUTSIDE_DOMAIN_4.');
    expect(s4('see www.marsa.example and portal.marsa.example/x')).toBe('see COLLEAGUE_DOMAIN_1 and COLLEAGUE_DOMAIN_2');
    expect(s4('track at rashidi.com/rfq/RFQ-2026-0042 now')).toBe('track at OUTSIDE_DOMAIN_1/RFQ-2026-0042 now');
    expect(s4('rashidi.com and RASHIDI.COM')).toBe('OUTSIDE_DOMAIN_1 and OUTSIDE_DOMAIN_1');
  });
  it('[4.0 W3] a full stop with no space after it is never a domain: a capital letter after the stop, a place, an equipment code or a day word before it', () => {
    for (const t of ['Please quote to Jeddah.My cargo is ready', '2 x 40HC.In addition we need a reefer', 'Monday.Cargo is ready', 'to doha.my cargo', '2 x 40hc.in addition', 'TO DOHA.MY CARGO', 'ready monday.cargo is', 'to Doha.qa today'])
      expect(s4(t)).toBe(t);
  });
  it('[4.0 W3] a real domain is still hidden: a hyphen, a one-letter host with a path, a scheme with capitals', () => {
    expect(s4('see marsa-test.com now')).toBe('see OUTSIDE_DOMAIN_1 now');
    expect(s4('see x.co/path now')).toBe('see OUTSIDE_DOMAIN_1 now');
    expect(s4('open https://A.B.com now')).toBe('open OUTSIDE_DOMAIN_1 now');
  });
  it('never a domain: an abbreviation, a file name, a figure, a legal form', () => {
    const t = 'e.g. i.e. W.L.L. L.L.C. Co.Ltd invoice.pdf rates.xlsx 1.5 cbm 8471.30.00 No.5 a.m. U.S.A.';
    expect(s4(t)).toBe(t);
  });
  it('a local number after a phone word is a phone (Latin and Arabic words, a second number after the first); never a figure with a unit', () => {
    expect(s4('Tel: 4412 3456, Mob 5555 1234, Tel/Fax: 4433 2211 / 4433 2212, call me on 3344 5566, T: 3311 2233, WhatsApp 66554433'))
      .toBe('Tel: OUTSIDE_PHONE_1, Mob OUTSIDE_PHONE_2, Tel/Fax: OUTSIDE_PHONE_3 / OUTSIDE_PHONE_4, call me on OUTSIDE_PHONE_5, T: OUTSIDE_PHONE_6, WhatsApp OUTSIDE_PHONE_7');
    expect(s4('هاتف: 44123456، جوال ٥٥١٢٣٤٥٧، رقم الهاتف 44556677، واتساب 33221100')).toBe('هاتف: OUTSIDE_PHONE_1، جوال OUTSIDE_PHONE_2، رقم الهاتف OUTSIDE_PHONE_3، واتساب OUTSIDE_PHONE_4');
    expect(s4('Tel: 4412 3456. 18 pallets')).toBe('Tel: OUTSIDE_PHONE_1. 18 pallets');
    expect(s4('direct 1500000 kg, phone 2500000 USD')).toBe('direct 1500000 kg, phone 2500000 USD');
    expect(s4('the number 4412 3456 alone')).toBe('the number 4412 3456 alone');   // no phone word, no +/00: the stated gap
  });
  it('digits inside ids and amounts are never touched', () => {
    const t = 'RFQ-2026-0042, PO/2026/118, booking 0012345678, Bkg No: 00987654321, B/L 0044556677, AWB 00123456789, MSCU1234567, MSCU 123456 7, HS 8471.30.00, HS code 84713000, '
      + 'id 0a000000-0000-4000-8000-0000000000a1, USD 1,250.00, AED 3500, 18,000 kg, 1,250,000, + 2500000 USD, 00 1500000 kg, ref 0097 4441 2345';
    expect(s4(t)).toBe(t);
  });
  it('[N2, round 4.0 W3] a name that overlaps a kept id or amount is still hidden: the words outside it get the name\'s placeholder, the id or amount stays as written', () => {
    const D = buildDictionary({ ...RECORDS, customers: [...(RECORDS.customers ?? []), { id: 'c8', name: 'Noor 2,500 Trading' }, { id: 'c9', name: 'Rashid MSCU1234567 Co' }] });
    // "Ahmed USD" is read as the name after "Dear": the amount USD 500 stays, Ahmed is hidden (before: the whole span was dropped and Ahmed stayed readable)
    expect(shieldText('Dear Ahmed USD 500 per container', D).text).toBe('Dear OUTSIDE_PERSON_1 USD 500 per container');
    expect(shieldText('Hi Omar AED 3500 ok', D).text).toBe('Hi OUTSIDE_PERSON_1 AED 3500 ok');
    const s = shieldText('Quote for Noor 2,500 Trading please; Rashid MSCU1234567 Co booked', D);
    expect(s.text).toBe('Quote for CUSTOMER_1 2,500 CUSTOMER_1 please; CUSTOMER_2 MSCU1234567 CUSTOMER_2 booked');
    expect(s.spans.map((x) => x.cls)).toEqual(['CUSTOMER', 'CUSTOMER', 'CUSTOMER', 'CUSTOMER']);
  });
  it('[N2, round 4.0 W3] when a kept amount cuts a word of a name the text cannot be hidden cleanly: the shield throws and the call is refused (never a readable name)', () => {
    const D = buildDictionary({ ...RECORDS, customers: [...(RECORDS.customers ?? []), { id: 'c8', name: 'Al Saed 2000 Trading' }] });
    // "aed 2000" (AED 2000) starts inside "Saed"
    expect(() => shieldText('Quote for Al Saed 2000 Trading please', D)).toThrow(ShieldError);
  });
});

describe('round 5.0: a person\'s name in a sign-off (NAME-SHIELD.md "[5.0, 9 Dec]")', () => {
  const D5 = buildDictionary({
    customers: [{ id: 'c1', name: 'Argus Trading LLC' }], partners: [{ id: 'p1', name: 'Seaway Lines' }],
    persons: [{ id: 'k1', name: 'Nadia Rahman', kind: 'CUSTOMER' }, { id: 'k2', name: 'Wei Chen', kind: 'PARTNER' }, { id: 'k3', name: 'Sara Haddad', handle: 'sara', kind: 'COLLEAGUE' }],
    emails: [{ address: 'buyer@argus.test', kind: 'CUSTOMER' }], ownDomains: ['marsa.example'],
    protectedNames: ['Doha', 'Busan', 'Jebel Ali', 'Shanghai', 'Qatar', 'Dubai', 'Riyadh'],
  });
  const s5 = (t: string) => shieldText(t, D5).text;
  it('wa07: "Regards, Khalid Mansour" after a sentence on the same line (a WhatsApp chat) no longer reaches the model', () => {
    const s = shieldText('Dear Sara, please quote 2 x 20GP Busan to Doha. My mobile 5598 7712. Regards, Khalid Mansour', D5);
    expect(s.text).toBe('Dear COLLEAGUE_1, please quote 2 x 20GP Busan to Doha. My mobile OUTSIDE_PHONE_1. Regards, OUTSIDE_PERSON_1');
    expect(s.mapping.get('OUTSIDE_PERSON_1')).toBe('Khalid Mansour');
  });
  it.each([
    ['Regards, Khalid Mansour'], ['Kind regards, Khalid Mansour'], ['Best regards Khalid Mansour'], ['Warm regards, Khalid Mansour'], ['Best, Khalid Mansour'], ['Thanks, Khalid Mansour'],
    ['Thank you, Khalid Mansour'], ['Many thanks, Khalid Mansour'], ['Cheers, Khalid Mansour'], ['Sincerely, Khalid Mansour'], ['Yours sincerely, Khalid Mansour'], ['Yours faithfully, Khalid Mansour'],
    ['BR, Khalid Mansour'], ['B.R. Khalid Mansour'], ['Rgds, Khalid Mansour'], ['Brgds Khalid Mansour'], ['Thx, Khalid Mansour'], ['Thanks & Regards, Khalid Mansour'], ['With best regards, Khalid Mansour'],
    ['THANKS AND REGARDS, Khalid Mansour'], ['Regards: Mr. Khalid Mansour'],
  ])('the name on the same line: %s', (line) => {
    expect(s5(`Please quote 1x40HC Busan to Doha.\n${line}`)).toBe(`Please quote 1x40HC Busan to Doha.\n${line.replace('Khalid Mansour', 'OUTSIDE_PERSON_1')}`);
  });
  it('the block below: the name-like lines up to an empty line; a job title, a place and a company stay readable; an address and a phone keep their own typed placeholders', () => {
    const t = 'Please quote 1x40HC Busan to Doha.\n\nBest regards,\n\nKhalid Mansour\nSenior Pricing Executive\nHanbit Ocean Logistics\nDoha, Qatar\nkhalid@hanbit.test\n\nKhalid will call you.';
    expect(s5(t)).toBe('Please quote 1x40HC Busan to Doha.\n\nBest regards,\n\nOUTSIDE_PERSON_1\nSenior Pricing Executive\nHanbit Ocean Logistics\nDoha, Qatar\nOUTSIDE_EMAIL_1\n\nOUTSIDE_PERSON_1 will call you.');
    // a title on the name's own line stays readable; only the name before it is hidden
    expect(s5('Thanks,\nKhalid Mansour | Operations Manager | Argus Trading LLC')).toBe('Thanks,\nOUTSIDE_PERSON_1 | Operations Manager | CUSTOMER_1');
    expect(s5('Regards,\nKhalid Mansour Sales Manager')).toBe('Regards,\nOUTSIDE_PERSON_1 Sales Manager');
    expect(s5('Regards,\nSales Manager\nOperations')).toBe('Regards,\nSales Manager\nOperations');
    expect(s5('Regards,\nM. Hughes')).toBe('Regards,\nOUTSIDE_PERSON_1');
    expect(s5('Regards,\nAhmed bin Khalid Al Thani')).toBe('Regards,\nOUTSIDE_PERSON_1');
    expect(s5('Thanks\n--\nOmar Zaid')).toBe('Thanks\n--\nOUTSIDE_PERSON_1');
  });
  it('the block stops at a figure line (an amount, an id, a phone), a quoted reply, a mail header and a sentence: nothing after it is taken for a signature', () => {
    expect(s5('Regards,\nUSD 1,250 per 40HC, ref RFQ-2026-0042\nKhalid Mansour')).toBe('Regards,\nUSD 1,250 per 40HC, ref RFQ-2026-0042\nKhalid Mansour');
    expect(s5('Thanks\n> Khalid Mansour wrote:\nNabil Haddad')).toBe('Thanks\n> Khalid Mansour wrote:\nNabil Haddad');
    expect(s5('Thanks\nOn Mon, 7 Dec 2026, Rami Aziz wrote:\nNabil Haddad')).toBe('Thanks\nOn Mon, 7 Dec 2026, Rami Aziz wrote:\nNabil Haddad');
    expect(s5('Thanks\n-----Original Message-----\nNabil Haddad')).toBe('Thanks\n-----Original Message-----\nNabil Haddad');
    expect(s5('Regards,\nKhalid\nPlease Confirm The Booking.\nNabil Haddad')).toBe('Regards,\nOUTSIDE_PERSON_1\nPlease Confirm The Booking.\nNabil Haddad');
    expect(s5('Regards,\nKhalid\nTel: +974 4412 3456\nNabil Haddad')).toBe('Regards,\nOUTSIDE_PERSON_1\nTel: OUTSIDE_PHONE_1\nNabil Haddad');
  });
  it('not a name: a sentence after the sign-off word, filler words, a place, a carrier, a brand, a company line, a sign-off word inside a sentence', () => {
    for (const t of ['Thanks, we received the container yesterday, all good.', 'Thanks guys', 'Thanks again', 'Thank you in advance', 'Best rates please for 40HC Busan to Doha', 'Regards, Doha Team',
      'Regards,\nJebel Ali', 'Thanks,\nMaersk', 'Thanks,\nAeroLink', 'Regards,\nDesert Line Trucking', 'Regards,\nScheldt Groupage NV', 'With regards to your enquiry, the rate is fine.',
      'We will send it. Thanks for the help', 'Regards,\nSent from my iPhone', 'Many thanks for the rates. We Accept.'])
      expect(s5(t), t).toBe(t);
  });
  it('[5.0 W3] the block opens only after the sign-off alone or the sign-off and a name: a goods line or a heading under a closing sentence stays readable', () => {
    for (const t of ['Thanks for your help,\nFrozen Shrimp\nOcean Freight Rates', 'Thanks for your help, please confirm the booking.\nBooking Request', 'Many thanks for the quick reply,\nFrozen Shrimp Cartons'])
      expect(s5(t), t).toBe(t);
    expect(s5('Best regards,\nKhalid Mansour\nOperations Manager')).toBe('Best regards,\nOUTSIDE_PERSON_1\nOperations Manager');
    expect(s5('Regards, Khalid Mansour\nNabil Haddad')).toBe('Regards, OUTSIDE_PERSON_1\nOUTSIDE_PERSON_2');
  });
  it('Arabic: the sign-off forms, the name on the same line and in the block below; a title stays; a sentence after شكرا is not a name', () => {
    expect(s5('مع التحية،\nخالد منصور\nمدير المبيعات')).toBe('مع التحية،\nOUTSIDE_PERSON_1\nمدير المبيعات');
    expect(s5('مع تحياتي، خالد منصور')).toBe('مع تحياتي، OUTSIDE_PERSON_1');
    expect(s5('شكراً\nسالم المنصوري')).toBe('شكراً\nOUTSIDE_PERSON_1');
    expect(s5('وشكرا،\nيوسف')).toBe('وشكرا،\nOUTSIDE_PERSON_1');
    expect(s5('تحياتي\nماجد السالم | مدير العمليات')).toBe('تحياتي\nOUTSIDE_PERSON_1 | مدير العمليات');
    expect(s5('مع خالص التحية\nفيصل')).toBe('مع خالص التحية\nOUTSIDE_PERSON_1');
    expect(s5('مع الشكر\nنادية')).toBe('مع الشكر\nOUTSIDE_PERSON_1');
    expect(s5('تقبلوا تحياتي\nسامي الحداد')).toBe('تقبلوا تحياتي\nOUTSIDE_PERSON_1');
    expect(s5('وتفضلوا بقبول فائق الاحترام\nأحمد فؤاد')).toBe('وتفضلوا بقبول فائق الاحترام\nOUTSIDE_PERSON_1');
    for (const t of ['شكرا، تم استلام الحاوية', 'شكرا على التعاون', 'مع التحية\nالمبيعات', 'شكرا جزيلا']) expect(s5(t), t).toBe(t);
  });
  it('the kind: a person of the records keeps the record\'s kind and token; a name the records do not know is OUTSIDE_PERSON; the same name later gets the same token', () => {
    expect(s5('Nadia Rahman asked.\nRegards, Nadia Rahman')).toBe('CUSTOMER_PERSON_1 asked.\nRegards, CUSTOMER_PERSON_1');
    expect(s5('Regards,\nDr. Wei Chen Li')).toBe('Regards,\nDr. PARTNER_PERSON_1');   // the partner contact inside a longer written name
    expect(s5('Thanks, Sara')).toBe('Thanks, COLLEAGUE_1');
    expect(s5('Khalid will ship.\nRegards,\nKhalid Mansour')).toBe('OUTSIDE_PERSON_1 will ship.\nRegards,\nOUTSIDE_PERSON_1');
  });
  it('a short name right after the sign-off is hidden ("Rgds, Tom"); the rest of that line gets no cue: a port that is also a record\'s short name stays', () => {
    expect(s5('Valid till 15 Jan 2027.\n\nRgds, Tom')).toBe('Valid till 15 Jan 2027.\n\nRgds, OUTSIDE_PERSON_1');
    const d = buildDictionary({ customers: [{ id: 'h', name: 'Hamad Trading' }], protectedNames: ['Hamad'] });
    expect(shieldText('2x40HC to Hamad. Regards, Tom', d).text).toBe('2x40HC to Hamad. Regards, OUTSIDE_PERSON_1');
  });
  it('ids and amounts in and around a signature are never touched', () => {
    const t = 'Rate USD 1,250 per 40HC, ref RFQ-2026-0042, 18,000 kg. Regards, Khalid Mansour\nKhalid Mansour\nBooking 0012345678, AED 3500';
    const s = s5(t);
    expect(s).toBe('Rate USD 1,250 per 40HC, ref RFQ-2026-0042, 18,000 kg. Regards, OUTSIDE_PERSON_1\nOUTSIDE_PERSON_1\nBooking 0012345678, AED 3500');
  });
  it('the rule is named \'signoff\' and is in ALL_RULES (the WhatsApp switch-on gate reads it); without it a caller gets the pre-5.0 signature rule', () => {
    expect(ALL_RULES).toContain('signoff');
    const noSignoff = ALL_RULES.filter((r) => r !== 'signoff');
    expect(shieldText('Please quote. Regards, Khalid Mansour', D5, noSignoff).text).toBe('Please quote. Regards, Khalid Mansour');
    expect(shieldText('Regards,\nKhalid Mansour', D5, noSignoff).text).toBe('Regards,\nOUTSIDE_PERSON_1');
  });
  it('an OCR reading\'s stray letters are not a name ("Te", "و"); an address the OCR wrote with a space after a dot is the same address when the text shows it whole', () => {
    expect(s5('Regards,\nTe')).toBe('Regards,\nTe');
    expect(s5('مع التحية\nو')).toBe('مع التحية\nو');
    expect(s5('mail k.ali@hanbit.test\nFrom Ali <k.ali@hanbit. test> and hanbit. test')).toBe('mail OUTSIDE_EMAIL_1\nFrom Ali <OUTSIDE_EMAIL_1> and OUTSIDE_DOMAIN_1');
  });
  it('every address and domain is shielded with a typed placeholder, our own domain included (COLLEAGUE_EMAIL, COLLEAGUE_DOMAIN), in a signature block too', () => {
    const t = 'Regards,\nKhalid Mansour\nkhalid@hanbit.test | www.hanbit.test\nsara@marsa.example | https://marsa.example/rfq\nbuyer@argus.test, argus.test, x@gmail.com';
    expect(s5(t)).toBe('Regards,\nOUTSIDE_PERSON_1\nOUTSIDE_EMAIL_1 | OUTSIDE_DOMAIN_1\nCOLLEAGUE_EMAIL_1 | COLLEAGUE_DOMAIN_1\nCUSTOMER_EMAIL_1, CUSTOMER_DOMAIN_1, OUTSIDE_EMAIL_2');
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
