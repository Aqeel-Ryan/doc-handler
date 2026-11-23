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
