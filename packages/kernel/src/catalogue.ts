import { DOC_FIELDS, FIELD_CATALOGUE, type FieldPath, type FieldType } from './fields.ts';
import { DOC_TYPE_LABEL, type DocType } from './doc-types.ts';

/**
 * Document field catalogue (v2). General knowledge of what each kind of document normally carries, NOT customs
 * requirements. For every document type a field is EXPECTED (a normal copy has it), OPTIONAL (may have it) or
 * NOT ON THIS DOCUMENT (anything else: never asked for, never shown). docs/reference/DOCUMENT-FIELDS.md is generated from
 * this file (pnpm docs:fields); the owner reviews it there.
 *
 * Only the v2 extraction and the Review screen read this. The current (v1) extraction still follows DOC_FIELDS.
 */
export type Presence = 'expected' | 'optional' | 'not_on_document';

/** Repeating groups. `key` is the sub-field that identifies one item when matching across documents. */
export interface GroupDef { path: string; label: string; key: string; fields: Record<string, { type: FieldType; label: string; hint: string }> }

export const GROUPS_V2: Record<string, GroupDef> = {
  'commercial.lines': {
    path: 'commercial.lines', label: 'Invoice lines', key: 'line_no',
    fields: {
      line_no: { type: 'integer', label: 'Line no.', hint: 'Line number as printed (1, 2, 3…). Empty if the lines are not numbered.' },
      description: { type: 'text', label: 'Description', hint: 'Goods description of the line.' },
      hs_code: { type: 'hs_code', label: 'HS code', hint: 'HS / tariff code printed on this line, empty if none.' },
      quantity: { type: 'text', label: 'Quantity', hint: 'Quantity as printed (number only).' },
      unit: { type: 'text', label: 'Unit', hint: 'Unit of the quantity (PCS, SETS, KGS…).' },
      unit_price: { type: 'money', label: 'Unit price', hint: 'Unit price (number only).' },
      amount: { type: 'money', label: 'Amount', hint: 'Line amount (number only).' },
      net_weight_kg: { type: 'weight_kg', label: 'Net weight', hint: 'Net weight of the line with unit, empty if not printed.' },
      gross_weight_kg: { type: 'weight_kg', label: 'Gross weight', hint: 'Gross weight of the line with unit, empty if not printed.' },
      marks: { type: 'text', label: 'Marks', hint: 'Shipping marks or part number printed on the line.' },
    },
  },
  'packing.lines': {
    path: 'packing.lines', label: 'Packing list lines', key: 'line_no',
    fields: {
      line_no: { type: 'integer', label: 'Line no.', hint: 'Line number as printed. Empty if the lines are not numbered.' },
      description: { type: 'text', label: 'Description', hint: 'Goods description of the line.' },
      hs_code: { type: 'hs_code', label: 'HS code', hint: 'HS / tariff code printed on this line, empty if none.' },
      quantity: { type: 'text', label: 'Quantity', hint: 'Quantity as printed (number only).' },
      unit: { type: 'text', label: 'Unit', hint: 'Unit of the quantity.' },
      packages: { type: 'text', label: 'Packages', hint: 'Number of packages for the line, with the package type as printed.' },
      net_weight_kg: { type: 'weight_kg', label: 'Net weight', hint: 'Net weight of the line with unit.' },
      gross_weight_kg: { type: 'weight_kg', label: 'Gross weight', hint: 'Gross weight of the line with unit.' },
      marks: { type: 'text', label: 'Marks', hint: 'Shipping marks or part number printed on the line.' },
    },
  },
  'routing.legs': {
    path: 'routing.legs', label: 'Journey legs', key: 'sequence',
    fields: {
      sequence: { type: 'integer', label: 'Leg no.', hint: 'Order of the leg in the journey (1 = first). Number the legs in the order printed.' },
      vessel: { type: 'text', label: 'Vessel', hint: 'Vessel name of this leg, without voyage.' },
      imo: { type: 'imo', label: 'IMO no.', hint: 'IMO number of this vessel if printed.' },
      voyage: { type: 'reference', label: 'Voyage', hint: 'Voyage number of this leg.' },
      load_port: { type: 'place', label: 'Port of loading', hint: 'Port where this leg starts.' },
      discharge_port: { type: 'place', label: 'Port of discharge', hint: 'Port where this leg ends.' },
      departure: { type: 'date', label: 'Departure', hint: 'Scheduled or actual departure date of this leg.' },
      arrival: { type: 'date', label: 'Arrival', hint: 'Scheduled or actual arrival date of this leg.' },
    },
  },
  'cargo.containers': {
    path: 'cargo.containers', label: 'Containers', key: 'number',
    fields: {
      number: { type: 'container_no', label: 'Container no.', hint: 'Container number exactly as printed, e.g. "KOCU4905694".' },
      seal: { type: 'reference', label: 'Seal no.', hint: 'Seal number.' },
      size_type: { type: 'text', label: 'Size and type', hint: 'Size/type code, e.g. 40HC.' },
      packages: { type: 'text', label: 'Packages', hint: 'Number of packages in this container, with the package type as printed.' },
      weight_kg: { type: 'weight_kg', label: 'Gross weight', hint: 'Gross weight of this container\'s cargo with unit, empty if not printed.' },
      volume_cbm: { type: 'volume_cbm', label: 'Measurement', hint: 'Measurement / volume of this container\'s cargo with unit, e.g. "28.00 CBM"; empty if not printed.' },
      goods_description: { type: 'text', label: 'Goods', hint: 'Description of the goods in this container as printed.' },
      hs_code: { type: 'hs_code', label: 'HS code', hint: 'HS / tariff code printed for this container\'s goods; empty if none is printed for it.' },
    },
  },
  'routing.flights': {
    path: 'routing.flights', label: 'Flights', key: 'sequence',
    fields: {
      sequence: { type: 'integer', label: 'Leg no.', hint: 'Order of the flight in the routing (1 = first).' },
      flight_no: { type: 'reference', label: 'Flight no.', hint: 'Carrier code and flight number, e.g. "QR 8123".' },
      from_airport: { type: 'text', label: 'From', hint: 'Airport (IATA code or name) this flight leaves from.' },
      to_airport: { type: 'text', label: 'To', hint: 'Airport (IATA code or name) this flight arrives at.' },
      date: { type: 'date', label: 'Flight date', hint: 'Date of this flight as printed.' },
    },
  },
  'cargo.handling_codes': {
    path: 'cargo.handling_codes', label: 'Handling codes', key: 'code',
    fields: {
      code: { type: 'text', label: 'Code', hint: 'Special handling code printed on the air waybill, e.g. PER, DGR, VAL, HEA. One item per code.' },
      description: { type: 'text', label: 'Meaning', hint: 'Handling instruction text as printed beside the code, empty if none.' },
    },
  },
  'dg.items': {
    path: 'dg.items', label: 'Dangerous goods items', key: 'un_number',
    fields: {
      un_number: { type: 'reference', label: 'UN no.', hint: 'UN number as printed, e.g. "UN1760" or "1760".' },
      proper_shipping_name: { type: 'text', label: 'Proper shipping name', hint: 'Proper shipping name (and technical name in brackets if printed).' },
      class: { type: 'text', label: 'Class', hint: 'Hazard class or division as printed, e.g. "8" or "2.1"; add any subsidiary risk in brackets.' },
      packing_group: { type: 'text', label: 'Packing group', hint: 'Packing group as printed: I, II or III. Empty if none is printed.' },
      flash_point: { type: 'text', label: 'Flash point', hint: 'Flash point with unit as printed, e.g. "23 °C c.c."; empty if none.' },
      packages: { type: 'text', label: 'Packages', hint: 'Number and type of packages for this item, as printed.' },
      quantity: { type: 'text', label: 'Quantity', hint: 'Net or gross quantity of this item with unit, as printed.' },
    },
  },
  'invoice.lines': {
    path: 'invoice.lines', label: 'Supplier invoice lines', key: 'line_no',
    fields: {
      line_no: { type: 'integer', label: 'Line no.', hint: 'Line number as printed (1, 2, 3…). Number the lines in the order printed if they are not numbered.' },
      description: { type: 'text', label: 'Charge', hint: 'The charge as described on the line (for example "Ocean freight 40HC", "Terminal handling charge", "Trucking to warehouse"). Do not merge lines.' },
      quantity: { type: 'text', label: 'Quantity', hint: 'Quantity or number of units as printed (number only); empty if not printed.' },
      unit_price: { type: 'money', label: 'Unit price', hint: 'Price per unit (number only); empty if not printed.' },
      amount: { type: 'money', label: 'Amount', hint: 'Line amount BEFORE any tax, in the invoice currency (number only).' },
      tax_amount: { type: 'money', label: 'Tax on the line', hint: 'VAT or other tax charged on this line (number only); empty if none is printed for the line.' },
      vat_percent: { type: 'money', label: 'VAT rate of the line', hint: 'The VAT or tax rate printed for this line, as a number without the % sign (15 for 15%); 0 if the line says exempt or no VAT; empty if no rate is printed.' },
      basis: { type: 'text', label: 'Charged per', hint: 'The unit the price is charged per, as printed ("per container", "per shipment", "per day", "per CBM"); empty if not printed.' },
    },
  },
};

