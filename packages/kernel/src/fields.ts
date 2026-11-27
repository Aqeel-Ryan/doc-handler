import type { DocType } from './doc-types.ts';

/**
 * The field catalogue. One definition per canonical field; each document type declares which
 * fields it carries. This single table drives the extraction schema sent to the model, the
 * deterministic normaliser applied afterwards, the review UI, and the paths rules compare.
 */
export type FieldType =
  | 'text'
  | 'party_name'
  | 'reference'
  | 'integer'
  | 'weight_kg'
  | 'volume_cbm'
  | 'money'
  | 'currency'
  | 'date'
  | 'datetime'
  | 'container_no'
  | 'hs_code'
  | 'iban'
  | 'imo'
  | 'scac'
  | 'unlocode'
  | 'place';

export interface ScalarFieldDef {
  kind: 'scalar';
  path: string;
  type: FieldType;
  label: string;
  /** Instruction to the extraction model. */
  hint: string;
  critical?: boolean;
}

export interface ListFieldDef {
  kind: 'list';
  path: string;
  label: string;
  hint: string;
  /** Scalar list when `item` is a FieldType; object list when it is a record of sub-fields. */
  item: FieldType | Record<string, { type: FieldType; label: string; hint: string; critical?: boolean }>;
  critical?: boolean;
}

export type FieldDef = ScalarFieldDef | ListFieldDef;

const s = (path: string, type: FieldType, label: string, hint: string, critical = false): ScalarFieldDef => ({
  kind: 'scalar', path, type, label, hint, critical,
});

