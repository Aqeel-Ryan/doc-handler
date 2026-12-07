// The no-customer rule looks through zero-width characters, soft hyphens, Arabic marks and tatweel, case and line breaks (second review of round 2.3): none is a way round it.
import { describe, expect, it } from 'vitest';
import { findForbidden } from '../src/service/customer-guard.ts';

const f = { names: ['Zebrafinch Trading Company', 'شركة الخليج للشحن'], emails: ['quillon@zebrafinch.example'], refs: ['ZF-PO-77241'] };
describe('the customer cannot be written round the check', () => {
  it.each([
    ['plain', 'for Zebrafinch Trading Company'], ['upper case', 'ZEBRAFINCH TRADING COMPANY'], ['zero-width space', 'Zebra\u200Bfinch Trading Company'], ['soft hyphen', 'Zebrafinch Trad\u00ADing Company'],
    ['split across lines', 'Zebrafinch\nTrading\nCompany'], ['zero-width joiner in the email', 'write to quillon@zebra\u200Dfinch.example'], ['zero-width in the reference', 'ref ZF-PO-\u200B77241'],
    ['Arabic with tashkeel', 'شَركة الخَليج للشَحن'], ['Arabic with tatweel', 'شـركة الخـليج للشحن'],
  ])('%s is found', (_n, text) => { expect(findForbidden([text], f)).not.toBeNull(); });
  it('ordinary words are not', () => { expect(findForbidden(['Please quote Shanghai to Doha, 2 x 40HC'], f)).toBeNull(); });
});