/** Scalar fields the v2 catalogue adds on top of FIELD_CATALOGUE (kept out of v1's schema). */
export const SCALARS_V2: Record<string, { type: FieldType; label: string; hint: string }> = {
  'refs.master_bl_no': { type: 'reference', label: 'Master bill of lading no.', hint: 'Master bill of lading number, if this document names it.' },
  'refs.house_bl_no': { type: 'reference', label: 'House bill of lading no.', hint: 'House bill of lading number, if this document names it.' },
  // Transshipment: where the cargo changes vessel, as printed. Several hubs are separated by a semicolon; empty if none is printed.
  'routing.port_of_transshipment': { type: 'place', label: 'Port of transshipment', hint: 'Port where the cargo changes vessel, as printed ("Port of transshipment", "T/S port"). Several ports separated by ";". Empty if blank. Do not copy the port of discharge here.' },
  'routing.pre_carriage': { type: 'text', label: 'Pre-carriage by', hint: 'The pre-carriage line ("Pre-carriage by": truck, rail, barge or feeder to the port of loading), as printed. Empty if blank.' },
  'routing.via': { type: 'text', label: 'Routing "via"', hint: 'A free-text routing remark such as "via Jebel Ali" or "T/S at Salalah", exactly as printed. Empty if none.' },
  // Air waybill
  'refs.mawb_no': { type: 'reference', label: 'Master air waybill no.', hint: 'Master air waybill (MAWB) number, 11 digits as printed with its prefix, e.g. "157-12345675".' },
  'refs.hawb_no': { type: 'reference', label: 'House air waybill no.', hint: 'House air waybill (HAWB) number, if the document is or names one.' },
  'routing.airport_departure': { type: 'text', label: 'Airport of departure', hint: 'Airport of departure (IATA code or name).' },
  'routing.airport_destination': { type: 'text', label: 'Airport of destination', hint: 'Airport of destination (IATA code or name).' },
  'cargo.pieces': { type: 'integer', label: 'Pieces', hint: 'Total number of pieces (RCP), digits only as printed.' },
  'cargo.chargeable_weight_kg': { type: 'weight_kg', label: 'Chargeable weight', hint: 'TOTAL chargeable weight, verbatim with unit. It is not the gross weight.' },
  // Road consignment note (CMR)
  'parties.carrier_name': { type: 'party_name', label: 'Carrier', hint: 'Carrier (haulier or airline) company name only, without address.' },
  'refs.vehicle_reg': { type: 'reference', label: 'Vehicle registration', hint: 'Registration number of the truck, and of the trailer if printed, as printed.' },
  // Certificates
  'cert.issuing_authority': { type: 'text', label: 'Issuing authority', hint: 'The authority or body that issued the certificate.' },
  'cert.valid_until': { type: 'date', label: 'Valid until', hint: 'Date until which the certificate is valid, if printed.' },
  'cert.treatment': { type: 'text', label: 'Treatment', hint: 'Disinfestation or disinfection treatment stated (chemical, duration, date), if any.' },
  // VGM
  'cargo.vgm_method': { type: 'text', label: 'VGM method', hint: 'Weighing method stated (method 1 or 2), if printed.' },
  // Supplier invoice (what a carrier, terminal, haulier or warehouse bills us)
  'parties.supplier_name': { type: 'party_name', label: 'Supplier', hint: 'Company that issued the invoice (the biller), name only, without address.' },
  'invoice.supplier_kind': { type: 'text', label: 'Kind of supplier', hint: 'What the issuer is, in one word: carrier (shipping line / airline), terminal, haulier (trucking), warehouse, agent, or other.' },
  'refs.job_reference': { type: 'reference', label: 'Our reference', hint: 'The reference of the customer of this invoice as printed ("Your ref", "Customer ref", "File no."), such as a job or file number. Not the invoice number.' },
  'dates.due_date': { type: 'date', label: 'Due date', hint: 'Payment due date as printed, if any.' },
  'invoice.tax_total': { type: 'money', label: 'Tax total', hint: 'Total VAT or tax on the invoice (number only); empty if none.' },
  'parties.supplier_vat_no': { type: 'reference', label: 'Supplier VAT no.', hint: 'The tax registration (VAT) number of the company that issued the invoice, as printed near its name or in the header or footer ("VAT No", "Tax Reg", "TRN"). Not the customer\'s number. Empty if none is printed.' },
  'finance.bank_holder': { type: 'party_name', label: 'Account holder', hint: 'The name of the bank account to pay into, as printed beside the bank details. Empty if no bank details are printed.' },
  'finance.bank_name': { type: 'text', label: 'Bank', hint: 'The name of the bank to pay into, as printed. Empty if none.' },
  'finance.account_no': { type: 'reference', label: 'Account no.', hint: 'The bank account number as printed, when it is not an IBAN. Empty if none.' },
  'finance.swift': { type: 'reference', label: 'SWIFT code', hint: 'The bank\'s SWIFT or BIC code as printed. Empty if none.' },
  // Never asked of the model: read from the QR code printed on the page (jsQR), so it is exactly what the code holds. The Saudi e-invoice QR is a base64 text.
  'invoice.qr_text': { type: 'text', label: 'QR code text', hint: 'The text held by the QR code printed on the invoice (decoded from the page image, not read by the model).' },
};