export const FIELD_CATALOGUE = {
  'parties.shipper_name': s('parties.shipper_name', 'party_name', 'Shipper',
    'Shipper / seller / exporter company name only, without address.', true),
  'parties.consignee_name': s('parties.consignee_name', 'party_name', 'Consignee',
    'Consignee / buyer / importer / "release to" / "delivered to" / addressee company name only, without address.', true),
  'parties.notify_name': s('parties.notify_name', 'party_name', 'Notify party', 'Notify party name or "SAME AS CONSIGNEE".'),

  'refs.booking_no': s('refs.booking_no', 'reference', 'Booking no.', 'Carrier/consolidator booking number.'),
  'refs.bl_no': s('refs.bl_no', 'reference', 'Bill of lading no.', 'Bill of lading number (including references to it on other documents).'),
  'refs.invoice_no': s('refs.invoice_no', 'reference', 'Invoice no.', 'Commercial invoice number this document is or refers to.'),
  'refs.document_no': s('refs.document_no', 'reference', 'Document no.', "This document's own number (quotation, CFS receipt, CO, declaration, DO, invoice, POD number)."),
  'dates.issue_date': s('dates.issue_date', 'date', 'Issue date', "This document's own issue date."),

  'routing.vessel': s('routing.vessel', 'text', 'Vessel', 'Ocean vessel name only, without voyage.'),
  'routing.voyage': s('routing.voyage', 'reference', 'Voyage', 'Voyage number.'),
  'routing.imo': s('routing.imo', 'imo', 'IMO no.', 'Vessel IMO number if printed.'),
  'routing.scac': s('routing.scac', 'scac', 'Carrier SCAC code', 'Carrier SCAC code if printed.'),
  'routing.place_of_receipt': s('routing.place_of_receipt', 'place', 'Place of receipt', 'Place of receipt.'),
  'routing.pol': s('routing.pol', 'place', 'Port of loading', 'Port of loading.'),
  'routing.pod': s('routing.pod', 'place', 'Port of discharge', 'Port of discharge.'),
  'routing.place_of_delivery': s('routing.place_of_delivery', 'place', 'Place of delivery', 'Place of delivery / final destination.'),
  'routing.etd': s('routing.etd', 'date', 'ETD', 'Estimated or actual departure / shipped-on-board date from the port of loading.'),
  'routing.eta_pod': s('routing.eta_pod', 'date', 'ETA at port of discharge', 'ETA or actual discharge date at the port of discharge.'),
  'routing.eta_final': s('routing.eta_final', 'date', 'ETA at final destination', 'ETA at the place of delivery / final destination port.'),
  'routing.last_free_day': s('routing.last_free_day', 'date', 'Last free day', 'Last free day before storage/demurrage.'),

  'cutoffs.si': s('cutoffs.si', 'datetime', 'SI cut-off', 'Shipping instruction / documentation cut-off date and time.', true),
  'cutoffs.vgm': s('cutoffs.vgm', 'datetime', 'VGM cut-off', 'VGM cut-off date and time.', true),
  'cutoffs.cargo': s('cutoffs.cargo', 'datetime', 'Cargo cut-off', 'CY (FCL) or CFS cargo receiving (LCL) cut-off date and time.', true),
  'cutoffs.timezone_note': s('cutoffs.timezone_note', 'text', 'Cut-off time zone',
    'The statement of which local time the cut-offs are expressed in, verbatim, e.g. "Busan local time".'),

  'cargo.package_count': s('cargo.package_count', 'integer', 'Packages',
    'Total number of packages, verbatim including the unit, e.g. "1 PALLET" or "460 CARTONS".', true),
  'cargo.package_type': s('cargo.package_type', 'text', 'Package type', 'Kind of package, e.g. PALLET, CARTONS.'),
  'cargo.gross_weight_kg': s('cargo.gross_weight_kg', 'weight_kg', 'Gross weight',
    'TOTAL gross weight of the cargo, verbatim with unit, e.g. "171.000 KGS".', true),
  'cargo.net_weight_kg': s('cargo.net_weight_kg', 'weight_kg', 'Net weight', 'TOTAL net weight, verbatim with unit.'),
  'cargo.volume_cbm': s('cargo.volume_cbm', 'volume_cbm', 'Measurement',
    'TOTAL measurement / volume, verbatim with unit, e.g. "2.141 CBM". Not a chargeable or volumetric weight.'),
  'cargo.goods_description': s('cargo.goods_description', 'text', 'Goods description', 'Summary description of goods as declared.'),
  'cargo.hs_codes': {
    kind: 'list', path: 'cargo.hs_codes', label: 'HS codes', critical: true,
    hint: 'Every distinct HS / tariff code printed anywhere on the document (header or line level), one entry per distinct code.',
    item: 'hs_code',
  },
  'cargo.containers': {
    kind: 'list', path: 'cargo.containers', label: 'Containers', critical: true,
    hint: 'Every container listed. Leave empty if the document names no container.',
    item: {
      number: { type: 'container_no', label: 'Container no.', hint: 'Container number exactly as printed, e.g. "KOCU4905694".', critical: true },
      seal: { type: 'reference', label: 'Seal no.', hint: 'Seal number.' },
      size_type: { type: 'text', label: 'Size and type', hint: 'Size/type code, e.g. 40HC.' },
    },
  },
  'cargo.vgm_kg': s('cargo.vgm_kg', 'weight_kg', 'Verified gross mass (VGM)', 'Verified gross mass, verbatim with unit.'),
  'cargo.tare_kg': s('cargo.tare_kg', 'weight_kg', 'Tare weight', 'Container tare weight, verbatim with unit.'),

  'commercial.currency': s('commercial.currency', 'currency', 'Currency', 'ISO currency code of the invoice.'),
  'commercial.total_amount': s('commercial.total_amount', 'money', 'Invoice total', 'Invoice grand total amount (number only).'),
  'commercial.incoterm': s('commercial.incoterm', 'text', 'Incoterm', 'Incoterm and named place.'),
  'commercial.country_of_origin': s('commercial.country_of_origin', 'text', 'Country of origin', 'Country of origin of the goods.'),
  'commercial.lines': {
    kind: 'list', path: 'commercial.lines', label: 'Invoice lines',
    hint: 'Each goods line of the invoice.',
    item: {
      description: { type: 'text', label: 'Description', hint: 'Line description.' },
      quantity: { type: 'integer', label: 'Quantity', hint: 'Quantity with unit, verbatim.' },
      unit_price: { type: 'money', label: 'Unit price', hint: 'Unit price (number only).' },
      amount: { type: 'money', label: 'Amount', hint: 'Line amount (number only).' },
    },
  },
  'charges.currency': s('charges.currency', 'currency', 'Charges currency', 'Currency the charge total is stated in.'),
  'charges.total_amount': s('charges.total_amount', 'money', 'Charges total', 'Grand total of charges (number only).'),
  'charges.lines': {
    kind: 'list', path: 'charges.lines', label: 'Charge lines', hint: 'Each charge line.',
    item: {
      description: { type: 'text', label: 'Charge', hint: 'Charge description.' },
      amount: { type: 'money', label: 'Amount', hint: 'Amount in the total currency (number only).' },
    },
  },
  'finance.iban': s('finance.iban', 'iban', 'IBAN', 'Beneficiary IBAN exactly as printed (spaces allowed).'),
  'parties.consignee_cr_no': s('parties.consignee_cr_no', 'reference', 'Consignee CR no.', 'Qatari Commercial Registration number of the consignee/importer.'),
} as const satisfies Record<string, FieldDef>;

