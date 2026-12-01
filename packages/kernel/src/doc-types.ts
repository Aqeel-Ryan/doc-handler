import { z } from 'zod';

/** Qatar v1 document types (SPEC §5.2) plus quotation, which arrives on real files but is never reconciled. */
export const DOC_TYPES = [
  'quotation',
  'booking_confirmation',
  'commercial_invoice',
  'packing_list',
  'shipping_instruction',
  'draft_bill_of_lading',
  'final_bill_of_lading',
  'certificate_of_origin',
  'cfs_cargo_receipt',
  'vgm_declaration',
  'arrival_notice',
  'delivery_order',
  'customs_declaration',
  'forwarder_invoice',
  'proof_of_delivery',
  'cmr',
  'air_waybill',
  'sea_waybill',
  'dg_declaration',
  'phytosanitary_certificate',
  'saber_shipment_certificate',
  'saber_product_certificate',
  'health_certificate',
  'supplier_invoice',
] as const;
export const DocType = z.enum(DOC_TYPES);
export type DocType = z.infer<typeof DocType>;

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  quotation: 'Quotation',
  booking_confirmation: 'Booking confirmation',
  commercial_invoice: 'Commercial invoice',
  packing_list: 'Packing list',
  shipping_instruction: 'Shipping instruction',
  draft_bill_of_lading: 'Draft B/L',
  final_bill_of_lading: 'Final B/L',
  certificate_of_origin: 'Certificate of origin',
  cfs_cargo_receipt: 'CFS cargo receipt',
  vgm_declaration: 'VGM declaration',
  arrival_notice: 'Arrival notice',
  delivery_order: 'Delivery order',
  customs_declaration: 'Customs declaration',
  forwarder_invoice: 'Forwarder invoice',
  proof_of_delivery: 'Proof of delivery',
  cmr: 'CMR consignment note',
  air_waybill: 'Air waybill',
  sea_waybill: 'Sea waybill',
  dg_declaration: 'Dangerous goods declaration',
  phytosanitary_certificate: 'Phytosanitary certificate',
  saber_shipment_certificate: 'SABER shipment certificate',
  saber_product_certificate: 'SABER product certificate (PCoC)',
  health_certificate: 'Health certificate',
  supplier_invoice: 'Supplier invoice',
};

/**
 * Document families: types that are one document at different stages and share a field catalogue.
 * Classification decides the family first, then the member (DECISIONS.md D-25).
 */
export const DOC_FAMILIES = {
  bill_of_lading: { label: 'Bill of lading', members: ['draft_bill_of_lading', 'final_bill_of_lading'] as DocType[], schemaType: 'final_bill_of_lading' as DocType },
} as const;
export type DocFamily = keyof typeof DOC_FAMILIES;
export function familyOf(t: string | null | undefined): DocFamily | null {
  for (const [f, def] of Object.entries(DOC_FAMILIES)) if ((def.members as string[]).includes(t ?? '')) return f as DocFamily;
  return null;
}

/** Who issues each document, and therefore who owns a discrepancy that originates in it. */
export const PartyRole = z.enum([
  'shipper', 'consignee', 'carrier', 'origin_agent', 'forwarder', 'chamber', 'cfs_operator',
  'clearing_agent', 'haulier',
]);
export type PartyRole = z.infer<typeof PartyRole>;

export const DOC_ISSUER: Record<DocType, PartyRole> = {
  quotation: 'forwarder',
  booking_confirmation: 'carrier',
  commercial_invoice: 'shipper',
  packing_list: 'shipper',
  shipping_instruction: 'shipper',
  draft_bill_of_lading: 'origin_agent',
  final_bill_of_lading: 'origin_agent',
  certificate_of_origin: 'shipper',       // applied for by the shipper; the chamber certifies what it is given
  cfs_cargo_receipt: 'cfs_operator',
  vgm_declaration: 'shipper',
  arrival_notice: 'forwarder',
  delivery_order: 'forwarder',
  customs_declaration: 'clearing_agent',
  forwarder_invoice: 'forwarder',
  proof_of_delivery: 'haulier',
  cmr: 'haulier',
  air_waybill: 'carrier',
  sea_waybill: 'carrier',
  dg_declaration: 'shipper',
  phytosanitary_certificate: 'shipper',
  saber_shipment_certificate: 'shipper',
  saber_product_certificate: 'shipper',
  health_certificate: 'shipper',
  supplier_invoice: 'carrier',            // what the supplier (carrier, terminal, haulier, warehouse) bills us; its kind is read from the document
};

/**
 * The milestone a discrepancy in this document must be fixed before (SPEC C5: deterministic).
 * Pre-shipment documents feed the B/L, so the SI cut-off governs. Post-arrival documents
 * govern release, so the final ETA governs.
 */
export const DeadlineKind = z.enum([
  'si_cutoff', 'cfs_cutoff', 'vgm_cutoff', 'cy_cutoff', 'doc_cutoff', 'etd', 'eta_pod', 'eta_final', 'last_free_day',
]);
export type DeadlineKind = z.infer<typeof DeadlineKind>;

export const DOC_STAGE_ANCHOR: Record<DocType, DeadlineKind> = {
  quotation: 'si_cutoff',
  booking_confirmation: 'si_cutoff',
  commercial_invoice: 'si_cutoff',
  packing_list: 'si_cutoff',
  shipping_instruction: 'si_cutoff',
  vgm_declaration: 'vgm_cutoff',
  cfs_cargo_receipt: 'si_cutoff',
  draft_bill_of_lading: 'etd',
  final_bill_of_lading: 'eta_pod',
  certificate_of_origin: 'eta_pod',
  arrival_notice: 'eta_final',
  customs_declaration: 'eta_final',
  delivery_order: 'last_free_day',
  forwarder_invoice: 'last_free_day',
  proof_of_delivery: 'last_free_day',
  cmr: 'last_free_day',
  air_waybill: 'etd',
  sea_waybill: 'etd',
  dg_declaration: 'si_cutoff',
  phytosanitary_certificate: 'eta_pod',
  saber_shipment_certificate: 'eta_pod',
  saber_product_certificate: 'eta_pod',
  health_certificate: 'eta_pod',
  supplier_invoice: 'last_free_day',
};