/** Fields filled by code from the page, never asked of the model (so they are not in its schema, its guide or its validator). */
export const DECODED_PATHS: ReadonlySet<string> = new Set(['invoice.qr_text']);

export type CatalogueKey = DocType | 'bill_of_lading_master' | 'bill_of_lading_house';
export interface CatalogueEntry { expected: string[]; optional: string[]; reviewed: boolean }

const PARTIES = ['parties.shipper_name', 'parties.consignee_name'];
const TOTALS = ['cargo.package_count', 'cargo.gross_weight_kg'];
const BL_COMMON = [
  ...PARTIES, 'routing.vessel', 'routing.voyage', 'routing.pol', 'routing.pod', ...TOTALS, 'cargo.goods_description', 'cargo.containers', 'dates.issue_date',
];
/** Where the cargo changes vessel, as a bill of lading or a booking prints it. Only the documents that carry a transshipment routing ask for it (not the sea waybill: its readings are recorded without it). */
const HUB_FIELDS = ['routing.port_of_transshipment', 'routing.pre_carriage', 'routing.via'];
const BL_OPTIONAL = ['parties.notify_name', 'routing.imo', 'routing.place_of_receipt', 'routing.place_of_delivery', 'routing.etd', 'routing.legs',
  'cargo.package_type', 'cargo.net_weight_kg', 'cargo.volume_cbm', 'cargo.hs_codes', 'routing.scac', 'refs.booking_no'];

