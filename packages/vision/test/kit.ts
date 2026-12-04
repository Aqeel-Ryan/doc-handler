import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { JsonReader, JsonTask } from '@spot/kernel';
import { BLANK_MODEL_QUOTE } from '@spot/sourcing/quote';
import type { VisionQuote } from '../src/index.ts';

export const jpeg = (n = 1): Uint8Array => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, 1, 2, 3, 4, 5, 6, 7, 8]);
export const png = (n = 1): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, 1, 2, 3]);
export async function pdfOf(pages: number, text?: string): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) { const p = d.addPage(); if (text) p.drawText(`${text} ${'rate line USD 1850 per 40HC. '.repeat(3)}`, { x: 20, y: 700, size: 10, font: f }); }
  return new Uint8Array(await d.save());
}
export const att = (filename: string, bytes: Uint8Array, mime = '') => ({ filename, mime, bytes });

/** A model answer for a rate sheet: every transcribed sentence is copied, as the instructions ask. */
export const cell = (row_origin: string, row_destination: string, row_equipment: string, unit_amount: number, o: Record<string, unknown> = {}) => ({ currency: '', unit_amount, unit: 'none', unit_said: row_equipment, label: `${row_origin}-${row_destination} ${row_equipment}`, evidence: `${row_destination} ${unit_amount.toLocaleString('en-US')}`, row_origin, row_destination, row_equipment, header_evidence: `Ocean freight USD per container | ${row_equipment}`, ...o });
export const sheet = (o: Record<string, unknown> = {}): VisionQuote => ({
  ...BLANK_MODEL_QUOTE, legible: true, legibility_note: '', outcome: 'quote', currency: 'USD', unit_amount: 1850, unit: 'per_container', unit_said: '40HC',
  price_evidence: 'Shanghai to Hamad 40HC USD 1850 per container', transit_days: 28, transit_evidence: 'Transit 28 days', confidence: 'certain', ...o,
} as VisionQuote);

export interface FakeReader extends JsonReader { tasks: JsonTask[] }
export function fakeReader(answer: unknown | (() => unknown)): FakeReader {
  const r: FakeReader = { id: 'fake', tasks: [], failures: 0, async readJson(t) { r.tasks.push(t); return typeof answer === 'function' ? (answer as () => unknown)() : answer; } };
  return r;
}
export const ctx = (o: Record<string, unknown> = {}) => ({ reader: null, today: new Date('2026-11-12T08:00:00Z'), lane: { mode: 'FCL' as const, equipment: { container_type: '40HC', count: 2 } }, incoterm: 'FOB', cargo: { weightKg: 24000, volumeCbm: 30 }, ...o });

/** A model answer for a customer's enquiry in a picture: every value comes with the sentence it was transcribed from. */
export const LINE = 'Please quote 2 x 40HC tiles from Shanghai to Jebel Ali FOB, ready 2026-12-20, 24000 kg';
export function enquiryAnswer(o: Record<string, unknown> = {}): Record<string, unknown> {
  const f = (name: string, value: unknown, evidence = LINE) => ({ [name]: value, [`${name}_evidence`]: evidence, [`${name}_file`]: 1 });
  const none = (name: string, value: unknown = '') => ({ [name]: value, [`${name}_evidence`]: '', [`${name}_file`]: 0 });
  return {
    legible: true, legibility_note: '', is_enquiry: true,
    ...f('mode', 'FCL'), ...f('origin', 'Shanghai'), ...f('destination', 'Jebel Ali'), ...f('container_type', '40HC'), ...f('container_count', 2), ...none('trucks', 0), ...none('pallets', 0),
    ...f('goods', 'tiles'), ...f('weight_kg', 24000), ...none('volume_cbm', 0), ...f('incoterm', 'FOB'), ...f('ready_date', '2026-12-20'), ...none('needed_by'),
    ...none('dangerous_goods', false), ...none('reefer', false), ...none('consignee'), ...none('shipper'), ...none('notify'), ...f('customer_name', 'Gulf Tiles LLC', 'Gulf Tiles LLC, Dubai'), ...none('reference'),
    ...o,
  };
}
