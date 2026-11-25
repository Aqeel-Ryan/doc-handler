import { describe, expect, it } from 'vitest';
import { cleanTrackingNumber, trackAndTraceUrl } from '../lib/track-link';

describe('the link to TrackandTrace.com', () => {
  it('sends only the number when the carrier is to be detected', () => {
    expect(trackAndTraceUrl('MSKU1234565')).toBe('https://trackandtrace.com/track.html?track=MSKU1234565');
  });
  it('names the kind when it is known', () => {
    expect(trackAndTraceUrl('176-12345675', 'aircargo')).toBe('https://trackandtrace.com/track.html?track=176-12345675&carrier=aircargo&autodetect=true');
    expect(trackAndTraceUrl('MSKU1234565', 'container')).toContain('carrier=container');
  });
  it('removes the spaces people type in a number', () => {
    expect(cleanTrackingNumber(' msku 123456 5 ')).toBe('msku1234565');
  });
  it('refuses anything that is not a plausible number, so nothing odd is sent out', () => {
    for (const bad of ['', 'abc', 'https://evil.example/x', 'a b/../../c', 'x'.repeat(41), '<script>', null, undefined]) expect(trackAndTraceUrl(bad as string)).toBeNull();
  });
});

import { carrierTrackUrl, trackDestination } from '../lib/track-link';
describe('the shipping line\'s own page', () => {
  it('a container number names its line: MSCU goes to MSC, MAEU to Maersk, HLCU to Hapag-Lloyd', () => {
    expect(carrierTrackUrl('MSCU1234567')).toBe('https://www.msc.com/en/track-a-shipment?trackingNumber=MSCU1234567');
    expect(carrierTrackUrl('maeu 7654321')).toBe('https://www.maersk.com/tracking/MAEU7654321');
    expect(carrierTrackUrl('HLCU1111111')).toMatch(/^https:\/\/www\.hapag-lloyd\.com\//);
  });
  it('a B/L that starts with the line\'s letters goes there too; an unknown prefix does not guess', () => {
    expect(carrierTrackUrl('MEDUXY123456')).toMatch(/msc\.com/);
    expect(carrierTrackUrl('ABCD1234567')).toBeNull();
    expect(carrierTrackUrl('12345678')).toBeNull();
  });
  it('Track goes to the line when it can, to TrackandTrace.com when it cannot, and air cargo always to TrackandTrace.com', () => {
    expect(trackDestination('MSCU1234567')?.via).toBe('carrier');
    expect(trackDestination('ABCD1234567')?.via).toBe('trackandtrace');
    expect(trackDestination('MSCU1234567', 'aircargo')?.via).toBe('trackandtrace');
    expect(trackDestination('??')).toBeNull();
  });
});