/** The seven types the owner asked for are written out and marked for review; the rest keep their v1 field list as OPTIONAL. */
export const CATALOGUE: Record<CatalogueKey, CatalogueEntry> = (() => {
  const legacy = (t: DocType): CatalogueEntry => ({ expected: [], optional: [...DOC_FIELDS[t]], reviewed: false });
  const c: Partial<Record<CatalogueKey, CatalogueEntry>> = {};
  c.commercial_invoice = {
    reviewed: true,
    expected: ['refs.invoice_no', 'dates.issue_date', ...PARTIES, 'commercial.currency', 'commercial.total_amount', 'commercial.lines'],
    optional: ['commercial.incoterm', 'commercial.country_of_origin', 'cargo.package_count', 'cargo.gross_weight_kg', 'cargo.net_weight_kg', 'cargo.hs_codes',
      'routing.pol', 'routing.place_of_delivery', 'routing.vessel', 'routing.voyage', 'cargo.package_type', 'cargo.volume_cbm'],
  };
  c.packing_list = {
    reviewed: true,
    expected: ['refs.invoice_no', 'parties.consignee_name', ...TOTALS, 'packing.lines'],
    optional: ['refs.document_no', 'dates.issue_date', 'parties.shipper_name', 'cargo.net_weight_kg', 'cargo.volume_cbm', 'cargo.package_type',
      'cargo.hs_codes', 'cargo.containers', 'routing.place_of_delivery'],
  };
  c.bill_of_lading_house = { reviewed: true, expected: ['refs.bl_no', ...BL_COMMON], optional: [...BL_OPTIONAL, ...HUB_FIELDS, 'refs.master_bl_no'] };
  c.bill_of_lading_master = { reviewed: true, expected: ['refs.bl_no', ...BL_COMMON], optional: [...BL_OPTIONAL, ...HUB_FIELDS, 'refs.house_bl_no'] };
  c.draft_bill_of_lading = c.bill_of_lading_house;
  c.final_bill_of_lading = c.bill_of_lading_house;
  c.arrival_notice = {
    reviewed: true,
    expected: ['refs.bl_no', 'parties.consignee_name', 'routing.vessel', 'routing.voyage', 'routing.pod', 'routing.eta_pod', 'cargo.containers', ...TOTALS],
    optional: ['dates.issue_date', 'routing.eta_final', 'routing.last_free_day', 'routing.place_of_delivery', 'routing.legs', 'cargo.package_type',
      'cargo.volume_cbm', 'cargo.goods_description', 'charges.currency', 'charges.total_amount', 'charges.lines'],
  };
  c.delivery_order = {
    reviewed: true,
    expected: ['refs.bl_no', 'parties.consignee_name', 'cargo.containers'],
    optional: ['refs.document_no', 'dates.issue_date', 'routing.last_free_day', 'routing.vessel', 'routing.voyage', ...TOTALS, 'cargo.package_type',
      'cargo.volume_cbm', 'cargo.goods_description'],
  };
  c.certificate_of_origin = {
    reviewed: true,
    expected: ['refs.document_no', ...PARTIES, 'commercial.country_of_origin', 'cargo.goods_description'],
    optional: ['refs.invoice_no', 'dates.issue_date', 'routing.vessel', 'routing.voyage', 'cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg', 'cargo.hs_codes'],
  };
  c.booking_confirmation = {
    reviewed: true,
    expected: ['refs.booking_no', 'parties.shipper_name', 'routing.vessel', 'routing.voyage', 'routing.pol', 'routing.pod', 'routing.etd', 'routing.legs'],
    optional: ['parties.consignee_name', 'parties.notify_name', 'routing.imo', 'routing.scac', 'routing.place_of_receipt', 'routing.port_of_transshipment', 'routing.pre_carriage', 'routing.via', 'routing.eta_pod', 'cutoffs.si', 'cutoffs.vgm',
      'cutoffs.cargo', 'cutoffs.timezone_note', ...TOTALS, 'cargo.package_type', 'cargo.volume_cbm', 'cargo.goods_description', 'cargo.containers'],
  };
  // Phase 3 parity types. `reviewed` turns true only once the synthetic fixtures in packages/module-consistency/test/v2/synthetic.ts cover the type
  // (parity-docs.unit.test.ts). General knowledge of what these documents normally carry, not customs requirements.
  c.sea_waybill = {
    reviewed: true,
    expected: ['refs.bl_no', ...BL_COMMON],
    optional: [...BL_OPTIONAL],
  };
  c.air_waybill = {
    reviewed: true,
    expected: ['refs.mawb_no', ...PARTIES, 'routing.airport_departure', 'routing.airport_destination', 'cargo.pieces', 'cargo.gross_weight_kg', 'cargo.chargeable_weight_kg', 'cargo.goods_description'],
    optional: ['refs.hawb_no', 'parties.carrier_name', 'parties.notify_name', 'dates.issue_date', 'routing.flights', 'cargo.handling_codes', 'cargo.volume_cbm', 'cargo.hs_codes', 'commercial.currency'],
  };
  c.cmr = {
    reviewed: true,
    expected: ['refs.document_no', ...PARTIES, 'parties.carrier_name', 'routing.place_of_receipt', 'routing.place_of_delivery', ...TOTALS, 'cargo.goods_description'],
    optional: ['dates.issue_date', 'refs.vehicle_reg', 'cargo.package_type', 'cargo.volume_cbm', 'cargo.hs_codes', 'refs.invoice_no'],
  };
  c.dg_declaration = {
    reviewed: true,
    expected: ['refs.document_no', 'parties.shipper_name', 'dg.items', ...TOTALS],
    optional: ['refs.booking_no', 'refs.bl_no', 'dates.issue_date', 'parties.consignee_name', 'routing.vessel', 'routing.voyage', 'routing.pol', 'routing.pod', 'cargo.package_type',
      'cargo.containers'],
  };
  const CERT_COMMON = ['refs.document_no', 'dates.issue_date', ...PARTIES, 'commercial.country_of_origin', 'cargo.goods_description', 'cert.issuing_authority'];
  const CERT_OPTIONAL = ['cert.valid_until', 'routing.pol', 'routing.pod', 'routing.vessel', 'routing.voyage', 'cargo.package_count', 'cargo.package_type', 'cargo.gross_weight_kg', 'cargo.net_weight_kg', 'cargo.containers'];
  c.saber_shipment_certificate = { reviewed: true, expected: ['refs.document_no', 'dates.issue_date', ...PARTIES, 'cargo.goods_description'], optional: ['refs.invoice_no', 'cargo.package_count', 'cargo.gross_weight_kg', 'cert.valid_until', 'cert.issuing_authority'] };
  c.saber_product_certificate = { reviewed: true, expected: ['refs.document_no', 'dates.issue_date', ...PARTIES, 'cargo.goods_description'], optional: ['cert.valid_until', 'cert.issuing_authority'] };
  c.phytosanitary_certificate = { reviewed: true, expected: CERT_COMMON, optional: [...CERT_OPTIONAL, 'cert.treatment'] };
  c.health_certificate = { reviewed: true, expected: CERT_COMMON, optional: CERT_OPTIONAL };
  c.vgm_declaration = {
    reviewed: true,
    expected: ['refs.booking_no', 'parties.shipper_name', 'cargo.containers', 'cargo.vgm_kg'],
    optional: ['cargo.tare_kg', 'cargo.gross_weight_kg', 'cargo.vgm_method', 'dates.issue_date', 'refs.document_no'],
  };
  c.supplier_invoice = {
    reviewed: true,
    expected: ['parties.supplier_name', 'refs.document_no', 'dates.issue_date', 'charges.currency', 'charges.total_amount', 'invoice.lines'],
    optional: ['invoice.supplier_kind', 'refs.job_reference', 'refs.bl_no', 'refs.booking_no', 'cargo.containers', 'dates.due_date', 'invoice.tax_total', 'parties.supplier_vat_no', 'invoice.qr_text', 'finance.iban', 'finance.bank_holder', 'finance.bank_name', 'finance.account_no', 'finance.swift', 'routing.vessel', 'routing.voyage'],
  };
  for (const t of Object.keys(DOC_TYPE_LABEL) as DocType[]) c[t] ??= legacy(t);
  return c as Record<CatalogueKey, CatalogueEntry>;
})();

