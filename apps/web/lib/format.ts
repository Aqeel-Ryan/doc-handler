export const DOC_LABEL: Record<string, string> = {
  quotation: 'Quotation', booking_confirmation: 'Booking confirmation', commercial_invoice: 'Commercial invoice',
  packing_list: 'Packing list', shipping_instruction: 'Shipping instruction', draft_bill_of_lading: 'Draft B/L',
  final_bill_of_lading: 'Final B/L', certificate_of_origin: 'Certificate of origin', cfs_cargo_receipt: 'CFS cargo receipt',
  vgm_declaration: 'VGM declaration', arrival_notice: 'Arrival notice', delivery_order: 'Delivery order',
  customs_declaration: 'Customs declaration', forwarder_invoice: 'Forwarder invoice', proof_of_delivery: 'Proof of delivery',
};
/**
 * Display wording for the reading pipeline's low-certainty message. The pipeline still stores
 * "Could not tell what kind of document this is." (packages/module-consistency/src/extract/run.ts);
 * when it did make a guess, the person sees the guess and is asked to confirm it.
 */
const LOW_CERTAINTY = 'Could not tell what kind of document this is.';
export function reasonText(message: string | null | undefined, docType: string | null | undefined): string {
  const label = docType ? DOC_LABEL[docType] : undefined;
  if (message !== LOW_CERTAINTY || !label) return message ?? '';
  return `We think this is ${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label}. Please confirm.`;
}

export const DEADLINE_LABEL_AR: Record<string, string> = {
  si_cutoff: 'موعد تعليمات الشحن', vgm_cutoff: 'موعد الوزن المعتمد', cfs_cutoff: 'موعد محطة الحاويات', cy_cutoff: 'موعد ساحة الحاويات',
  doc_cutoff: 'موعد المستندات', etd: 'موعد المغادرة', eta_pod: 'الوصول لميناء التفريغ', eta_final: 'الوصول النهائي', last_free_day: 'آخر يوم مجاني',
};
export const DEADLINE_LABEL: Record<string, string> = {
  si_cutoff: 'SI cut-off', vgm_cutoff: 'VGM cut-off', cfs_cutoff: 'CFS cut-off', cy_cutoff: 'CY cut-off', doc_cutoff: 'Doc cut-off',
  etd: 'ETD', eta_pod: 'ETA POD', eta_final: 'ETA final', last_free_day: 'Last free day',
};
export const ROLE_LABEL: Record<string, string> = {
  shipper: 'Shipper', consignee: 'Consignee', carrier: 'Carrier', origin_agent: 'Origin agent', forwarder: 'Our ops team',
  chamber: 'Chamber', cfs_operator: 'CFS operator', clearing_agent: 'Clearing agent', haulier: 'Haulier',
};

/** Formats an instant in the zone it was expressed in (cut-offs are local to the port). */
export function fmtInZone(iso: string | Date, tz = 'Asia/Qatar'): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}
export function zoneAbbr(tz: string): string {
  return tz.split('/').pop()!.replace('_', ' ');
}
export function relHours(iso: string | Date | null, now = Date.now()): { text: string; cls: string } {
  if (!iso) return { text: '—', cls: '' };
  const h = (new Date(iso).getTime() - now) / 3600_000;
  const abs = Math.abs(h);
  const span = abs < 48 ? `${Math.round(abs)} h` : `${Math.round(abs / 24)} d`;
  if (h < 0) return { text: `${span} overdue`, cls: 'over' };
  return { text: `in ${span}`, cls: h < 24 ? 'soon' : '' };
}
export function qar(n: number | null | undefined): string {
  return n == null ? '—' : `QAR ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}
