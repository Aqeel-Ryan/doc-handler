import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { classifyHeuristic } from '../src/extract/classify.ts';
import { PdfTextLayerOcr } from '@marsa/platform';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ocr = new PdfTextLayerOcr();

// Expected type by file-name stem, both corpora. null = recognised as outside the Qatar v1 set. A shipper's letter of instruction is read as a shipping instruction.
const EXPECTED: Record<string, string | null> = {
  quotation: 'quotation', booking_confirmation: 'booking_confirmation', commercial_invoice: 'commercial_invoice',
  shipping_instruction: 'shipping_instruction', packing_list: 'packing_list', cfs_cargo_receipt: 'cfs_cargo_receipt',
  draft_bill_of_lading: 'draft_bill_of_lading', final_bill_of_lading: 'final_bill_of_lading',
  certificate_of_origin: 'certificate_of_origin', arrival_notice: 'arrival_notice', qatar_customs_declaration: 'customs_declaration',
  customs_declaration: 'customs_declaration', delivery_order: 'delivery_order', forwarder_invoice: 'forwarder_invoice',
  tax_invoice: 'forwarder_invoice', proof_of_delivery: 'proof_of_delivery', vgm_declaration: 'vgm_declaration',
  shippers_letter_of_instruction: 'shipping_instruction', dg_declaration: null,
};

// The corpora are local data, kept out of git (CI has none): without them this block is skipped.
const ARGUS = path.join(root, 'fixtures/corpora/argus/documents');
const SYNTHETIC = path.join(root, 'fixtures/corpora/synthetic/shipments');
const haveCorpora = fs.existsSync(ARGUS) && fs.existsSync(SYNTHETIC);
const files = !haveCorpora ? [] : [
  ...fs.readdirSync(ARGUS).map((f) => path.join(ARGUS, f)),
  ...fs.readdirSync(SYNTHETIC).flatMap((d) => fs.readdirSync(path.join(SYNTHETIC, d)).map((f) => path.join(SYNTHETIC, d, f))),
].filter((f) => f.endsWith('.pdf'));

describe.skipIf(!haveCorpora)('heuristic classification over both corpora', () => {
  it('covers all 127 documents', () => expect(files).toHaveLength(127));
  it.each(files.map((f) => [path.basename(f), f]))('%s', async (_name, file) => {
    const stem = path.basename(file, '.pdf').replace(/^(MRS-\d+_)?\d+_/, '');
    const layout = await ocr.extract(new Uint8Array(fs.readFileSync(file)), 'application/pdf');
    const c = classifyHeuristic(layout);
    expect(c.docType).toBe(EXPECTED[stem]);
    expect(c.confidence).toBeGreaterThanOrEqual(0.8);
  });
});

// ───────────────────────── two-step bill of lading (D-25) ─────────────────────────

import { billOfLadingCues, classifyDocument } from '../src/extract/classify.ts';
import type { LayoutDoc, LlmProvider } from '@marsa/kernel';

/** One text block per line, top to bottom. */
function layoutOf(lines: string[]): LayoutDoc {
  return {
    source: 'ocr', provider: 'test', pageCount: 1, needsOcr: false,
    pages: [{ page: 1, width: 1000, height: 1000, blocks: lines.map((text, i) => ({
      id: `b${i}`, page: 1, text, dir: 'ltr' as const, line: i,
      bbox: { x0: 0.05, y0: 0.01 + i * 0.02, x1: 0.6, y1: 0.02 + i * 0.02 },
    })) }],
  };
}
const BL_FORM = ['Shipper', 'Consignee', 'Notify party', 'Port of loading', 'Port of discharge', 'Ocean vessel', 'Place of receipt', 'Freight collect', 'B/L No. ABC123'];
const llmSays = (candidates: Array<[string, 'certain' | 'likely' | 'unsure']>): LlmProvider => ({
  id: 'fake',
  structure: async () => { throw new Error('not used'); },
  classify: async () => ({
    status: 'ok',
    output: { docType: candidates[0]?.[0] ?? null, confidence: candidates[0]?.[1] ?? 'unsure', candidates: candidates.map(([docType, confidence]) => ({ docType, confidence })), cues: ['BILL OF LADING'] },
    meta: { provider: 'fake', model: 'fake', promptVersion: 't', repairAttempted: false },
  }),
});
const decide = (layout: LayoutDoc, llm: LlmProvider) => classifyDocument({ llm }, layout, classifyHeuristic(layout), (fn) => fn());