/** Which entry a document uses. B/L types use the house entry until a master B/L is recognised. */
export function catalogueKey(docType: string | null | undefined, variant?: 'master' | 'house' | null): CatalogueKey | null {
  if (!docType || !(docType in CATALOGUE)) return null;
  if ((docType === 'draft_bill_of_lading' || docType === 'final_bill_of_lading') && variant === 'master') return 'bill_of_lading_master';
  return docType as CatalogueKey;
}

export function presenceOf(docType: string | null | undefined, path: string, variant?: 'master' | 'house' | null): Presence {
  const key = catalogueKey(docType, variant);
  if (!key) return 'optional'; // unknown type: never claim a field is absent from the document
  const e = CATALOGUE[key];
  const base = path.replace(/\[\d+\].*$/, '');
  return e.expected.includes(base) ? 'expected' : e.optional.includes(base) ? 'optional' : 'not_on_document';
}

/** Paths the v2 extraction asks for and Review may show, in catalogue order. */
export function shownPaths(docType: string | null | undefined, variant?: 'master' | 'house' | null): string[] {
  const key = catalogueKey(docType, variant);
  return key ? [...CATALOGUE[key].expected, ...CATALOGUE[key].optional] : [];
}

export const isGroup = (path: string) => path in GROUPS_V2;

