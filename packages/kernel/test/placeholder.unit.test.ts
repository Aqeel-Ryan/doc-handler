// Name shield (decision 28; NAME-SHIELD.md 5.2): the placeholder shapes and the egress check at the doors where text leaves or is stored.
import { describe, expect, it } from 'vitest';
import { addTimeline, assertNoPlaceholder, assertNoPlaceholderIn, audit, canonicalPlaceholder, exactPlaceholdersIn, hasPlaceholderShape, PLACEHOLDER_CLASSES, PLACEHOLDER_KINDS, placeholderClass, PlaceholderEscaped } from '../src/index.ts';

const fakeTx = () => { const q: unknown[] = []; return { q, tx: { query: async (...a: unknown[]) => { q.push(a); return { rows: [], rowCount: 0 }; } } as never }; };

describe('placeholder shapes', () => {
  it('the loose shape finds what a model makes of a placeholder, and nothing that is a phone, an id or a count', () => {
    for (const t of ['CUSTOMER_1', 'Customer 1', 'customer-12', 'PERSON1', 'own email 2', 'Own_Company_1', 'لدىPARTY_3', 'Customer Person 1', 'outside_email-2', 'COLLEAGUE1', 'لدىPARTNER_EMAIL_3']) expect(hasPlaceholderShape(t), t).toBe(true);
    for (const t of ['Phone 4412 3456', 'phone: 4412', 'partner 0a000000-0000', '2 persons', 'email: a@b.test', 'PHONE_1234', 'customer 12345', 'Email1x']) expect(hasPlaceholderShape(t), t).toBe(false);
  });
  it('names the placeholder a loose form stands for', () => {
    expect(canonicalPlaceholder('Own email', '02')).toBe('OWN_EMAIL_2');
    expect(canonicalPlaceholder('customer', '1')).toBe('CUSTOMER_1');
    expect(canonicalPlaceholder('Customer person', '1')).toBe('CUSTOMER_PERSON_1');
    expect(canonicalPlaceholder('outsideemail', '3')).toBe('OUTSIDE_EMAIL_3');
    expect(canonicalPlaceholder('colleague-domain', '2')).toBe('COLLEAGUE_DOMAIN_2');
  });
});

describe('placeholders carry the kind (NAME-SHIELD.md 16)', () => {
  it('one class per kind and kind of thing; our own company and staff keep their own forms', () => {
    expect(placeholderClass('CUSTOMER', 'company')).toBe('CUSTOMER');
    expect(placeholderClass('COLLEAGUE', 'company')).toBe('OWN_COMPANY');
    expect(placeholderClass('OUTSIDE', 'company')).toBe('OUTSIDE');
    expect(placeholderClass('COLLEAGUE', 'person')).toBe('COLLEAGUE');
    expect(placeholderClass('PARTNER', 'person')).toBe('PARTNER_PERSON');
    expect(placeholderClass('OUTSIDE', 'email')).toBe('OUTSIDE_EMAIL');
    expect(placeholderClass('COLLEAGUE', 'domain')).toBe('COLLEAGUE_DOMAIN');
    const all = PLACEHOLDER_KINDS.flatMap((k) => (['company', 'person', 'email', 'phone', 'domain'] as const).map((w) => placeholderClass(k, w)));
    expect(new Set(all)).toEqual(new Set(PLACEHOLDER_CLASSES));
  });
  it('every issued form is found by both shapes, whole (a kind is never read as a shorter class)', () => {
    for (const c of PLACEHOLDER_CLASSES) {
      expect(exactPlaceholdersIn(`see ${c}_2 now`), c).toEqual([`${c}_2`]);
      expect(hasPlaceholderShape(c.toLowerCase().replace(/_/g, ' ') + ' 2'), c).toBe(true);
    }
    expect(exactPlaceholdersIn('CUSTOMER_EMAIL_1 and OUTSIDE_PERSON_12')).toEqual(['CUSTOMER_EMAIL_1', 'OUTSIDE_PERSON_12']);
  });
  it('the forms issued before are still recognised, so one is never let through', () => {
    for (const t of ['PERSON_1', 'PARTY_2', 'EMAIL_3', 'OWN_EMAIL_1', 'PHONE_1', 'DOMAIN_4']) expect(exactPlaceholdersIn(t), t).toEqual([t]);
  });
});

describe('the doors', () => {
  it('refuse a text with an issued placeholder, naming the door only', () => {
    expect(() => assertNoPlaceholder('a draft', ['Dear PERSON_1, the rate is USD 900'])).toThrow(PlaceholderEscaped);
    expect(() => assertNoPlaceholder('a draft', 'Dear PERSON_1')).toThrow('A name placeholder reached a draft');
    expect(() => assertNoPlaceholderIn('an RFQ', { a: [{ b: 'EMAIL_2' }] })).toThrow(PlaceholderEscaped);
    for (const t of ['Dear CUSTOMER_PERSON_1,', 'write to OUTSIDE_EMAIL_2', 'COLLEAGUE_1 will call', 'see PARTNER_DOMAIN_1']) expect(() => assertNoPlaceholder('a draft', t), t).toThrow(PlaceholderEscaped);
  });
  it('a person\'s own words are not refused (the loose shapes, as written), nor a token the original text holds', () => {
    expect(() => assertNoPlaceholder('a draft', ['call phone 2, see customer 1, person-3', null, undefined, ''])).not.toThrow();
    expect(() => assertNoPlaceholder('Aqeel\'s answer', 'about CUSTOMER_1', ['what is CUSTOMER_1?'])).not.toThrow();
    expect(() => assertNoPlaceholder('Aqeel\'s answer', 'about CUSTOMER_1 and PARTY_2', ['what is CUSTOMER_1?'])).toThrow(PlaceholderEscaped);
  });
  it('the audit log and the timeline refuse before anything is written', async () => {
    const a = fakeTx();
    await expect(audit(a.tx, { actor: 'system:x', action: 'x.y', entity: 'rfq', data: { note: 'PARTNER_1 replied' } })).rejects.toBeInstanceOf(PlaceholderEscaped);
    await expect(addTimeline(a.tx, { rfqId: null, actor: 'system:x', kind: 'x', data: { who: ['PERSON_2'] } })).rejects.toBeInstanceOf(PlaceholderEscaped);
    expect(a.q).toEqual([]);
    await audit(a.tx, { actor: 'system:x', action: 'x.y', entity: 'rfq', data: { note: 'Seaway Lines replied' } });
    expect(a.q).toHaveLength(1);
  });
});
