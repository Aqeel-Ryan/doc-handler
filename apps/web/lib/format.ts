export const DOC_LABEL: Record<string, string> = {
  quotation: 'Quotation', booking_confirmation: 'Booking confirmation', commercial_invoice: 'Commercial invoice',
  packing_list: 'Packing list', shipping_instruction: 'Shipping instruction', draft_bill_of_lading: 'Draft B/L',
  final_bill_of_lading: 'Final B/L', certificate_of_origin: 'Certificate of origin', cfs_cargo_receipt: 'CFS cargo receipt',
  vgm_declaration: 'VGM declaration', arrival_notice: 'Arrival notice', delivery_order: 'Delivery order',
  customs_declaration: 'Customs declaration', forwarder_invoice: 'Forwarder invoice', proof_of_delivery: 'Proof of delivery',
  cmr: 'CMR consignment note', air_waybill: 'Air waybill', sea_waybill: 'Sea waybill', dg_declaration: 'Dangerous goods declaration',
  phytosanitary_certificate: 'Phytosanitary certificate', saber_shipment_certificate: 'SABER shipment certificate', saber_product_certificate: 'SABER product certificate (PCoC)', health_certificate: 'Health certificate', supplier_invoice: 'Supplier invoice',
};
/**
 * Display wording for the reasons the reading pipeline stores (docs/reference/WORDING.md). The stored text stays as it is
 * (packages/module-consistency/src/extract/run.ts, requeue.ts); the screen describes the document and the next step.
 */
const LOW_CERTAINTY = 'Could not tell what kind of document this is.';
export function reasonText(message: string | null | undefined, docType: string | null | undefined): string {
  const m = message ?? '';
  const label = docType ? DOC_LABEL[docType] : undefined;
  if (m === LOW_CERTAINTY) return `Document type not identified. ${label ? `Closest match: ${label}.` : 'Select the type to continue.'}`;
  if (/^Automatic extraction is not configured/.test(m)) return 'No values recorded yet. Enter them from the document.';
  if (/^Automatic extraction (failed|stopped)/.test(m)) return 'No values recorded. Enter them from the document.';
  if (/^The stored file for this document is missing/.test(m)) return 'The file is missing from storage. Upload it again.';
  if (/^MARSA tried to read this document several times/.test(m)) return 'No values recorded after several tries. Enter them from the document, or upload the file again.';
  return m;
}

export const DEADLINE_LABEL_AR: Record<string, string> = {
  si_cutoff: 'موعد تعليمات الشحن', vgm_cutoff: 'موعد الوزن المعتمد', cfs_cutoff: 'موعد محطة الحاويات', cy_cutoff: 'موعد ساحة الحاويات',
  doc_cutoff: 'موعد المستندات', etd: 'موعد المغادرة', eta_pod: 'الوصول لميناء التفريغ', eta_final: 'الوصول النهائي', last_free_day: 'آخر يوم مجاني',
};
export const DEADLINE_LABEL: Record<string, string> = {
  si_cutoff: 'SI cut-off', vgm_cutoff: 'VGM cut-off', cfs_cutoff: 'CFS cut-off', cy_cutoff: 'CY cut-off', doc_cutoff: 'Documentation cut-off',
  etd: 'ETD', eta_pod: 'ETA at port of discharge', eta_final: 'ETA at final destination', last_free_day: 'Last free day',
};
export const ROLE_LABEL: Record<string, string> = {
  shipper: 'Shipper', consignee: 'Consignee', carrier: 'Carrier', origin_agent: 'Origin agent', forwarder: 'Our ops team',
  chamber: 'Chamber', cfs_operator: 'CFS operator', clearing_agent: 'Clearing agent', haulier: 'Haulier',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Date parts in a zone, as numbers. Names of months and weekdays come from the tables above, never from Intl: the server (Node) and the
 * browser (Chrome) ship different ICU data and join or spell names differently ("Sept", "Thursday, 29 October"), which React reports as a
 * hydration mismatch. Numeric parts agree everywhere.
 */
function zoned(iso: string | Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const n = (k: string) => Number(p[k] ?? 0);
  const [y, m, d] = [n('year'), n('month'), n('day')];
  return { y, m, d, hh: String(n('hour') % 24).padStart(2, '0'), mm: String(n('minute')).padStart(2, '0'), weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}
/** "14 Oct 2026, 09:30" in the zone it was expressed in (cut-offs are local to the port). */
export function fmtInZone(iso: string | Date, tz = 'Asia/Qatar'): string {
  const z = zoned(iso, tz);
  return `${String(z.d).padStart(2, '0')} ${MONTHS[z.m - 1]} ${z.y}, ${z.hh}:${z.mm}`;
}
/** "09:30" in a zone. */
export function fmtTime(iso: string | Date, tz = 'Asia/Qatar'): string {
  const z = zoned(iso, tz);
  return `${z.hh}:${z.mm}`;
}
/** "2026-10-14": the calendar day in a zone, to group by. */
export function dayKey(iso: string | Date, tz = 'Asia/Qatar'): string {
  const z = zoned(iso, tz);
  return `${z.y}-${String(z.m).padStart(2, '0')}-${String(z.d).padStart(2, '0')}`;
}
/** "14 Oct 2026" in the person's own time zone. */
export function fmtDay(iso: string | Date, tz = 'Asia/Qatar'): string {
  const z = zoned(iso, tz);
  return `${z.d} ${MONTHS[z.m - 1]} ${z.y}`;
}
/** "14 Oct" or, with time, "14 Oct, 09:30". */
export function fmtShort(iso: string | Date, tz = 'Asia/Qatar', time = false): string {
  const z = zoned(iso, tz);
  return `${z.d} ${MONTHS[z.m - 1]}${time ? `, ${z.hh}:${z.mm}` : ''}`;
}
/** "Thursday 29 October" in a zone. */
export function fmtWeekdayDate(at: Date, tz: string): string {
  const z = zoned(at, tz);
  return `${WEEKDAYS[z.weekday]} ${z.d} ${MONTHS_LONG[z.m - 1]}`;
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

/**
 * A time typed into a "datetime-local" box (2026-11-20T10:00) is a wall-clock time with no zone. People type it in the zone the screens show (Qatar by default), not in whatever zone this
 * browser happens to be in, so it is converted to the instant it means in THAT zone (an offset worked out for that day, so a zone with summer time is right too).
 */
export function localToIso(local: string, tz = 'Asia/Qatar'): string {
  const [d = '', t = '00:00'] = local.split('T');
  const [y = 1970, m = 1, day = 1] = d.split('-').map(Number);
  const [hh = 0, mm = 0] = t.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, day, hh, mm);
  const z = zoned(new Date(guess), tz);
  const shown = Date.UTC(z.y, z.m - 1, z.d, Number(z.hh), Number(z.mm));
  return new Date(guess - (shown - guess)).toISOString();
}