/** Label for a v2 path (scalar or group), falling back to the v1 catalogue. */
export function v2Label(path: string): string | null {
  if (GROUPS_V2[path]) return GROUPS_V2[path]!.label;
  if (SCALARS_V2[path]) return SCALARS_V2[path]!.label;
  const d = (FIELD_CATALOGUE as Record<string, { label: string }>)[path];
  return d?.label ?? null;
}

/** Sub-field type for a v2 group path such as routing.legs[1].departure, or undefined. */
export function groupFieldType(path: string): FieldType | undefined {
  const m = /^([a-z_.]+)\[\d+\]\.([a-z_]+)$/.exec(path);
  return m ? GROUPS_V2[m[1]!]?.fields[m[2]!]?.type : undefined;
}
export function groupFieldLabel(path: string): string | undefined {
  const m = /^([a-z_.]+)\[\d+\]\.([a-z_]+)$/.exec(path);
  return m ? GROUPS_V2[m[1]!]?.fields[m[2]!]?.label : undefined;
}

export type { FieldPath };

import { fieldTypeOf, fieldLabel, FIELD_CATALOGUE as FIELD_CATALOGUE_V1 } from './fields.ts';
/** Type / label of any stored path, v1 or v2 (v2 group sub-fields included). */
export const typeOfPath = (path: string): FieldType | undefined => groupFieldType(path) ?? fieldTypeOf(path) ?? (SCALARS_V2[path]?.type);
export const labelOfPath = (path: string): string => groupFieldLabel(path) ?? itemLabelOf(path) ?? SCALARS_V2[path]?.label ?? (FIELD_CATALOGUE_V1 as Record<string, { label: string }>)[path]?.label ?? fieldLabel(path);

