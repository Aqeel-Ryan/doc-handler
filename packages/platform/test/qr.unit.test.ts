import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodeZatcaQr } from '@marsa/kernel';
import { decodeQr } from '../src/ocr/qr.ts';

/** The QR printed on a page is decoded from the page image by code (jsQR): from a phone photo taken at an angle, from a PDF, and nothing is found where there is none. Made-up documents (fixtures/supplier-invoice-qr). */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const bytes = (...p: string[]) => new Uint8Array(fs.readFileSync(path.join(root, ...p)));

describe('decodeQr', () => {
  it('reads the Saudi e-invoice QR from a photo of the page taken at an angle, unevenly lit and blurred', async () => {
    const r = await decodeQr(bytes('fixtures/supplier-invoice-qr/SIN-201_supplier_invoice.scan-photo.png'), 'image/png');
    expect(r).toMatchObject({ page: 1 });
    expect(decodeZatcaQr(r!.text)).toMatchObject({ seller: 'GULF CLEARANCE SERVICES CO', vatNo: '300000000000003', total: 1300, vat: 150 });
  });
  it('reads it from a PDF page, whatever the code says (this one disagrees with the printed total, and the decoder does not judge)', async () => {
    const r = await decodeQr(bytes('fixtures/supplier-invoice-qr/SIN-204_supplier_invoice.pdf'), 'application/pdf');
    expect(decodeZatcaQr(r!.text)).toMatchObject({ total: 1400 });
  });
  it('finds nothing on a page with no QR, in a PDF or a picture, and nothing in what is not an image or a PDF', async () => {
    expect(await decodeQr(bytes('fixtures/supplier-invoice-qr/SIN-202_supplier_invoice.pdf'), 'application/pdf')).toBeNull();
    expect(await decodeQr(bytes('test-corpus-parity/documents/SIN-108_supplier_invoice.scan-skew.png'), 'image/png')).toBeNull();
    expect(await decodeQr(new Uint8Array([1, 2, 3]), 'application/octet-stream')).toBeNull();
    expect(await decodeQr(new Uint8Array([1, 2, 3]), 'image/png')).toBeNull(); // a broken picture is skipped, not thrown
  });
});
