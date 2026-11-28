import type { ValueResult } from './customs-value.ts';

/**
 * The filing pack: what a declarant keys into a national customs system, in that system's order and naming, one field per line so each can be copied. MARSA files nothing.
 * The field lists are MARSA's understanding of each system and have NOT been reviewed by a licensed declarant: every pack says so, and the review is on the END-CHECKLIST.
 */
export interface FilingSystem { key: string; name: string; country: string; region?: string; /** fields only this system has */ extras: string[] }
export const FILING_SYSTEMS: FilingSystem[] = [
  { key: 'QA', name: 'Al Nadeeb', country: 'QA', extras: [] },
  { key: 'SA', name: 'FASAH', country: 'SA', extras: ['bill_number', 'manifest_no'] },
  { key: 'AE:dubai', name: 'Dubai Customs', country: 'AE', region: 'dubai', extras: [] },
  { key: 'AE:abu_dhabi', name: 'Abu Dhabi ATLP', country: 'AE', region: 'abu_dhabi', extras: [] },
];
export const GENERIC_SYSTEM: FilingSystem = { key: 'GCC', name: 'GCC customs declaration', country: '', extras: [] };
export const systemFor = (country: string | null, region: string | null): FilingSystem => FILING_SYSTEMS.find((s) => s.country === country && (s.region ?? null) === (region ?? null)) ?? FILING_SYSTEMS.find((s) => s.country === country && !s.region) ?? GENERIC_SYSTEM;

export interface PackField { key: string; label: string; labelAr: string; value: string; source: string | null; required: boolean; missing: boolean }
export interface FilingPack {
  system: { key: string; name: string }; reviewed: false; reviewNote: string; reference: string; generatedAt: string;
  header: PackField[]; lines: Array<{ no: number; fields: PackField[] }>; totals: PackField[]; missing: string[]; notes: string[];
}
export interface PackInput {
  system: FilingSystem; reference: string; now: Date; kind: string; customsCurrency: string | null;
  data: Record<string, unknown>; header: { manifest_no: string | null; rotation_no: string | null; arrival_date: string | null; trader_no?: string | null; trader_source?: string | null };
  valuation: { incoterm: string | null; currency: string | null; freight: number | null; insurance: number | null; exchange_rate: number | null; rate_source: string | null; rate_date: string | null } | null;
  lines: Array<{ line_no: number; description_en: string | null; description_ar: string | null; hs_code: string | null; origin_country: string | null; quantity: number | null; unit: string | null; value: number | null; net_weight_kg: number | null; arabic_status: string | null }>;
  estimate: ValueResult | null; arabicRequired: boolean;
}
const s = (v: unknown): string => (v == null || v === '' ? '' : Array.isArray(v) ? v.join(', ') : String(v));
const field = (key: string, label: string, labelAr: string, value: unknown, o: { required?: boolean; source?: string | null } = {}): PackField => ({ key, label, labelAr, value: s(value), source: o.source ?? null, required: !!o.required, missing: !!o.required && s(value) === '' });

