/**
 * Which documents belong in the documents list of a shipment file. The file is worked by Operations and Documentation, so their papers are listed; a quotation (Sales), a customs declaration (Customs),
 * a forwarder or supplier invoice (Accounts) and a proof of delivery (Transport) are not. A person from one of those departments also gets their own kind of paper. Nothing is deleted or hidden
 * from the people who need it: the others are one click away under "Documents from other departments".
 */
const SHIPPING = ['booking_confirmation', 'commercial_invoice', 'packing_list', 'shipping_instruction', 'draft_bill_of_lading', 'final_bill_of_lading', 'sea_waybill', 'air_waybill', 'cmr',
  'certificate_of_origin', 'cfs_cargo_receipt', 'vgm_declaration', 'arrival_notice', 'delivery_order', 'dg_declaration', 'phytosanitary_certificate', 'health_certificate', 'saber_shipment_certificate', 'saber_product_certificate'];
const OWN: Record<string, string[]> = { sales: ['quotation'], customs: ['customs_declaration'], transport: ['proof_of_delivery', 'cmr'], accounts: ['forwarder_invoice', 'supplier_invoice'] };

/** A document of a kind not yet known (or not yet read) stays in the main list: someone has to look at it. */
export function inDocumentScope(docType: string | null | undefined, departments: string[]): boolean {
  if (!docType) return true;
  if (SHIPPING.includes(docType)) return true;
  if (departments.length >= 6) return false;   // someone who sees every department: the shipping papers here, the rest below
  return departments.some((d) => (OWN[d] ?? []).includes(docType));
}