describe('bill of lading: family first, then draft vs final from the markings', () => {
  it('a DRAFT marking decides draft even with final-looking cues', () => {
    const c = billOfLadingCues(layoutOf(['DRAFT', 'BILL OF LADING', ...BL_FORM, 'SHIPPED ON BOARD 17/01/2026', 'AS CARRIER']));
    expect(c).toMatchObject({ familyConfidence: 0.95, subtype: 'draft_bill_of_lading' });
  });

  it('two final cues and no DRAFT marking decide final', () => {
    const c = billOfLadingCues(layoutOf(['BILL OF LADING', ...BL_FORM, 'ON BOARD: AUG.14.2023', 'Number of original B(s)/L THREE/3']));
    expect(c.subtype).toBe('final_bill_of_lading');
    expect(c.finalCues).toHaveLength(2);
  });

  it('reads final cues through OCR noise: glued dates, "cnBoard", "signed on behalf of the carrier"', () => {
    const c = billOfLadingCues(layoutOf(['BILL OF LADING', ...BL_FORM, 'SHIPPED ON BOARD17/01/2026', 'Signed on behalf of the Carrier']));
    expect(c.subtype).toBe('final_bill_of_lading');
    expect(billOfLadingCues(layoutOf(['BILL OF LADING', 'Shipped cnBoard:04-Junio-2021'])).finalCues).toEqual(['on-board date 04-JUNIO-2021']);
  });

  it('reads the B/L form and an OCR-mangled title as the family', () => {
    expect(billOfLadingCues(layoutOf(['BILLOFLANDING', ...BL_FORM])).familyConfidence).toBe(0.95);
    expect(billOfLadingCues(layoutOf(['AOF CARGO LOGISTICS', ...BL_FORM, 'One of these Multimodal Transport Bills of Lading must be surrendered'])).familyConfidence).toBe(0.85);
    expect(billOfLadingCues(layoutOf(['COMMERCIAL INVOICE', ...BL_FORM, 'B/L No. ABC123'])).familyConfidence).toBe(0);
  });

  it('family certain, member undecided -> extract under the family, no triage', async () => {
    const layout = layoutOf(['NON-NEGOTIABLE', 'BILL OF LADING', ...BL_FORM]);
    const d = await decide(layout, llmSays([]));
    expect(d).toMatchObject({ outcome: 'family', family: 'bill_of_lading', docType: null });
    expect(d.report.billOfLading?.draftCues).toEqual(['NON-NEGOTIABLE marking']);
  });

  it('the model ranking final then draft makes the family certain; cues still decide the member', async () => {
    const layout = layoutOf(['AOF CARGO', 'Shipper', 'Consignee']); // no title, thin form: cues give no family
    const d = await decide(layout, llmSays([['final_bill_of_lading', 'likely'], ['draft_bill_of_lading', 'unsure']]));
    expect(d).toMatchObject({ outcome: 'family', family: 'bill_of_lading' });
    expect(d.report.candidates.map((c) => [c.docType, c.confidence])).toEqual([['final_bill_of_lading', 0.7], ['draft_bill_of_lading', 0.3]]);
  });

  it('everything else keeps the 0.80 threshold', async () => {
    const layout = layoutOf(['ACME TRADING', 'Total amount']);
    expect(await decide(layout, llmSays([['commercial_invoice', 'likely'], ['packing_list', 'unsure']]))).toMatchObject({ outcome: 'triage', docType: 'commercial_invoice', confidence: 0.7 });
    expect(await decide(layout, llmSays([['commercial_invoice', 'certain']]))).toMatchObject({ outcome: 'type', docType: 'commercial_invoice', confidence: 0.9 });
    // a B/L candidate alone at "likely", second candidate not a B/L: family 0.7 < 0.80 -> triage
    expect(await decide(layout, llmSays([['final_bill_of_lading', 'likely'], ['commercial_invoice', 'unsure']]))).toMatchObject({ outcome: 'triage' });
  });
});

