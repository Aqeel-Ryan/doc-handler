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

import { carrierTrackUrl, detectCarrierUrl, safeCarrierUrl, trackDestination, trackTarget } from '../lib/track-link';
describe('the shipping line\'s own page', () => {
  it('a container number names its line: MSCU goes to MSC, MAEU to Maersk, HLCU to Hapag-Lloyd', () => {
    expect(carrierTrackUrl('MSCU1234567')).toBe('https://www.msc.com/en/track-a-shipment?params=dHJhY2tpbmdOdW1iZXI9TVNDVTEyMzQ1NjcmdHJhY2tpbmdNb2RlPTA=');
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

const answer = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;
describe('the carrier link found by TrackandTrace.com\'s detection', () => {
  it('takes the carrier\'s own address from the answer, and the person goes there directly', async () => {
    const f = answer({ success: true, data: { carrier: 'MSK', url: 'https://www.maersk.com/tracking/MSKU1234565', method: 'GET' } });
    expect(await detectCarrierUrl('MSKU1234565', f)).toBe('https://www.maersk.com/tracking/MSKU1234565');
    expect(await trackTarget('MSKU1234565', 'auto', f)).toEqual({ url: 'https://www.maersk.com/tracking/MSKU1234565', via: 'carrier' });
  });
  it('nothing found, down, slow or changed: it falls back (the line from the letters, else TrackandTrace.com)', async () => {
    expect(await trackTarget('MSCU1234567', 'auto', answer({ success: false }))).toMatchObject({ via: 'carrier' });
    expect(await trackTarget('ABCD1234565', 'auto', answer({ success: false }))).toMatchObject({ via: 'trackandtrace' });
    expect(await trackTarget('ABCD1234565', 'auto', (async () => { throw new Error('down'); }) as unknown as typeof fetch)).toMatchObject({ via: 'trackandtrace' });
    expect(await trackTarget('ABCD1234565', 'auto', answer({}, false))).toMatchObject({ via: 'trackandtrace' });
  });
  it('follows only a plain https website: no other scheme, no address of a machine, no form-post carrier', async () => {
    for (const bad of ['http://x.example/a', 'javascript:alert(1)', 'https://127.0.0.1/a', 'https://localhost/a', 'https://user:pw@x.example/a', 'https://intranet/a', 42, null]) expect(safeCarrierUrl(bad)).toBeNull();
    expect(safeCarrierUrl('https://www.hapag-lloyd.com/x?y=1')).toBe('https://www.hapag-lloyd.com/x?y=1');
    expect(await detectCarrierUrl('MSKU1234565', answer({ success: true, data: { url: 'https://carrier.example/t', method: 'POST' } }))).toBeNull();
  });
  it('a number that is not plausible never leaves MARSA', async () => {
    let called = false;
    expect(await trackTarget('https://evil.example', 'auto', (async () => { called = true; return { ok: true, json: async () => ({}) }; }) as unknown as typeof fetch)).toBeNull();
    expect(called).toBe(false);
  });
});
