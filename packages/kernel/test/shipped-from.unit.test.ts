import { describe, expect, it } from 'vitest';
import { airportCountry, countryInText, shippedFrom, travelModeOf } from '../src/index.ts';

describe('where cargo was shipped directly from', () => {
  it('the way it travelled follows the job mode', () => {
    expect(['FCL', 'LCL', null, undefined].map(travelModeOf)).toEqual(['sea', 'sea', 'sea', 'sea']);
    expect(travelModeOf('AIR')).toBe('air');
    expect(['FTL', 'LTL', 'ltl'].map(travelModeOf)).toEqual(['road', 'road', 'road']);
  });
  it('sea: the port of loading, only as a UN/LOCODE', () => {
    expect(shippedFrom({ mode: 'FCL', portOfLoading: 'AEJEA' })).toMatchObject({ country: 'AE', mode: 'sea', missing: null });
    expect(shippedFrom({ mode: 'FCL', portOfLoading: 'Jebel Ali' })).toMatchObject({ country: null, missing: expect.stringMatching(/UN\/LOCODE/) });
  });
  it('air: an IATA code, a UN/LOCODE or a country in the text; an airport MARSA does not know is not guessed', () => {
    expect(['DXB', 'dxb', 'Dubai Intl (DXB)', 'AEDXB', 'Riyadh, Saudi Arabia', 'JFK'].map(airportCountry)).toEqual(['AE', 'AE', 'AE', 'AE', 'SA', 'US']);
    expect(airportCountry('Somewhere airstrip')).toBeNull();
    expect(airportCountry('')).toBeNull();
    expect(shippedFrom({ mode: 'AIR', airportOfDeparture: 'JFK' })).toMatchObject({ country: 'US', basis: 'the airport of departure (JFK)' });
    expect(shippedFrom({ mode: 'AIR' }).missing).toMatch(/no air waybill/);
  });
  it('road: the country named where the goods were taken over', () => {
    expect(['Dubai, United Arab Emirates', 'Istanbul, Turkey', 'Riyadh, SA', 'Doha - Qatar', 'Nowhere', ''].map(countryInText)).toEqual(['AE', 'TR', 'SA', 'QA', null, null]);
    expect(shippedFrom({ mode: 'FTL', cmrPlaceTakenOver: 'Istanbul, Turkey' })).toMatchObject({ country: 'TR', mode: 'road' });
    expect(shippedFrom({ mode: 'LTL' }).missing).toMatch(/no CMR/);
  });
});
