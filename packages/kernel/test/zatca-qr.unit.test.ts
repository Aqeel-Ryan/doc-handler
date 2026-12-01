import { describe, expect, it } from 'vitest';
import { decodeZatcaQr, encodeZatcaQr, ZatcaQrError } from '../src/index.ts';

describe('the Saudi e-invoice QR', () => {
  const good = { seller: 'Gulf Port Services Co', vatNo: '300012345600003', timestamp: '2026-11-20T10:15:30Z', total: '1150.00', vat: '150.00' };
  it('decodes the five tags, UTF-8 (Arabic names too)', () => {
    expect(decodeZatcaQr(encodeZatcaQr(good))).toEqual({ seller: 'Gulf Port Services Co', vatNo: '300012345600003', timestamp: '2026-11-20T10:15:30Z', total: 1150, vat: 150, extra: {} });
    expect(decodeZatcaQr(encodeZatcaQr({ ...good, seller: 'شركة الخليج لخدمات الموانئ' })).seller).toBe('شركة الخليج لخدمات الموانئ');
  });
  it('keeps the later tags: text as text, the binary ones as hex', () => {
    const q = decodeZatcaQr(encodeZatcaQr({ ...good, extra: { 6: Buffer.from([1, 2, 255]), 7: 'MEUCIQ', 8: Buffer.from([0xde, 0xad]) } }));
    expect(q.extra).toEqual({ 6: '0102ff', 7: 'MEUCIQ', 8: 'dead' });
  });
  it('refuses what is not a QR of this kind: not base64, empty, a record past the end, a tag twice', () => {
    for (const bad of ['', 'not base64!', Buffer.from([1, 9, 65]).toString('base64'), Buffer.from([1, 1, 65, 1, 1, 66]).toString('base64')]) expect(() => decodeZatcaQr(bad), bad).toThrow(ZatcaQrError);
  });
  it('a field that is missing or not a number is null, never invented', () => {
    const only = Buffer.from([1, 3, 65, 66, 67]).toString('base64');
    expect(decodeZatcaQr(only)).toMatchObject({ seller: 'ABC', vatNo: null, total: null, vat: null });
    expect(decodeZatcaQr(encodeZatcaQr({ ...good, total: 'many' })).total).toBeNull();
  });
});