export function buildFilingPack(i: PackInput): FilingPack {
  const d = i.data as Record<string, unknown>;
  const v = i.valuation;
  const sys = i.system;
  const cc = i.customsCurrency;
  const header: PackField[] = [
    field('declaration_type', 'Declaration type', 'نوع البيان', i.kind, { required: true }),
    field('importer', 'Importer', 'المستورد', d.importer, { required: true }),
    field('importer_cr_no', 'Importer commercial registration no.', 'رقم السجل التجاري للمستورد', d.importer_cr_no),
    field('trader_no', 'Importer preferred-trader (AEO) no.', 'رقم المستورد كتاجر مفضّل (AEO)', i.header.trader_no ?? d.trader_no, { source: i.header.trader_source ?? (d.trader_source as string | undefined) ?? null }),
    field('exporter', 'Exporter / shipper', 'المُصدّر / الشاحن', d.exporter, { required: true }),
    field('port_of_entry', 'Port of entry', 'ميناء الدخول', d.port_of_entry, { required: true }),
    field('port_of_loading', 'Port of loading', 'ميناء الشحن', d.port_of_loading),
    field('vessel', 'Vessel', 'السفينة', d.vessel),
    field('voyage', 'Voyage', 'الرحلة', d.voyage),
    field('bl_no', 'Bill of lading no.', 'رقم بوليصة الشحن', d.bl_no, { required: true }),
    ...(sys.extras.includes('bill_number') ? [field('bill_number', 'Bill number (carrier prefix + B/L number)', 'رقم البوليصة (بادئة الناقل + رقم البوليصة)', d.bl_no, { required: true })] : []),
    field('manifest_no', 'Manifest number', 'رقم المانيفست', i.header.manifest_no, { required: sys.extras.includes('manifest_no') }),
    field('rotation_no', 'Rotation number', 'رقم الدوران', i.header.rotation_no),
    field('arrival_date', 'Arrival date', 'تاريخ الوصول', i.header.arrival_date ?? d.arrival_date),
    field('containers', 'Containers', 'الحاويات', d.containers),
    field('packages', 'Number of packages', 'عدد الطرود', [d.packages, d.package_type].filter(Boolean).join(' '), { required: true }),
    field('gross_weight_kg', 'Gross weight (kg)', 'الوزن القائم (كجم)', d.gross_weight_kg, { required: true }),
    field('net_weight_kg', 'Net weight (kg)', 'الوزن الصافي (كجم)', d.net_weight_kg),
    field('incoterm', 'Incoterm', 'شرط التسليم', v?.incoterm ?? d.incoterm, { required: true }),
    field('invoice_no', 'Invoice no.', 'رقم الفاتورة', d.invoice_no),
    field('invoice_currency', 'Invoice currency', 'عملة الفاتورة', v?.currency ?? d.invoice_currency, { required: true }),
    field('invoice_value', 'Invoice value', 'قيمة الفاتورة', i.estimate?.goodsValue ?? d.invoice_value, { required: true }),
    field('freight', 'Freight added', 'الشحن المضاف', v?.freight),
    field('insurance', 'Insurance added', 'التأمين المضاف', v?.insurance),
    field('exchange_rate', `Exchange rate to ${cc ?? 'the customs currency'}`, 'سعر الصرف إلى العملة الجمركية', v?.exchange_rate, { source: v?.rate_source ? `${v.rate_source}${v.rate_date ? `, ${v.rate_date}` : ''}` : null }),
    field('customs_value', `Customs value (CIF)${cc ? `, ${cc}` : ''}`, 'القيمة الجمركية (CIF)', i.estimate?.cif, { required: true, source: 'MARSA estimate: check it' }),
  ];
  const lines = i.lines.map((l) => ({ no: l.line_no, fields: [
    field('hs_code', 'Tariff code (12 digits)', 'رمز التعرفة (12 رقماً)', l.hs_code, { required: true }),
    field('description_en', 'Goods description', 'وصف البضاعة', l.description_en, { required: true }),
    field('description_ar', 'Goods description (Arabic)', 'وصف البضاعة بالعربية', l.arabic_status === 'draft' ? '' : l.description_ar, { required: i.arabicRequired, source: l.arabic_status === 'draft' ? 'draft: not confirmed yet' : null }),
    field('origin_country', 'Country of origin', 'بلد المنشأ', l.origin_country, { required: true }),
    field('quantity', 'Quantity', 'الكمية', l.quantity),
    field('unit', 'Unit', 'الوحدة', l.unit),
    field('net_weight_kg', 'Net weight (kg)', 'الوزن الصافي (كجم)', l.net_weight_kg),
    field('value', `Line value${v?.currency ? `, ${v.currency}` : ''}`, 'قيمة البند', l.value, { required: true }),
    ...(() => { const e = i.estimate?.lines.find((x) => x.lineNo === l.line_no); return [field('line_cif', `Line customs value${cc ? `, ${cc}` : ''}`, 'القيمة الجمركية للبند', e?.cif), field('duty_percent', 'Duty rate (%)', 'نسبة الرسم', e?.dutyPercent), ...(e?.notEstimated ? [field('duty_note', 'Duty', 'الرسم', e.notEstimated)] : [])]; })(),
  ] }));
  const totals = [field('duty_estimate', `Duty (estimate)${cc ? `, ${cc}` : ''}`, 'الرسوم (تقدير)', i.estimate?.duty), field('vat_estimate', `Import VAT (estimate)${cc ? `, ${cc}` : ''}`, 'ضريبة الاستيراد (تقدير)', i.estimate?.vat)];
  const all = [...header, ...lines.flatMap((l) => l.fields.map((f) => ({ ...f, label: `Line ${l.no}: ${f.label}` }))), ];
  const missing = all.filter((f) => f.missing).map((f) => f.label);
  const notes = [...(i.estimate?.notes ?? []), ...(i.estimate?.excludedSpecific.length ? [`Lines with specific duty are not in the duty estimate: ${i.estimate.excludedSpecific.join(', ')}.`] : [])];
  return { system: { key: sys.key, name: sys.name }, reviewed: false, reviewNote: `The fields and their order are MARSA's understanding of ${sys.name} and have not been reviewed by a licensed declarant. Check each against the system before filing.`, reference: i.reference, generatedAt: i.now.toISOString(), header, lines, totals, missing, notes };
}

/** CSV rows of a pack: section, line, key, label, value, source. */
export function packRows(p: FilingPack): string[][] {
  return [['section', 'line', 'key', 'label', 'value', 'source'], ...p.header.map((f) => ['header', '', f.key, f.label, f.value, f.source ?? '']), ...p.lines.flatMap((l) => l.fields.map((f) => ['line', String(l.no), f.key, f.label, f.value, f.source ?? ''])), ...p.totals.map((f) => ['total', '', f.key, f.label, f.value, f.source ?? ''])];
}
export const packCsv = (p: FilingPack): string => packRows(p).map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');

/** Direct filing: an adapter per national system. None is connected: each refuses until the credentials and an official API are confirmed (docs/END-CHECKLIST.md). */
export interface FilingAdapter { system: string; file(pack: FilingPack): Promise<{ declarationNo: string }> }
export class FilingNotConnected extends Error { constructor(public system: string) { super(`Direct filing in ${system} is not connected. Enter the declaration in the system yourself and record its number here.`); } }
export const filingAdapterFor = (sys: FilingSystem): FilingAdapter => ({ system: sys.name, file: async () => { throw new FilingNotConnected(sys.name); } });
