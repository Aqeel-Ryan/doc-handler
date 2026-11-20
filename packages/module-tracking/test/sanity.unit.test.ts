import { describe, expect, it } from 'vitest';
import { checkDate, checkEstimate, checkEvent, iso6346CheckDigit, iso6346Valid } from '../src/index.ts';
import { readStatusMail } from '../src/index.ts';

const NOW = new Date('2026-11-20T12:00:00Z');
describe('ISO 6346', () => {
  it('accepts real numbers and refuses a wrong check digit, a wrong shape, a bad category letter', () => {
    for (const c of ['CSQU3054383', 'MSKU1234565', 'msku 123456-5']) expect(iso6346Valid(c), c).toBe(true);
    for (const c of ['CSQU3054384', 'MSKU1234566', 'MSK1234565', 'MSKA1234565', 'CSQU305438', '']) expect(iso6346Valid(c), c).toBe(false);
  });
  it('says which digit a prefix should carry', () => { expect(iso6346CheckDigit('CSQU305438')).toBe(3); expect(iso6346CheckDigit('nonsense')).toBeNull(); });
});
describe('events', () => {
  it('an actual event in the future, a year off, or on a container with a bad check digit is refused with a reason; a day of slack for time zones', () => {
    expect(checkEvent({ occurredAt: new Date('2026-11-20T20:00:00Z') }, NOW)).toBeNull();
    expect(checkEvent({ occurredAt: new Date('2026-11-25T00:00:00Z') }, NOW)).toMatch(/in the future/);
    expect(checkEvent({ occurredAt: new Date('2025-10-01T00:00:00Z') }, NOW)).toMatch(/more than a year/);
    expect(checkEvent({ occurredAt: new Date('2027-12-01T00:00:00Z') }, NOW)).toMatch(/more than a year/);
    expect(checkEvent({ occurredAt: new Date('2026-11-18T00:00:00Z'), containerNo: 'MSKU1234566' }, NOW)).toMatch(/ISO 6346.*should end in 5/);
    expect(checkEvent({ occurredAt: new Date('2026-11-18T00:00:00Z'), containerNo: 'MSKU1234565' }, NOW)).toBeNull();
    expect(checkDate(new Date('x'), NOW)).toMatch(/not a real date/);
  });
});
describe('estimates', () => {
  it('an ETA before the ETD is refused; an ETA a year out is refused; an ETD estimate in the future is fine', () => {
    const dep = new Date('2026-11-10T00:00:00Z');
    expect(checkEstimate({ field: 'arrival', at: new Date('2026-11-09T00:00:00Z'), departure: dep }, NOW)).toMatch(/before the departure/);
    expect(checkEstimate({ field: 'arrival', at: new Date('2026-11-25T00:00:00Z'), departure: dep }, NOW)).toBeNull();
    expect(checkEstimate({ field: 'arrival', at: new Date('2028-01-01T00:00:00Z'), departure: dep }, NOW)).toMatch(/more than a year/);
    expect(checkEstimate({ field: 'departure', at: new Date('2026-12-01T00:00:00Z') }, NOW)).toBeNull();
  });
});
describe('a status mail whose facts all fail sanity goes to a person, not to the queue', () => {
  const mail = (body: string) => ({ subject: 'Update', body, date: new Date('2026-11-14T08:00:00Z') });
  it('a bad check digit, or a date in the future for an actual', async () => {
    expect(await readStatusMail(null, mail('Container MSKU1234566 was discharged on 12 Nov 2026.'), NOW)).toMatchObject({ via: 'none', noReference: true, why: expect.stringMatching(/ISO 6346/) });
    expect(await readStatusMail(null, mail('Container MSKU1234565 was discharged on 28 Nov 2026.'), NOW)).toMatchObject({ noReference: true, why: expect.stringMatching(/future/) });
    expect(await readStatusMail(null, mail('Container MSKU1234565 was discharged on 12 Nov 2026.'), NOW)).toMatchObject({ via: 'rules' });
  });
});