export type FieldPath = keyof typeof FIELD_CATALOGUE;

const PARTIES: FieldPath[] = ['parties.shipper_name', 'parties.consignee_name'];
const CARGO_TOTALS: FieldPath[] = ['cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg', 'cargo.volume_cbm'];
const VOYAGE: FieldPath[] = ['routing.vessel', 'routing.voyage', 'routing.imo', 'routing.pol', 'routing.pod', 'routing.place_of_delivery'];

/** Which fields each document type carries. Bump EXTRACTION_SCHEMA_VERSION when this changes. */
export const DOC_FIELDS: Record<DocType, FieldPath[]> = {
  // A quotation is never reconciled (no rule lists it): its cargo figures are the customer's estimate, read so the
  // quote can be checked and compared by a person, not to raise findings.
  quotation: [
    'refs.document_no', 'dates.issue_date', 'parties.consignee_name', 'routing.place_of_receipt', 'routing.pol', 'routing.pod',
    'routing.place_of_delivery', 'commercial.incoterm', ...CARGO_TOTALS, 'cargo.goods_description', 'cargo.hs_codes',
    'charges.currency', 'charges.total_amount', 'charges.lines',
  ],
  booking_confirmation: [
    'refs.booking_no', ...PARTIES, 'parties.notify_name', ...VOYAGE, 'routing.scac', 'routing.place_of_receipt',
    'routing.etd', 'routing.eta_pod', 'cutoffs.si', 'cutoffs.vgm', 'cutoffs.cargo', 'cutoffs.timezone_note',
    ...CARGO_TOTALS, 'cargo.goods_description', 'cargo.containers',
  ],
  commercial_invoice: [
    'refs.invoice_no', 'dates.issue_date', ...PARTIES, 'routing.vessel', 'routing.voyage', 'routing.pol',
    'routing.place_of_delivery', ...CARGO_TOTALS, 'cargo.net_weight_kg', 'cargo.hs_codes', 'commercial.currency',
    'commercial.total_amount', 'commercial.incoterm', 'commercial.country_of_origin', 'commercial.lines',
  ],
  packing_list: [
    'refs.document_no', 'refs.invoice_no', 'dates.issue_date', 'parties.consignee_name', 'routing.place_of_delivery',
    ...CARGO_TOTALS, 'cargo.net_weight_kg', 'cargo.hs_codes', 'cargo.containers',
  ],
  shipping_instruction: [
    'refs.booking_no', ...PARTIES, 'parties.notify_name', ...VOYAGE, 'routing.place_of_receipt', ...CARGO_TOTALS,
    'cargo.goods_description', 'cargo.hs_codes', 'cargo.containers',
  ],
  draft_bill_of_lading: [
    'refs.bl_no', ...PARTIES, 'parties.notify_name', ...VOYAGE, 'routing.place_of_receipt', 'routing.etd',
    ...CARGO_TOTALS, 'cargo.goods_description', 'cargo.hs_codes', 'cargo.containers', 'dates.issue_date',
  ],
  final_bill_of_lading: [
    'refs.bl_no', ...PARTIES, 'parties.notify_name', ...VOYAGE, 'routing.place_of_receipt', 'routing.etd',
    ...CARGO_TOTALS, 'cargo.goods_description', 'cargo.hs_codes', 'cargo.containers', 'dates.issue_date',
  ],
  certificate_of_origin: [
    'refs.document_no', 'refs.invoice_no', 'dates.issue_date', ...PARTIES, 'routing.vessel', 'routing.voyage',
    'commercial.country_of_origin', 'cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg', 'cargo.hs_codes',
  ],
  cfs_cargo_receipt: [
    'refs.document_no', 'refs.booking_no', 'dates.issue_date', 'parties.shipper_name', ...CARGO_TOTALS, 'cargo.containers',
  ],
  vgm_declaration: ['refs.booking_no', 'parties.shipper_name', 'cargo.containers', 'cargo.vgm_kg', 'cargo.tare_kg', 'cargo.gross_weight_kg'],
  arrival_notice: [
    'refs.bl_no', 'dates.issue_date', 'parties.consignee_name', 'routing.vessel', 'routing.voyage', 'routing.pod',
    'routing.place_of_delivery', 'routing.eta_pod', 'routing.eta_final', 'routing.last_free_day', ...CARGO_TOTALS,
    'cargo.goods_description', 'cargo.containers', 'charges.currency', 'charges.total_amount', 'charges.lines',
  ],
  delivery_order: [
    'refs.document_no', 'refs.bl_no', 'dates.issue_date', 'parties.consignee_name', 'routing.vessel', 'routing.voyage',
    ...CARGO_TOTALS, 'cargo.goods_description', 'cargo.containers', 'routing.last_free_day',
  ],
  customs_declaration: [
    'refs.document_no', 'refs.bl_no', 'refs.invoice_no', 'dates.issue_date', 'parties.consignee_name',
    'parties.consignee_cr_no', 'routing.pol', 'routing.pod', 'routing.place_of_delivery', 'commercial.country_of_origin',
    'cargo.hs_codes', 'cargo.goods_description', 'cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg',
    'cargo.net_weight_kg', 'cargo.containers', 'commercial.currency', 'commercial.total_amount',
  ],
  forwarder_invoice: [
    'refs.document_no', 'refs.bl_no', 'dates.issue_date', 'parties.consignee_name', 'parties.consignee_cr_no',
    'charges.currency', 'charges.total_amount', 'charges.lines', 'finance.iban',
  ],
  proof_of_delivery: ['refs.document_no', 'dates.issue_date', 'parties.consignee_name', 'cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg'],
  // Added in Phase 3. Type-specific facts (UN number and class, treatment, the vessel's flag) are not field-catalogue paths yet: they are read into other_details.
  cmr: ['refs.document_no', 'dates.issue_date', ...PARTIES, 'routing.place_of_receipt', 'routing.place_of_delivery', 'cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg', 'cargo.goods_description'],
  air_waybill: ['refs.document_no', 'dates.issue_date', ...PARTIES, 'routing.pol', 'routing.pod', ...CARGO_TOTALS, 'cargo.goods_description', 'cargo.hs_codes'],
  sea_waybill: ['refs.bl_no', ...PARTIES, 'parties.notify_name', ...VOYAGE, 'routing.place_of_receipt', 'routing.etd', ...CARGO_TOTALS, 'cargo.goods_description', 'cargo.containers', 'dates.issue_date'],
  dg_declaration: ['refs.document_no', 'refs.booking_no', 'dates.issue_date', 'parties.shipper_name', ...VOYAGE, ...CARGO_TOTALS, 'cargo.goods_description', 'cargo.containers'],
  saber_shipment_certificate: ['refs.document_no', 'dates.issue_date', 'refs.invoice_no', ...PARTIES, 'cargo.package_count', 'cargo.gross_weight_kg', 'cargo.goods_description'],
  saber_product_certificate: ['refs.document_no', 'dates.issue_date', ...PARTIES, 'cargo.goods_description'],
  phytosanitary_certificate: ['refs.document_no', 'dates.issue_date', ...PARTIES, 'commercial.country_of_origin', 'routing.pol', 'routing.pod', 'cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg', 'cargo.goods_description'],
  // A supplier's invoice to us: read for the line comparison in Accounts (module-workflow phase8), never reconciled against the shipment documents.
  supplier_invoice: ['refs.document_no', 'refs.bl_no', 'refs.booking_no', 'dates.issue_date', 'charges.currency', 'charges.total_amount', 'charges.lines', 'finance.iban'],
  health_certificate: ['refs.document_no', 'dates.issue_date', ...PARTIES, 'commercial.country_of_origin', 'routing.pol', 'routing.pod', 'cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg', 'cargo.goods_description'],
};

