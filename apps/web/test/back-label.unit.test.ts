import { describe, expect, it } from 'vitest';
import { backLabel, safeFrom } from '../lib/words';

const SID = '0b6a2c1e-5f4d-4c3b-9a8e-7d6c5b4a3f21';
const here = { id: SID, reference: 'QA-2611-0042' };

describe('backLabel names where a review returns to', () => {
  it('names the top-level pages', () => {
    expect(backLabel('/today', here)).toBe('Today');
    expect(backLabel('/review', here)).toBe('Review');
    expect(backLabel(`/review?shipment=${SID}`, here)).toBe('Review');
    expect(backLabel('/shipments', here)).toBe('All shipments');
  });

  it('names the shipment of the document on screen by its reference', () => {
    expect(backLabel(`/shipments/${SID}`, here)).toBe('QA-2611-0042');
    expect(backLabel(`/shipments/${SID}?tab=documents#draft-1`, here)).toBe('QA-2611-0042');
  });

  it('falls back to a plain word when the reference is not known or is another shipment', () => {
    expect(backLabel(`/shipments/${SID}`)).toBe('the shipment');
    expect(backLabel('/shipments/11111111-2222-3333-4444-555555555555', here)).toBe('the shipment');
  });

  it('treats a missing origin as Review and anything else as Back', () => {
    expect(backLabel(undefined)).toBe('Review');
    expect(backLabel('/alerts')).toBe('Back');
  });
});

describe('safeFrom keeps Back on this site', () => {
  it('keeps a local path', () => {
    expect(safeFrom('/today')).toBe('/today');
    expect(safeFrom(`/review?shipment=${SID}`)).toBe(`/review?shipment=${SID}`);
  });

  it('replaces anything off-site with the fallback', () => {
    expect(safeFrom('//evil.example/x', '/shipments')).toBe('/shipments');
    expect(safeFrom('https://evil.example/x', '/shipments')).toBe('/shipments');
    expect(safeFrom(undefined)).toBe('/review');
  });
});
