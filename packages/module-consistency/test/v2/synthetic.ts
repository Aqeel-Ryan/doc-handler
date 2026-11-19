import { iso6346CheckDigit, type DocType, type LayoutBlock, type LayoutDoc, type LlmFieldValue, type LlmStructuredOutput } from '@marsa/kernel';
import { GROUPS_V2, SCALARS_V2, FIELD_CATALOGUE, shownPaths, type FieldDef } from '@marsa/kernel';

/**
 * Synthetic documents for the v2 tests. Every company, vessel and number is made up (see fixtures/synthetic-v2/README.md).
 * A DocStub is the model's expected response written by hand: scalar values and group items as the document prints them.
 * `layoutOf` builds the text blocks such a document would give the model; `outputOf` turns the stub into the structured
 * output the model is expected to return (each value citing the block that holds it).
 */
export interface DocStub { name: string; docType: DocType; scalars?: Record<string, string | string[]>; groups?: Record<string, Array<Record<string, string>>> }

/** A container number with a correct ISO 6346 check digit (or a deliberately wrong one). */
export const container = (owner: string, serial: string, wrong = false): string => {
  const d = iso6346CheckDigit(`${owner}${serial}`)!;
  return `${owner}${serial}${wrong ? (d + 1) % 10 : d}`;
};
export const C1 = container('MSKU', '123456');
export const C2 = container('MSKU', '234567');
export const C3 = container('TGHU', '345678');
export const C3_BAD = container('TGHU', '345678', true);

const SHIPPER = 'NOVA GEAR TRADING CO LTD';
const CONSIGNEE = 'QATAR SAMPLE IMPORTS WLL';

const LINES = (over: Record<number, Record<string, string>> = {}, drop: string[] = []) => [
  { line_no: '1', description: 'BRAKE PAD SET', hs_code: '8708.30', quantity: '100', unit: 'SETS', unit_price: '50.00', amount: '5,000.00', gross_weight_kg: '120 KGS', net_weight_kg: '110 KGS', marks: 'NG-BP-01' },
  { line_no: '2', description: 'OIL FILTER', hs_code: '8421.23', quantity: '200', unit: 'PCS', unit_price: '12.00', amount: '2,400.00', gross_weight_kg: '80 KGS', net_weight_kg: '72 KGS', marks: 'NG-OF-02' },
  { line_no: '3', description: 'ALLOY WHEEL 17IN', hs_code: '8708.70', quantity: '40', unit: 'PCS', unit_price: '200.00', amount: '8,000.00', gross_weight_kg: '400 KGS', net_weight_kg: '380 KGS', marks: 'NG-AW-03' },
].map((l, i) => Object.fromEntries(Object.entries({ ...l, ...(over[i + 1] ?? {}) }).filter(([k]) => !drop.includes(k)))) as Array<Record<string, string>>;

const PACK = (over: Record<number, Record<string, string>> = {}) => [
  { line_no: '1', description: 'BRAKE PAD SET', hs_code: '8708.30', quantity: '100', unit: 'SETS', packages: '10 CARTONS', gross_weight_kg: '120 KGS', net_weight_kg: '110 KGS' },
  { line_no: '2', description: 'OIL FILTER', hs_code: '8421.23', quantity: '200', unit: 'PCS', packages: '10 CARTONS', gross_weight_kg: '80 KGS', net_weight_kg: '72 KGS' },
  { line_no: '3', description: 'ALLOY WHEEL 17IN', hs_code: '8708.70', quantity: '40', unit: 'PCS', packages: '30 CARTONS', gross_weight_kg: '400 KGS', net_weight_kg: '380 KGS' },
].map((l, i) => ({ ...l, ...(over[i + 1] ?? {}) })) as Array<Record<string, string>>;

