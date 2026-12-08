import { describe, expect, it } from 'vitest';
import { cargoBody, checkBody, initialAnswers, noCargoAnswers, openCargoChecks, tempFigure } from '../lib/check';

// Round 5.0: the dangerous-goods and temperature answers of "Check the request" go in the one request only when the person gave them, and only for a check that is open.
describe('the cargo answers of Check the request (round 5.0)', () => {
  const both = { dg: true, reefer: true };
  it('nothing starts answered: no cargo key at all', () => {
    expect(cargoBody(noCargoAnswers(), both)).toBeNull();
    expect(checkBody(initialAnswers('X', null), { image: null, start: false, needContact: false, cargoOpen: both })).toEqual({});
  });
  it('the open checks come from the stored flags', () => {
    expect(openCargoChecks([{ kind: 'check_reefer' }, { kind: 'out_of_gauge' }])).toEqual({ dg: false, reefer: true });
    expect(openCargoChecks(undefined)).toEqual({ dg: false, reefer: false });
  });
  it('yes / no, a reefer with its figures (a comma is a point; an empty box is no figure), and nothing for a check that is not open', () => {
    expect(cargoBody({ ...noCargoAnswers(), dg: 'no', reefer: 'yes', min: '2,5', max: '', unit: 'C' }, both)).toEqual({ dangerousGoods: false, reefer: { yes: true, min: 2.5, max: null, unit: 'C' } });
    expect(cargoBody({ ...noCargoAnswers(), dg: 'yes', reefer: 'no' }, { dg: false, reefer: true })).toEqual({ reefer: { yes: false } });
    expect(tempFigure('-18')).toBe(-18);
    expect(tempFigure('cold')).toBeUndefined();
    expect(tempFigure(' ')).toBeNull();
  });
});