/** Expected fields (and expected groups) with no value among `foundPaths`: what Review shows as "Not on document". */
export function missingExpected(docType: string | null | undefined, foundPaths: Iterable<string>, variant?: 'master' | 'house' | null): string[] {
  const key = catalogueKey(docType, variant);
  if (!key) return [];
  const found = new Set([...foundPaths].map((p) => p.replace(/\[\d+\].*$/, '')));
  return CATALOGUE[key].expected.filter((p) => !found.has(p));
}

/** Order fields are shown in: the catalogue's (expected first) for reviewed types, else the v1 list. */
export function reviewOrder(docType: string | null | undefined): string[] {
  const key = catalogueKey(docType);
  if (!key) return [];
  return CATALOGUE[key].reviewed ? shownPaths(docType) : [...DOC_FIELDS[docType as DocType] ?? []];
}

/** Was this path asked of the model? v2 asks every catalogue field; v1 only DOC_FIELDS. "Not on document" is only ever claimed for fields that were asked. */
export function wasAsked(docType: string | null | undefined, path: string, schemaVersion: 'v1' | 'v2'): boolean {
  if (schemaVersion === 'v2') return presenceOf(docType, path) !== 'not_on_document';
  const base = path.replace(/\[\d+\].*$/, '');
  return (DOC_FIELDS[docType as DocType] as readonly string[] | undefined)?.includes(base) ?? false;
}

/** Items of a list of single values are named in the singular ("HS code"), the list itself in the plural ("HS codes"). */
const SINGULAR: Record<string, string> = { 'cargo.hs_codes': 'HS code' };
export function itemLabelOf(path: string): string | null {
  const m = /^([a-z_.]+)\[\d+\]$/.exec(path);
  return m ? SINGULAR[m[1]!] ?? null : null;
}