// v1.1.0: every output also carries other_details (OTHER_DETAILS_KEY); quotation reads routing, cargo and charges.
export const EXTRACTION_SCHEMA_VERSION = 'v1.1.0';

/** Critical fields gate auto-apply (SPEC §5.2): all must reach 0.95 or the document goes to review. */
export function isCriticalPath(path: string): boolean {
  const base = path.replace(/\[\d+\]/g, '[]');
  for (const def of Object.values(FIELD_CATALOGUE) as FieldDef[]) {
    if (def.kind === 'scalar' && def.path === base) return !!def.critical;
    if (def.kind === 'list') {
      if (base === `${def.path}[]`) return typeof def.item === 'string' && !!def.critical;
      if (typeof def.item !== 'string' && base.startsWith(`${def.path}[].`)) {
        const sub = base.slice(def.path.length + 3);
        return !!def.item[sub]?.critical;
      }
    }
  }
  return false;
}

/** Resolves the FieldType for a concrete or wildcard path, e.g. cargo.containers[2].number. */
export function fieldTypeOf(path: string): FieldType | undefined {
  const base = path.replace(/\[(\d+|\*)\]/g, '[]');
  for (const def of Object.values(FIELD_CATALOGUE) as FieldDef[]) {
    if (def.kind === 'scalar' && def.path === base) return def.type;
    if (def.kind === 'list') {
      if (base === `${def.path}[]` && typeof def.item === 'string') return def.item;
      if (typeof def.item !== 'string' && base.startsWith(`${def.path}[].`)) {
        return def.item[base.slice(def.path.length + 3)]?.type;
      }
    }
  }
  return undefined;
}

export function fieldLabel(path: string): string {
  const base = path.replace(/\[(\d+|\*)\]/g, '[]');
  for (const def of Object.values(FIELD_CATALOGUE) as FieldDef[]) {
    if (def.kind === 'scalar' && def.path === base) return def.label;
    if (def.kind === 'list') {
      if (base === `${def.path}[]`) return def.label;
      if (typeof def.item !== 'string' && base.startsWith(`${def.path}[].`)) {
        return def.item[base.slice(def.path.length + 3)]?.label ?? path;
      }
    }
  }
  return path;
}

/** Does a concrete path match a rule path with [*] wildcards? */
export function pathMatches(pattern: string, path: string): boolean {
  const re = new RegExp('^' + pattern.replace(/[.]/g, '\\.').replace(/\[\*\]/g, '\\[\\d+\\]') + '$');
  return re.test(path);
}
