import { describe, expect, it } from 'vitest';
import { blocks, conventionsFor, extractIds, isFreeMailDomain, makeInsideCheck, missingFor, sameParty, validContainerNumber } from '../src/index.ts';

describe('the numbers a customer quotes', () => {
  it('container numbers pass the ISO 6346 check digit', () => {
    expect(validContainerNumber('CSQU3054383')).toBe(true);
    expect(validContainerNumber('MSKU0000000')).toBe(false);
    expect(validContainerNumber('CSQU3054384')).toBe(false);
    expect(validContainerNumber('CSQX3054383')).toBe(false);
  });
  it('a shipper-owned box with a non-standard prefix is still found as a link key', () => {
    expect(extractIds('our box ABCD1234567 is ready').containers).toEqual(['ABCD1234567']);
  });
  it('finds RFQ references (RFQ-YYYY-NNNN), containers, bookings and bills of lading', () => {
    const ids = extractIds('Re RFQ-2026-0007: container CSQU 305438-3, Booking No: BK-778899/A and B/L number MEDU1234567. Booking confirmation attached.');
    expect(ids).toEqual({ rfqRefs: ['RFQ-2026-0007'], containers: ['CSQU3054383', 'MEDU1234567'], bookings: ['BK-778899/A'], bls: ['MEDU1234567'] });
  });
  it('the old JOB- reference is not ours; plain words after "booking" are not numbers', () => {
    expect(extractIds('JOB-2026-0007 and RFQ-26-1').rfqRefs).toEqual([]);
    expect(extractIds('Please send the booking confirmation and the booking request form').bookings).toEqual([]);
  });
});

describe('who is the customer, and who is inside', () => {
  it('the same address, or a colleague at the same company; never free-mail strangers', () => {
    expect(sameParty('Sara@Argus.example', 'sara@argus.example')).toBe(true);
    expect(sameParty('ali@argus.example', 'sara@argus.example')).toBe(true);
    expect(sameParty('ali@other.example', 'sara@argus.example')).toBe(false);
    expect(sameParty('a@gmail.com', 'b@gmail.com')).toBe(false);
    for (const d of ['outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'qq.com', 'yandex.ru', 'rediffmail.com', 'proton.me']) expect(sameParty(`x@${d}`, `y@${d}`), d).toBe(false);
    expect(sameParty('a@gmail.com', 'a@gmail.com')).toBe(true);
    expect(sameParty(null, 'a@b.com')).toBe(false);
  });
  it('public webmail is never inside, even when it is listed as a company domain', () => {
    const inside = makeInsideCheck({ userEmails: ['sara@marsa.example', 'boss@gmail.com'], companyDomains: ['marsa.example', 'gmail.com', '@outlook.com'] });
    expect(inside('anyone@marsa.example')).toBe(true);
    expect(inside('SARA@marsa.example')).toBe(true);
    expect(inside('boss@gmail.com')).toBe(true);        // a registered user, by exact address
    expect(inside('stranger@gmail.com')).toBe(false);   // the listed domain is ignored
    expect(inside('stranger@outlook.com')).toBe(false);
    expect(inside('stranger@other.example')).toBe(false);
    expect(inside(null)).toBe(false);
    expect(isFreeMailDomain('gmail.com')).toBe(true);
    expect(isFreeMailDomain('someone@yahoo.com')).toBe(true);
    expect(isFreeMailDomain('marsa.example')).toBe(false);
  });
});

describe('what is missing, by mode', () => {
  const places = { origin: { status: 'known' }, destination: { status: 'known' } };
  const full = { goods: 'x', readyDate: '2026-12-01', incoterm: 'FOB' };
  const blocking = (j: Parameters<typeof missingFor>[0]) => missingFor(j).filter((x) => x.blocking).map((x) => x.field);
  it('knows all five modes', () => {
    expect(blocking({ ...places, ...full, mode: 'FCL', equipment: {} })).toEqual(['container_type', 'count']);
    expect(blocking({ ...places, ...full, mode: 'FCL', equipment: { container_type: '40HC', count: 2 } })).toEqual([]);
    expect(blocking({ ...places, ...full, mode: 'LCL', equipment: {} })).toEqual(['cbm']);
    expect(missingFor({ ...places, ...full, mode: 'LCL', equipment: { kg: 5 } }).map((x) => [x.field, x.blocking])).toEqual([['cbm', false]]);
    expect(blocking({ ...places, ...full, mode: 'AIR', equipment: {} })).toEqual(['kg']);
    expect(blocking({ ...places, ...full, mode: 'AIR', equipment: { pieces: 3 } })).toEqual([]);
    expect(blocking({ ...places, ...full, mode: 'FTL', equipment: {} })).toEqual(['trucks']);
    expect(missingFor({ ...places, ...full, mode: 'FTL', equipment: { trucks: 1 } }).map((x) => [x.field, x.blocking])).toEqual([['truck_type', false]]);
    expect(blocking({ ...places, ...full, mode: 'LTL', equipment: {} })).toEqual(['pallets']);
    expect(blocking({ ...places, ...full, mode: 'LTL', equipment: { pallets: 4 } })).toEqual([]);
  });
  it('places and the mode block; goods, dates and Incoterm never hold the RFQ', () => {
    expect(blocking({ equipment: {} })).toEqual(['origin', 'destination', 'mode']);
    const m = missingFor({ ...places, mode: 'FCL', equipment: { container_type: '40HC', count: 1 } });
    expect(m.some((x) => x.blocking)).toBe(false);
    expect(m.map((x) => x.field)).toEqual(expect.arrayContaining(['goods', 'ready_date', 'incoterm']));
  });
  it('a field already asked is not also "missing"; a place doubt blocks; a date doubt does not', () => {
    expect(missingFor({ ...places, mode: 'LCL', equipment: {} }, ['cbm']).map((x) => x.field)).not.toContain('cbm');
    expect(blocks([], [{ field: 'destination' }])).toBe(true);
    expect(blocks([], [{ field: 'ready_date' }])).toBe(false);
    expect(blocks([], [{ field: 'container_type' }])).toBe(true);
    expect(blocks([], [], [{ status: 'uncertain' }])).toBe(true);
  });
  it('country conventions', () => {
    expect(conventionsFor('QA')).toEqual({ monthFirst: false, shortTons: false });
    expect(conventionsFor('us')).toEqual({ monthFirst: true, shortTons: true });
    expect(conventionsFor('PH').monthFirst).toBe(true);
  });
});