export const invoice: DocStub = {
  name: 'INV-SYN-001', docType: 'commercial_invoice',
  scalars: { 'refs.invoice_no': 'INV-SYN-001', 'dates.issue_date': '12-Sep-2026', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'commercial.currency': 'USD', 'commercial.total_amount': '15,400.00', 'cargo.gross_weight_kg': '600 KGS', 'cargo.package_count': '50 CARTONS', 'routing.pol': 'BUSAN' },
  groups: { 'commercial.lines': LINES() },
};
export const packing: DocStub = {
  name: 'PL-SYN-001', docType: 'packing_list',
  scalars: { 'refs.invoice_no': 'INV-SYN-001', 'parties.consignee_name': CONSIGNEE, 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS' },
  groups: { 'packing.lines': PACK(), 'cargo.containers': [
    { number: C1, seal: 'SL1001', packages: '20 CARTONS', weight_kg: '300 KGS' }, { number: C2, seal: 'SL1002', packages: '20 CARTONS', weight_kg: '200 KGS' }, { number: C3, seal: 'SL1003', packages: '10 CARTONS', weight_kg: '100 KGS' }] },
};
export const bill: DocStub = {
  name: 'HBL-SYN-9001', docType: 'final_bill_of_lading',
  scalars: { 'refs.bl_no': 'HBL-SYN-9001', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA441W', 'routing.pol': 'BUSAN', 'routing.pod': 'HAMAD PORT', 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS', 'cargo.goods_description': 'AUTO PARTS', 'dates.issue_date': '15-Sep-2026' },
  groups: { 'cargo.containers': [
    { number: C1, seal: 'SL1001', size_type: '40HC', packages: '20 CARTONS', weight_kg: '300 KGS' }, { number: C2, seal: 'SL1002', size_type: '40HC', packages: '20 CARTONS', weight_kg: '200 KGS' }, { number: C3, seal: 'SL1003', size_type: '20GP', packages: '10 CARTONS', weight_kg: '100 KGS' }] },
};
export const booking: DocStub = {
  name: 'BKG-SYN-77', docType: 'booking_confirmation',
  scalars: { 'refs.booking_no': 'BKG-SYN-77', 'parties.shipper_name': SHIPPER, 'routing.vessel': 'FEEDER ONE', 'routing.voyage': 'FD101', 'routing.pol': 'BUSAN', 'routing.pod': 'HAMAD PORT', 'routing.etd': '16-Sep-2026' },
  groups: { 'routing.legs': [
    { sequence: '1', vessel: 'FEEDER ONE', voyage: 'FD101', load_port: 'BUSAN', discharge_port: 'SINGAPORE', departure: '16-Sep-2026', arrival: '24-Sep-2026' },
    { sequence: '2', vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA441W', load_port: 'SINGAPORE', discharge_port: 'HAMAD PORT', departure: '27-Sep-2026', arrival: '10-Oct-2026' }] },
};
export const arrival: DocStub = {
  name: 'AN-SYN-5', docType: 'arrival_notice',
  scalars: { 'refs.bl_no': 'HBL-SYN-9001', 'parties.consignee_name': CONSIGNEE, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA441W', 'routing.pod': 'HAMAD PORT', 'routing.eta_pod': '10-Oct-2026', 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS' },
  groups: { 'cargo.containers': [
    { number: C1, packages: '20 CARTONS', weight_kg: '300 KGS' }, { number: C2, packages: '20 CARTONS', weight_kg: '200 KGS' }, { number: C3, packages: '10 CARTONS', weight_kg: '100 KGS' }] },
};
/** Packing list with a line that disagrees (qty, weight), lines that do not add up to the total, and one container number with a wrong check digit. */
export const packingBad: DocStub = {
  ...packing, name: 'PL-SYN-002',
  scalars: { ...packing.scalars, 'cargo.gross_weight_kg': '650 KGS' },
  groups: { 'packing.lines': PACK({ 1: { quantity: '90' }, 3: { gross_weight_kg: '410 KGS' } }), 'cargo.containers': [
    { number: C1, packages: '20 CARTONS', weight_kg: '300 KGS' }, { number: C2, packages: '20 CARTONS', weight_kg: '210 KGS' }, { number: C3_BAD, packages: '10 CARTONS', weight_kg: '100 KGS' }] },
};
/** Packing list without an expected field (no invoice number) and with its lines in another order and numbering. */
export const packingReordered: DocStub = {
  name: 'PL-SYN-003', docType: 'packing_list',
  scalars: { 'parties.consignee_name': CONSIGNEE, 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS' },
  groups: { 'packing.lines': [
    { line_no: '', description: 'ALLOY WHEEL 17IN', hs_code: '8708.70', quantity: '40', unit: 'PCS', packages: '30 CARTONS', gross_weight_kg: '400 KGS' },
    { line_no: '', description: 'BRAKE PAD SET', hs_code: '8708.30', quantity: '100', unit: 'SETS', packages: '10 CARTONS', gross_weight_kg: '120 KGS' },
    { line_no: '', description: 'OIL FILTER', hs_code: '8421.23', quantity: '200', unit: 'PCS', packages: '10 CARTONS', gross_weight_kg: '80 KGS' }] },
};
export const billWrongVoyage: DocStub = { ...bill, name: 'HBL-SYN-9002', scalars: { ...bill.scalars, 'routing.voyage': 'FA442W' } };
export const arrivalWrong: DocStub = {
  ...arrival, name: 'AN-SYN-6',
  scalars: { ...arrival.scalars, 'routing.vessel': 'NORTHERN SPIRIT', 'routing.pod': 'JEBEL ALI' },
  groups: { 'cargo.containers': [{ number: C1, packages: '20 CARTONS', weight_kg: '300 KGS' }, { number: C2, packages: '20 CARTONS', weight_kg: '260 KGS' }, { number: C3, packages: '10 CARTONS', weight_kg: '100 KGS' }] },
};

// ── builders ──
const def = (path: string): FieldDef => {
  const g = GROUPS_V2[path];
  if (g) return { kind: 'list', path, label: g.label, hint: '', item: g.fields };
  const s = SCALARS_V2[path];
  if (s) return { kind: 'scalar', path, type: s.type, label: s.label, hint: s.hint };
  return (FIELD_CATALOGUE as Record<string, FieldDef>)[path]!;
};

export function layoutAndOutput(stub: DocStub): { layout: LayoutDoc; output: LlmStructuredOutput } {
  const blocks: LayoutBlock[] = [];
  const cite = (value: string): LlmFieldValue => {
    if (value === '') return { value: '', block_ids: [], confidence: 'certain' } as unknown as LlmFieldValue;
    const id = `b${blocks.length + 1}`;
    blocks.push({ id, page: 1, text: value, dir: 'ltr', line: blocks.length, bbox: { x0: 0.1, y0: 0.05 + blocks.length * 0.01, x1: 0.5, y1: 0.06 + blocks.length * 0.01 } });
    return { value, block_ids: [id], confidence: 'certain' };
  };
  const output: LlmStructuredOutput = {};
  // the model returns every field of the schema: "" (or an empty list) for what the document does not print
  for (const path of shownPaths(stub.docType)) {
    const d = def(path);
    output[path] = d.kind === 'scalar' ? cite('') : ([] as never);
  }
  for (const [path, v] of Object.entries(stub.scalars ?? {})) {
    const d = def(path);
    output[path] = d.kind === 'list' ? (v as string[]).map(cite) : cite(v as string);
  }
  for (const [path, items] of Object.entries(stub.groups ?? {})) {
    const d = def(path);
    if (d.kind !== 'list' || typeof d.item === 'string') throw new Error(`${path} is not a record group`);
    output[path] = items.map((it) => Object.fromEntries(Object.keys(d.item as object).map((k) => [k, cite(it[k] ?? '')]))) as never;
  }
  return { layout: { source: 'text_layer', provider: 'synthetic', pageCount: 1, needsOcr: false, pages: [{ page: 1, width: 1, height: 1, blocks }] }, output };
}

// ── Phase 3 parity types (made up like the rest). Consistent with the invoice, packing list and bill of lading above, plus planted-error variants. ──
const CONTAINERS_SEALED = [
  { number: C1, seal: 'SL1001', size_type: '40HC', packages: '20 CARTONS', weight_kg: '300 KGS' },
  { number: C2, seal: 'SL1002', size_type: '40HC', packages: '20 CARTONS', weight_kg: '200 KGS' },
  { number: C3, seal: 'SL1003', size_type: '40HC', packages: '10 CARTONS', weight_kg: '100 KGS' },
];
export const seaWaybill: DocStub = {
  name: 'SWB-SYN-3001', docType: 'sea_waybill',
  scalars: { 'refs.bl_no': 'SWB-SYN-3001', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA441W', 'routing.pol': 'BUSAN', 'routing.pod': 'HAMAD PORT', 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS', 'cargo.goods_description': 'AUTO PARTS', 'dates.issue_date': '15-Sep-2026' },
  groups: { 'cargo.containers': CONTAINERS_SEALED },
};
/** A sea waybill whose consignee, gross weight and one seal differ from the bill of lading. */
export const seaWaybillBad: DocStub = {
  ...seaWaybill, name: 'SWB-SYN-3002',
  scalars: { ...seaWaybill.scalars, 'parties.consignee_name': 'DOHA SAMPLE TRADING WLL', 'cargo.gross_weight_kg': '640 KGS' },
  groups: { 'cargo.containers': [CONTAINERS_SEALED[0]!, { ...CONTAINERS_SEALED[1]!, seal: 'SL9999' }, CONTAINERS_SEALED[2]!] },
};
export const vgm: DocStub = {
  name: 'VGM-SYN-001', docType: 'vgm_declaration',
  scalars: { 'refs.booking_no': 'BKG-SYN-77', 'parties.shipper_name': SHIPPER, 'cargo.vgm_kg': '4,620 KGS', 'cargo.tare_kg': '3,900 KGS', 'cargo.gross_weight_kg': '600 KGS', 'cargo.vgm_method': 'METHOD 2', 'dates.issue_date': '14-Sep-2026' },
  groups: { 'cargo.containers': [{ number: C1, seal: 'SL1001' }, { number: C2, seal: 'SL1002' }, { number: C3, seal: 'SL1003' }] },
};
export const dgDeclaration: DocStub = {
  name: 'DGD-SYN-001', docType: 'dg_declaration',
  scalars: { 'refs.document_no': 'DGD-SYN-001', 'refs.booking_no': 'BKG-SYN-77', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA441W', 'routing.pol': 'BUSAN', 'routing.pod': 'HAMAD PORT', 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS', 'dates.issue_date': '14-Sep-2026' },
  groups: {
    'dg.items': [
      { un_number: 'UN1760', proper_shipping_name: 'CORROSIVE LIQUID, N.O.S. (SODIUM HYDROXIDE SOLUTION)', class: '8', packing_group: 'II', flash_point: '', packages: '30 CARTONS', quantity: '300 KGS' },
      { un_number: 'UN1993', proper_shipping_name: 'FLAMMABLE LIQUID, N.O.S. (ETHANOL SOLUTION)', class: '3', packing_group: 'III', flash_point: '23 °C c.c.', packages: '20 CARTONS', quantity: '200 KGS' },
    ],
    'cargo.containers': CONTAINERS_SEALED,
  },
};
/** A declaration with a UN number of three digits, a packing group of IV and a class of 12. */
export const dgDeclarationBad: DocStub = {
  ...dgDeclaration, name: 'DGD-SYN-002',
  groups: { 'dg.items': [{ un_number: 'UN176', proper_shipping_name: 'CORROSIVE LIQUID, N.O.S.', class: '12', packing_group: 'IV', flash_point: '', packages: '30 CARTONS', quantity: '300 KGS' }], 'cargo.containers': CONTAINERS_SEALED },
};
export const phyto: DocStub = {
  name: 'PHY-SYN-001', docType: 'phytosanitary_certificate',
  scalars: { 'refs.document_no': 'PHY-SYN-001', 'dates.issue_date': '10-Sep-2026', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'commercial.country_of_origin': 'REPUBLIC OF KOREA', 'cargo.goods_description': 'WOODEN PALLETS', 'cert.issuing_authority': 'SAMPLE PLANT QUARANTINE SERVICE', 'cert.valid_until': '10-Oct-2026', 'cert.treatment': 'HEAT TREATMENT 56 C 30 MIN', 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS' },
};
export const health: DocStub = {
  name: 'HLT-SYN-001', docType: 'health_certificate',
  scalars: { 'refs.document_no': 'HLT-SYN-001', 'dates.issue_date': '10-Sep-2026', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'commercial.country_of_origin': 'REPUBLIC OF KOREA', 'cargo.goods_description': 'FROZEN FISH FILLETS', 'cert.issuing_authority': 'SAMPLE VETERINARY SERVICE', 'cert.valid_until': '10-Oct-2026', 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS' },
};
export const cmr: DocStub = {
  name: 'CMR-SYN-001', docType: 'cmr',
  scalars: { 'refs.document_no': 'CMR-SYN-001', 'dates.issue_date': '12-Sep-2026', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'parties.carrier_name': 'SAMPLE ROAD HAULAGE LLC', 'routing.place_of_receipt': 'BUSAN', 'routing.place_of_delivery': 'DOHA', 'refs.vehicle_reg': 'TRK 4471 / TRL 9902', 'cargo.package_count': '50 CARTONS', 'cargo.gross_weight_kg': '600 KGS', 'cargo.goods_description': 'AUTO PARTS' },
};
export const cmrBad: DocStub = { ...cmr, name: 'CMR-SYN-002', scalars: { ...cmr.scalars, 'cargo.package_count': '48 CARTONS', 'cargo.gross_weight_kg': '690 KGS', 'parties.shipper_name': 'NOVA GEAR TRADING CORPORATION' } };
export const awb: DocStub = {
  name: 'AWB-SYN-001', docType: 'air_waybill',
  scalars: { 'refs.mawb_no': '157-12345675', 'refs.hawb_no': 'HAWB-SYN-77', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'parties.carrier_name': 'SAMPLE AIRLINES CARGO', 'routing.airport_departure': 'ICN', 'routing.airport_destination': 'DOH', 'cargo.pieces': '50', 'cargo.gross_weight_kg': '600 KGS', 'cargo.chargeable_weight_kg': '720 KGS', 'cargo.goods_description': 'AUTO PARTS', 'dates.issue_date': '12-Sep-2026' },
  groups: {
    'routing.flights': [{ sequence: '1', flight_no: 'QR 8123', from_airport: 'ICN', to_airport: 'DOH', date: '13-Sep-2026' }],
    'cargo.handling_codes': [{ code: 'GEN', description: 'GENERAL CARGO' }, { code: 'HEA', description: 'HEAVY CARGO' }],
  },
};
/** Pieces of 48 against 50 packages, and a chargeable weight below the gross. */
export const awbBad: DocStub = { ...awb, name: 'AWB-SYN-002', scalars: { ...awb.scalars, 'cargo.pieces': '48', 'cargo.chargeable_weight_kg': '550 KGS' } };

export const ALL_STUBS = [invoice, packing, bill, booking, arrival, packingBad, packingReordered, billWrongVoyage, arrivalWrong,
  seaWaybill, seaWaybillBad, vgm, dgDeclaration, dgDeclarationBad, phyto, health, cmr, cmrBad, awb, awbBad];

import { postprocessWith } from '../../src/extract/postprocess.ts';
import { v2Spec } from '../../src/extract-v2/spec.ts';
import type { Snapshot, SnapshotField } from '../../src/reconcile/engine.ts';

/** The fields v2 would store for a stub (grounded and normalised by the real post-processing), as the reconcile snapshot holds them. */
export function snapshotOf(stubs: DocStub[]): Pick<Snapshot, 'documents' | 'fields'> {
  const documents: Snapshot['documents'] = [];
  const fields: SnapshotField[] = [];
  stubs.forEach((stub, n) => {
    const { layout, output } = layoutAndOutput(stub);
    const id = `doc-${stub.name}`;
    documents.push({ id, docType: stub.docType, versionId: `v-${n}` });
    for (const c of postprocessWith(v2Spec(stub.docType), layout, output)) {
      fields.push({ id: `f-${n}-${fields.length}`, documentId: id, docType: stub.docType, path: c.path, raw: c.raw, norm: c.norm, confidence: c.confidence, page: c.page, bbox: c.bbox, verifications: {}, verificationDetail: {} });
    }
  });
  return { documents, fields };
}