describe('Phase 3 document types are recognised by their title', () => {
  const type = (title: string) => classifyHeuristic(layoutOf([title, 'Shipper', 'Consignee'])).docType;
  it.each([
    ['CMR CONSIGNMENT NOTE', 'cmr'], ['INTERNATIONAL CONSIGNMENT NOTE (CMR)', 'cmr'], ['AIR WAYBILL', 'air_waybill'], ['MASTER AIR WAYBILL', 'air_waybill'],
    ['SEA WAYBILL', 'sea_waybill'], ['OCEAN WAYBILL', 'sea_waybill'], ['DANGEROUS GOODS DECLARATION', 'dg_declaration'], ['DG DECLARATION', 'dg_declaration'],
    ["SHIPPER'S DECLARATION FOR DANGEROUS GOODS", 'dg_declaration'], ['PHYTOSANITARY CERTIFICATE', 'phytosanitary_certificate'],
    ['HEALTH CERTIFICATE', 'health_certificate'], ['VETERINARY HEALTH CERTIFICATE', 'health_certificate'],
  ])('%s is %s', (title, expected) => expect(type(title)).toBe(expected));
  it('a sea waybill is not read as a bill of lading, and body text is not a title', () => {
    expect(type('SEA WAYBILL')).not.toBe('final_bill_of_lading');
    expect(classifyHeuristic(layoutOf(['COMMERCIAL INVOICE', 'Attached: air waybill and health certificate'])).docType).toBe('commercial_invoice');
  });
});

describe('supplier invoices are recognised by their title, and a plain invoice stays the forwarder\'s', () => {
  const type = (title: string) => classifyHeuristic(layoutOf([title, 'Invoice No', 'Your ref'])).docType;
  it.each([
    ['FREIGHT INVOICE', 'supplier_invoice'], ['OCEAN FREIGHT INVOICE', 'supplier_invoice'], ['TERMINAL INVOICE', 'supplier_invoice'], ['TERMINAL HANDLING INVOICE', 'supplier_invoice'],
    ['HAULAGE INVOICE', 'supplier_invoice'], ['TRUCKING INVOICE', 'supplier_invoice'], ['WAREHOUSE TAX INVOICE', 'supplier_invoice'], ['SUPPLIER INVOICE', 'supplier_invoice'],
    // OCR often drops the spaces
    ['TERMINALINVOICE', 'supplier_invoice'], ['HAULAGEINVOICE', 'supplier_invoice'], ['FREIGHTINVOICE', 'supplier_invoice'],
    // a clearing agent's own title (a bare "TAX INVOICE" cannot be told from the forwarder's: known issue in docs/guides/supplier-invoice-checks.md)
    ['CUSTOMS CLEARANCE TAX INVOICE', 'supplier_invoice'], ['CLEARANCE INVOICE', 'supplier_invoice'], ['CUSTOMS BROKERAGE INVOICE', 'supplier_invoice'], ['CUSTOMSCLEARANCE TAX INVOICE', 'supplier_invoice'],
    ['INVOICE', 'forwarder_invoice'], ['TAX INVOICE', 'forwarder_invoice'], ['COMMERCIAL INVOICE', 'commercial_invoice'],
  ])('%s is %s', (title, expected) => expect(type(title)).toBe(expected));
  it('body text that mentions a freight invoice is not a title', () => {
    expect(classifyHeuristic(layoutOf(['COMMERCIAL INVOICE', 'Freight invoice to follow'])).docType).toBe('commercial_invoice');
  });
});
