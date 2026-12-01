/**
 * The QR code on a Saudi e-invoice (ZATCA): a base64 string of TLV records, tag (1 byte), length (1 byte), value (UTF-8).
 *   1 seller name, 2 seller VAT registration number, 3 timestamp, 4 invoice total with VAT, 5 VAT total; later tags (6 to 9: the invoice hash, the signature, the public key and its stamp) are kept as they are.
 * This is an adapter for one country's format: nothing else in the engine knows it. It decodes what is there and says what is wrong; it never makes up a field.
 */
export interface ZatcaQr {
  seller: string | null; vatNo: string | null; timestamp: string | null; total: number | null; vat: number | null;
  /** tags above 5, by number, as text (hex for binary values) */
  extra: Record<number, string>;
}
/** The country this e-invoice format belongs to (the adapter's own: the engine does not name it). */
export const ZATCA_COUNTRY = 'SA';
export class ZatcaQrError extends Error {}

export function decodeZatcaQr(payload: string): ZatcaQr {
  const text = payload.trim().replace(/\s+/g, '');
  if (!text || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new ZatcaQrError('The QR text is not base64.');
  const bytes = Buffer.from(text, 'base64');
  if (!bytes.length) throw new ZatcaQrError('The QR text is empty.');
  const tags = new Map<number, Buffer>();
  for (let i = 0; i < bytes.length;) {
    const tag = bytes[i]!, len = bytes[i + 1];
    if (len === undefined || i + 2 + len > bytes.length) throw new ZatcaQrError(`Tag ${tag} runs past the end of the QR data.`);
    if (tags.has(tag)) throw new ZatcaQrError(`Tag ${tag} appears twice.`);
    tags.set(tag, bytes.subarray(i + 2, i + 2 + len));
    i += 2 + len;
  }
  const s = (n: number) => (tags.has(n) ? tags.get(n)!.toString('utf8') : null);
  const num = (n: number) => { const v = s(n); if (v == null) return null; const x = Number(v.replace(/,/g, '')); return Number.isFinite(x) ? x : null; };
  const extra: Record<number, string> = {};
  for (const [t, v] of tags) if (t > 5) extra[t] = /^[\x20-\x7e]*$/.test(v.toString('latin1')) && t !== 6 ? v.toString('utf8') : v.toString('hex');
  return { seller: s(1), vatNo: s(2), timestamp: s(3), total: num(4), vat: num(5), extra };
}

/** Builds the base64 TLV (for tests and for a document MARSA makes itself). */
export function encodeZatcaQr(f: { seller: string; vatNo: string; timestamp: string; total: number | string; vat: number | string; extra?: Record<number, Buffer | string> }): string {
  const rec = (tag: number, v: Buffer | string) => { const b = Buffer.isBuffer(v) ? v : Buffer.from(String(v), 'utf8'); if (b.length > 255) throw new ZatcaQrError('A value is too long for one TLV record.'); return Buffer.concat([Buffer.from([tag, b.length]), b]); };
  return Buffer.concat([rec(1, f.seller), rec(2, f.vatNo), rec(3, f.timestamp), rec(4, String(f.total)), rec(5, String(f.vat)), ...Object.entries(f.extra ?? {}).map(([t, v]) => rec(Number(t), v))]).toString('base64');
}
