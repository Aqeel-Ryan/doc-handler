// The words of every message to a partner. PURE: this module imports nothing but a type and the pure Arabic-count file, and reads no row. A partner is asked for a price on a SHIPMENT:
// it never learns who the customer is, who asked for the quote inside, what the customer called it, or what the company earns. The inputs below hold none of that,
// so none of it can reach the text; a test builds a request from an RFQ full of distinctive customer facts and scans the result.
import type { Mode } from '../contracts.ts';
import { arCount, enCount } from '@spot/kernel/arabic-count'; // the one pure, dependency-free file of the kernel: no database, no port
import { cargoFactLines, cleanCargoFacts, containerTypeOf, isReeferBox, type CargoFacts } from '@spot/kernel/cargo';   // the other pure kernel file: the stated piece facts as lines (templated words, never a model)

export type PartnerLanguage = 'en' | 'ar';
export interface Place { name: string; locode: string }
export interface RequestLane { mode: Mode; origin: Place; destination: Place; equipment: Record<string, unknown> }
export interface RequestCargo {
  goods: string | null; weightKg: number | null; volumeCbm: number | null; incoterm: string | null; readyDate: string | null; neededBy: string | null;
  transshipmentPref: 'direct_only' | 'acceptable' | 'via_hub'; viaHub: Place | null; dangerousGoods: boolean; reefer: boolean; outOfGauge: boolean;
  /** What the customer STATED about the pieces (decision 49): only figures, never the customer's sentence. Absent or empty: no lines. */
  facts?: CargoFacts | null;
}
export interface Zone { zone: string; label: string }
export interface PartnerRequestInput {
  reference: string; lane: RequestLane; cargo: RequestCargo; partner: { name: string }; company: string; deadline: Date; zone: Zone; language: PartnerLanguage;
  /** A request that lists TWO lanes (a partner that covers both): the lanes in order, and the RFQ's FINAL destination for the coverage question. `lane` is then the first of them. */
  lanes?: RequestLane[]; finalDestination?: Place;
  /** A two-lane RFQ: the place where the lanes join, and which lane(s) this partner is asked about. Their charges there are part of the price (decision 84). */
  join?: { at: Place; lane: 1 | 2 | 'both' };
}
export interface Composed { subject: string; body: string }

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** The lane's equipment as stored (camelCase or snake_case keys) with snake_case keys. */
export const equipmentOf = (e: Record<string, unknown> | null | undefined): Record<string, unknown> => Object.fromEntries(Object.entries(e ?? {}).map(([k, v]) => [snake(k), v]));

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });
const place = (p: Place) => (p.locode ? `${p.name} (${p.locode})` : p.name);

/** "2 x 40HC", "7.5 cbm, 3,000 kg", "3 trucks (tautliner)": what the mode's equipment says, in words a partner prices from. */
export function equipmentLine(mode: Mode, equipment: Record<string, unknown>, lang: 'en' | 'ar' = 'en'): string | null {
  const e = equipmentOf(equipment), ar = lang === 'ar';
  const parts: string[] = [];
  switch (mode) {
    case 'FCL': {
      const c = num(e.count), t = typeof e.container_type === 'string' ? e.container_type : null;
      // round 6.4: a reefer, open top or flat rack says so in words after its code ("1 x 40RF (reefer)")
      const kind = t ? /(RF|OT|FR)$/i.exec(t)?.[1]?.toUpperCase() as 'RF' | 'OT' | 'FR' | undefined : undefined;
      const word = kind ? (ar ? { RF: 'حاوية مبرّدة', OT: 'مفتوحة من الأعلى', FR: 'حاوية مسطّحة' } : { RF: 'reefer', OT: 'open top', FR: 'flat rack' })[kind] : null;
      if (c || t) parts.push(`${c ?? ''}${c && t ? ' x ' : ''}${t ?? ''}${word ? ` (${word})` : ''}`.trim());
      break;
    }
    case 'LCL': { const c = num(e.cbm), k = num(e.kg); if (c) parts.push(`${fmt(c)} cbm`); if (k) parts.push(`${fmt(k)} kg`); break; }
    case 'AIR': { const p = num(e.pieces), k = num(e.chargeable_kg); if (p) parts.push(ar ? arCount(p, 'piece') : `${fmt(p)} pieces`); if (k) parts.push(`${ar ? 'الوزن القابل للاحتساب' : 'chargeable weight'} ${fmt(k)} kg`); break; }
    case 'FTL': { const n = num(e.trucks), t = typeof e.truck_type === 'string' ? e.truck_type : null; if (n || t) parts.push(`${n ?? ''}${n && t ? ' x ' : ''}${t ?? (ar ? 'شاحنة' : 'truck')}`.trim()); break; }
    case 'LTL': { const p = num(e.pallets), k = num(e.kg), c = num(e.cbm); if (p) parts.push(ar ? arCount(p, 'pallet') : `${fmt(p)} pallets`); if (k) parts.push(`${fmt(k)} kg`); if (c) parts.push(`${fmt(c)} cbm`); break; }
  }
  return parts.length ? parts.join(', ') : null;
}

const EN_MODE: Record<Mode, string> = { FCL: 'FCL (full container load)', LCL: 'LCL (part container, consolidated)', AIR: 'Air freight', FTL: 'FTL (full truck load)', LTL: 'LTL (part truck load)' };
const AR_MODE: Record<Mode, string> = { FCL: 'حاوية كاملة (FCL)', LCL: 'حاوية مجمّعة (LCL)', AIR: 'شحن جوي', FTL: 'شاحنة كاملة (FTL)', LTL: 'حمولة جزئية بالشاحنة (LTL)' };
const EN_ASK: Record<Mode, string> = {
  FCL: 'the all-in ocean freight rate and its currency, whether it is per container or a total',
  LCL: 'the all-in ocean freight rate and its currency, whether it is per cbm (or per tonne) or a total',
  AIR: 'the all-in air freight rate and its currency, whether it is per kg or a total, and the chargeable weight you used',
  FTL: 'the all-in road freight rate and its currency, whether it is per truck or a total',
  LTL: 'the all-in road freight rate and its currency, whether it is per pallet, per kg, per cbm or a total',
};
const AR_ASK: Record<Mode, string> = {
  FCL: 'سعر الشحن البحري الشامل وعملته، وهل هو لكل حاوية أم إجمالي',
  LCL: 'سعر الشحن البحري الشامل وعملته، وهل هو لكل متر مكعب أم إجمالي',
  AIR: 'سعر الشحن الجوي الشامل وعملته، وهل هو لكل كيلوغرام أم إجمالي، والوزن المحتسب الذي اعتمدتموه',
  FTL: 'سعر النقل البري الشامل وعملته، وهل هو لكل شاحنة أم إجمالي',
  LTL: 'سعر النقل البري الشامل وعملته، وهل هو لكل منصّة نقالة أو كيلوغرام أو متر مكعب أم إجمالي',
};

/**
 * The reefer lines of a request (round 6.4, decision 72): templated words, nothing the customer wrote. The set temperature itself is the fact line ("Temperature: -18°C") the request already carries; the optional
 * ventilation, humidity and "power needed on the road leg" appear only when the lane holds them. Empty for any container that is not a reefer.
 */
export function reeferLines(equipment: Record<string, unknown> | null | undefined, lang: PartnerLanguage): string[] {
  if (!isReeferBox(containerTypeOf(equipment))) return [];
  const e = equipmentOf(equipment), ar = lang === 'ar';
  const vent = num(e.ventilation_cbm_h), hum = num(e.humidity_pct), power = e.power_on_road === true || (typeof e.power_on_road === 'string' && /^(yes|true|1)$/i.test(e.power_on_road));
  return [
    ...(vent ? [ar ? `التهوية: ${fmt(vent)} متر مكعب في الساعة` : `Ventilation: ${fmt(vent)} cbm per hour`] : []),
    ...(hum ? [ar ? `الرطوبة: ${fmt(hum)}٪` : `Humidity: ${fmt(hum)}%`] : []),
    ...(power ? [ar ? 'الطاقة مطلوبة في المقطع البري: نعم' : 'Power needed on the road leg: yes'] : []),
  ];
}
/** What a reefer's reply must also give: its reefer charges as lines of their own (generator set, plug-in power, monitoring), so each can be read as a charge. Empty for any other container. */
export const reeferAsk = (equipment: Record<string, unknown> | null | undefined, lang: PartnerLanguage): string => (isReeferBox(containerTypeOf(equipment))
  ? (lang === 'ar' ? 'ورسوم الحاوية المبرّدة (المولّد الكهربائي، التوصيل بالكهرباء، المراقبة) كلاً في بند مستقل' : 'each reefer charge (generator set, plug-in power, monitoring) as a line of its own') : '');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-20 -> "20 Dec 2026" (English) or 2026-12-20 (Arabic text: the date as it is, so no month name is mistranslated). */
export function fmtDay(iso: string, l: PartnerLanguage): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return l === 'ar' ? `${m[1]}-${m[2]}-${m[3]}` : `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}
/** "20 Dec 2026, 14:00 (Qatar time)" */
export function fmtDeadline(d: Date, z: Zone): string {
  let s: string;
  try { s = d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: z.zone }); }
  catch { s = d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }); z = { zone: 'UTC', label: 'UTC' }; }
  return `${s} (${z.label} time)`;
}

const routeWords = (lane: RequestLane) => `${lane.mode} ${place(lane.origin)} to ${place(lane.destination)}`;
/** One lane, or the lanes of a two-lane request joined: "FCL A to B + FTL B to C". */
const shipmentWords = (lane: RequestLane, lanes?: RequestLane[]) => (lanes && lanes.length > 1 ? lanes.map(routeWords).join(' + ') : routeWords(lane));

const EN_BY: Record<Mode, string> = { FCL: 'by sea', LCL: 'by sea', AIR: 'by air', FTL: 'by road', LTL: 'by road' };
const AR_BY: Record<Mode, string> = { FCL: 'بحراً', LCL: 'بحراً', AIR: 'جواً', FTL: 'براً', LTL: 'براً' };

/** "Lane 1: Shanghai (CNSGH) to Jebel Ali (AEJEA) by sea, 2 x 40HC" */
export function laneLine(n: number, lane: RequestLane, lang: PartnerLanguage): string {
  const ar = lang === 'ar';
  const e = equipmentOf(lane.equipment), trucks = lane.mode === 'FTL' && !e.truck_type ? num(e.trucks) : null;   // "1 truck", "2 trucks" (not "1 x truck")
  const eq = trucks ? (ar ? arCount(trucks, 'truck') : enCount(trucks, 'truck')) : equipmentLine(lane.mode, lane.equipment, ar ? 'ar' : 'en');
  return ar ? `المسار ${n}: من ${place(lane.origin)} إلى ${place(lane.destination)} ${AR_BY[lane.mode]}${eq ? `، ${eq}` : ''}` : `Lane ${n}: ${place(lane.origin)} to ${place(lane.destination)} ${EN_BY[lane.mode]}${eq ? `, ${eq}` : ''}`;
}

/** Asked so the charges are listed in the sections the price is built from. */
function joinAsk(join: PartnerRequestInput['join'], ar: boolean): string[] {
  if (!join) return [];
  const at = place(join.at);
  const text = join.lane === 1
    ? (ar ? `نرجو ذكر رسوم الوجهة في ${at} (المناولة والإفراج ومعاملات العبور) بنداً مستقلاً.` : `Please list your destination charges at ${at} (terminal handling, release, any transit formalities) separately.`)
    : join.lane === 2
      ? (ar ? `نرجو ذكر رسوم المنشأ في ${at} (الاستلام والبوابة ومعاملات العبور) بنداً مستقلاً.` : `Please list your origin charges at ${at} (pick-up, gate, any transit formalities) separately.`)
      : (ar ? `نرجو ذكر الرسوم في ${at}، حيث يلتقي المساران، بنوداً مستقلة: رسوم الوجهة للمسار 1 ورسوم المنشأ للمسار 2.` : `Please list the charges at ${at}, where the two lanes join, separately: destination charges for lane 1 and origin charges for lane 2.`);
  return [text, ''];
}

/** The request for a partner that covers BOTH lanes of a two-lane RFQ: one request, numbered lanes, a rate per lane or a through rate. */
function twoLaneRequest(i: PartnerRequestInput, lanes: RequestLane[]): Composed {
  const { cargo, reference } = i;
  const ar = i.language === 'ar';
  const fin = i.finalDestination ?? lanes[lanes.length - 1]!.destination;
  const kg = cargo.weightKg && cargo.weightKg > 0 ? `${fmt(cargo.weightKg)} kg` : null, cbm = cargo.volumeCbm && cargo.volumeCbm > 0 ? `${fmt(cargo.volumeCbm)} cbm` : null;
  const flags = [cargo.dangerousGoods ? (ar ? 'بضائع خطرة' : 'dangerous goods') : null, cargo.reefer ? (ar ? 'تحتاج إلى تبريد' : 'temperature controlled') : null, cargo.outOfGauge ? (ar ? 'خارج المقاسات القياسية' : 'out of gauge') : null].filter(Boolean) as string[];
  const hub = cargo.transshipmentPref === 'direct_only' ? (ar ? 'مباشر فقط، دون تحويل' : 'direct only, no transhipment')
    : cargo.transshipmentPref === 'via_hub' ? (ar ? `عبر ${cargo.viaHub ? place(cargo.viaHub) : 'ميناء تحويل محدد'}` : `via ${cargo.viaHub ? place(cargo.viaHub) : 'a named hub'}`)
      : (ar ? 'يُقبل التحويل' : 'transhipment is acceptable');
  const L = ar
    ? { ref: 'مرجعنا', goods: 'البضاعة', wv: 'الوزن والحجم', inco: 'شرط التجارة', ready: 'جاهزية البضاعة', need: `مطلوب في ${place(fin)} قبل`, tr: 'التحويل', sp: 'ملاحظات' }
    : { ref: 'Our reference', goods: 'Goods', wv: 'Weight / volume', inco: 'Incoterm', ready: 'Cargo ready', need: `Needed at ${place(fin)} by`, tr: 'Transhipment', sp: 'Special' };
  const lines = [
    `${L.ref}: ${reference}`,
    ...lanes.map((l, n) => laneLine(n + 1, l, i.language)),
    `${L.goods}: ${cargo.goods?.trim() || (ar ? 'بضائع عامة' : 'General cargo')}`,
    ...(kg || cbm ? [`${L.wv}: ${[kg, cbm].filter(Boolean).join(' · ')}`] : []),
    ...cargoFactLines(cargo.facts)[ar ? 'ar' : 'en'],
    ...lanes.flatMap((l) => reeferLines(l.equipment, i.language)),
    ...(cargo.incoterm ? [`${L.inco}: ${cargo.incoterm}`] : []),
    ...(cargo.readyDate ? [`${L.ready}: ${fmtDay(cargo.readyDate, i.language)}`] : []),
    ...(cargo.neededBy ? [`${L.need}: ${fmtDay(cargo.neededBy, i.language)}`] : []),
    `${L.tr}: ${hub}`,
    ...(flags.length ? [`${L.sp}: ${flags.join(', ')}`] : []),
  ];
  const deadline = fmtDeadline(i.deadline, i.zone);
  const asks = lanes.map((l, n) => { const ra = reeferAsk(l.equipment, i.language); return `${n + 1}. ${(ar ? AR_ASK : EN_ASK)[l.mode]}${ra ? `${ar ? '، ' : ', '}${ra}` : ''}`; });
  const subjectLanes = lanes.map((l) => `${l.mode} ${place(l.origin)} ${ar ? 'إلى' : 'to'} ${place(l.destination)}`).join(ar ? ' ثم ' : ' + ');
  if (ar) {
    return {
      subject: `[${reference}] طلب سعر: ${subjectLanes}`,
      body: [
        `السادة ${i.partner.name} المحترمين،`, '',
        'نرجو تزويدنا بأفضل سعر لهذه الشحنة، وهي على مسارين:', '', ...lines, '',
        'نرجو سعراً لكل مسار، أو سعراً شاملاً واحداً للمسارين معاً (نرجو توضيح أيّهما).', '',
        'في ردكم، لكل مسار، نرجو ذكر:', ...asks, '', ...joinAsk(i.join, true),
        `ثم: مدة العبور، وأقرب موعد مغادرة، والناقل، ومدة سريان السعر، وهل المسار مباشر أم عبر ميناء تحويل (وأيّ ميناء)، وهل يشمل السعر التسليم حتى ${place(fin)}، أم إلى أين يمتد.`, '',
        `نكون ممتنين لردكم قبل ${deadline} حتى نتمكن من إدراج عرضكم. نرجو إبقاء ${reference} في عنوان الرسالة.`, '',
        'مع أطيب التحيات،', i.company,
      ].join('\n'),
    };
  }
  return {
    subject: `[${reference}] Rate request: ${subjectLanes}`,
    body: [
      `Dear ${i.partner.name} team,`, '',
      'Please send us your best rate for this shipment, which has two lanes:', '', ...lines, '',
      'Please give a rate per lane, or a through rate for both lanes (say which).', '',
      'For each lane please give:', ...asks, '', ...joinAsk(i.join, false),
      `Then: the transit time, the earliest departure, the carrier, how long the rate is valid, whether it is direct or via a hub (and which), and whether the rate covers delivery to ${place(fin)} (or where it stops).`, '',
      `We would be grateful for your reply by ${deadline}, so that we can include your offer. Please keep ${reference} in the subject line.`, '',
      'Best regards,', i.company,
    ].join('\n'),
  };
}

/** The request for a price, in the partner's language. The subject carries OUR RFQ reference so the reply links back. */
export function partnerRequestMessage(i: PartnerRequestInput): Composed {
  if (i.lanes && i.lanes.length > 1) return twoLaneRequest(i, i.lanes);
  const { lane, cargo, reference } = i;
  const ar = i.language === 'ar';
  const eq = equipmentLine(lane.mode, lane.equipment, ar ? 'ar' : 'en');
  const kg = cargo.weightKg && cargo.weightKg > 0 ? `${fmt(cargo.weightKg)} kg` : null, cbm = cargo.volumeCbm && cargo.volumeCbm > 0 ? `${fmt(cargo.volumeCbm)} cbm` : null;
  const flags = [cargo.dangerousGoods ? (ar ? 'بضائع خطرة' : 'dangerous goods') : null, cargo.reefer ? (ar ? 'تحتاج إلى تبريد' : 'temperature controlled') : null, cargo.outOfGauge ? (ar ? 'خارج المقاسات القياسية' : 'out of gauge') : null].filter(Boolean) as string[];
  const hub = cargo.transshipmentPref === 'direct_only' ? (ar ? 'مباشر فقط، دون تحويل' : 'direct only, no transhipment')
    : cargo.transshipmentPref === 'via_hub' ? (ar ? `عبر ${cargo.viaHub ? place(cargo.viaHub) : 'ميناء تحويل محدد'}` : `via ${cargo.viaHub ? place(cargo.viaHub) : 'a named hub'}`)
      : (ar ? 'يُقبل التحويل' : 'transhipment is acceptable');
  const L = ar
    ? { ref: 'مرجعنا', mode: 'طريقة الشحن', from: 'من', to: 'إلى', eq: 'المعدات', goods: 'البضاعة', wv: 'الوزن والحجم', inco: 'شرط التجارة', ready: 'جاهزية البضاعة', need: 'مطلوب في الوجهة قبل', tr: 'التحويل', sp: 'ملاحظات' }
    : { ref: 'Our reference', mode: 'Mode', from: 'From', to: 'To', eq: 'Equipment', goods: 'Goods', wv: 'Weight / volume', inco: 'Incoterm', ready: 'Cargo ready', need: 'Needed at destination by', tr: 'Transhipment', sp: 'Special' };
  const lines = [
    `${L.ref}: ${reference}`,
    `${L.mode}: ${(ar ? AR_MODE : EN_MODE)[lane.mode]}`,
    `${L.from}: ${place(lane.origin)}`,
    `${L.to}: ${place(lane.destination)}`,
    ...(eq ? [`${L.eq}: ${eq}`] : []),
    `${L.goods}: ${cargo.goods?.trim() || (ar ? 'بضائع عامة' : 'General cargo')}`,
    ...(kg || cbm ? [`${L.wv}: ${[kg, cbm].filter(Boolean).join(' · ')}`] : []),
    ...cargoFactLines(cargo.facts)[ar ? 'ar' : 'en'],
    ...reeferLines(lane.equipment, i.language),
    ...(cargo.incoterm ? [`${L.inco}: ${cargo.incoterm}`] : []),
    ...(cargo.readyDate ? [`${L.ready}: ${fmtDay(cargo.readyDate, i.language)}`] : []),
    ...(cargo.neededBy ? [`${L.need}: ${fmtDay(cargo.neededBy, i.language)}`] : []),
    `${L.tr}: ${hub}`,
    ...(flags.length ? [`${L.sp}: ${flags.join(', ')}`] : []),
  ];
  const deadline = fmtDeadline(i.deadline, i.zone);
  const rfAsk = reeferAsk(lane.equipment, i.language);
  const subjectTail = eq && lane.mode === 'FCL' ? `, ${eq}` : '';
  if (ar) {
    return {
      subject: `[${reference}] طلب سعر: ${lane.mode} ${place(lane.origin)} إلى ${place(lane.destination)}${subjectTail}`,
      body: [
        `السادة ${i.partner.name} المحترمين،`, '',
        'نرجو تزويدنا بأفضل سعر لهذه الشحنة:', '', ...lines, '',
        `في ردكم نرجو ذكر: ${AR_ASK[lane.mode]}${rfAsk ? `، ${rfAsk}` : ''}، ومدة العبور، وأقرب موعد مغادرة، والناقل، ومدة سريان السعر، وهل المسار مباشر أم عبر ميناء تحويل (وأيّ ميناء)، وإلى أين يمتد السعر (من ميناء إلى ميناء، أو إلى الباب).`, '', ...joinAsk(i.join, true),
        `نكون ممتنين لردكم قبل ${deadline} حتى نتمكن من إدراج عرضكم. نرجو إبقاء ${reference} في عنوان الرسالة.`, '',
        'مع أطيب التحيات،', i.company,
      ].join('\n'),
    };
  }
  return {
    subject: `[${reference}] Rate request: ${routeWords(lane)}${subjectTail}`,
    body: [
      `Dear ${i.partner.name} team,`, '',
      'Please send us your best rate for this shipment:', '', ...lines, '',
      `In your reply please give: ${EN_ASK[lane.mode]}${rfAsk ? `, ${rfAsk}` : ''}, the transit time, the earliest departure, the carrier, how long the rate is valid, whether it is direct or via a hub (and which), and where the rate stops (port to port, airport to airport, or to the door).`, '', ...joinAsk(i.join, false),
      `We would be grateful for your reply by ${deadline}, so that we can include your offer. Please keep ${reference} in the subject line.`, '',
      'Best regards,', i.company,
    ].join('\n'),
  };
}

/** What a row of the RFQ and its first lane holds, as the loader selects it. Extra properties (a careless caller's customer columns) are IGNORED by toRequestInput. */
export interface RfqFacts {
  reference: string; goods?: string | null; weight_kg?: number | string | null; volume_cbm?: number | string | null; incoterm?: string | null;
  ready_date?: string | null; needed_by?: string | null; transshipment_pref?: string | null; dangerous_goods?: boolean | null; reefer?: boolean | null; out_of_gauge?: boolean | null;
  /** rfq.cargo_facts as stored (decision 49): cleaned here, and only its figures reach the text. */
  cargo_facts?: unknown;
  mode: Mode; equipment?: Record<string, unknown> | null;
  origin_locode: string; origin_name: string; dest_locode: string; dest_name: string; via_hub_locode?: string | null; via_hub_name?: string | null;
}
/** The ONLY place RFQ columns become request fields: it names each one it takes. */
export function toRequestInput(f: RfqFacts): { reference: string; lane: RequestLane; cargo: RequestCargo } {
  const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
  const pref = f.transshipment_pref === 'direct_only' || f.transshipment_pref === 'via_hub' ? f.transshipment_pref : 'acceptable';
  return {
    reference: f.reference,
    lane: { mode: f.mode, origin: { name: f.origin_name, locode: f.origin_locode }, destination: { name: f.dest_name, locode: f.dest_locode }, equipment: f.equipment ?? {} },
    cargo: {
      goods: f.goods ?? null, weightKg: n(f.weight_kg), volumeCbm: n(f.volume_cbm), incoterm: f.incoterm ?? null, readyDate: f.ready_date ?? null, neededBy: f.needed_by ?? null,
      transshipmentPref: pref, viaHub: f.via_hub_locode ? { name: f.via_hub_name || f.via_hub_locode, locode: f.via_hub_locode } : null,
      dangerousGoods: !!f.dangerous_goods, reefer: !!f.reefer, outOfGauge: !!f.out_of_gauge, facts: cleanCargoFacts(f.cargo_facts),
    },
  };
}

/** A reminder for a request that has had no answer. Names the shipment and our reference only. */
export function partnerReminderMessage(i: { reference: string; lane: RequestLane; lanes?: RequestLane[]; partner: { name: string }; company: string; requestedOn: Date; step: number; language: PartnerLanguage; requestSubject: string | null }): Composed {
  const day = i.requestedOn.toISOString().slice(0, 10);
  const shipment = shipmentWords(i.lane, i.lanes);
  const subject = i.requestSubject ? `${/^(re|رد)\s*:/i.test(i.requestSubject) ? '' : (i.language === 'ar' ? 'رد: ' : 'Re: ')}${i.requestSubject}` : `[${i.reference}] ${i.language === 'ar' ? 'تذكير بطلب سعر' : 'Reminder: rate request'}`;
  if (i.language === 'ar') {
    return {
      subject,
      body: [
        `السادة ${i.partner.name} المحترمين،`, '',
        `كتبنا إليكم بتاريخ ${day} نطلب سعراً للشحنة ${shipment} (مرجعنا ${i.reference}) ولم نتلقَّ رداً بعد.`, '',
        i.step > 1 ? 'نكون ممتنين لردّ قصير حتى نواصل العمل، ولو كان الرد بالاعتذار.' : 'هل يمكنكم إفادتنا متى يناسبكم ذلك؟ وإن كنتم قد ردّدتم بالفعل فنرجو تجاهل هذه الرسالة.', '',
        'مع أطيب التحيات،', i.company,
      ].join('\n'),
    };
  }
  return {
    subject,
    body: [
      `Dear ${i.partner.name} team,`, '',
      `We wrote to you on ${day} asking for a rate for ${shipment} (our reference ${i.reference}), and we have not had an answer yet.`, '',
      i.step > 1 ? 'We would be grateful for a short reply so we can keep this moving, even if it is a decline.' : 'Could you let us know when you can? If you have already replied, please ignore this note.', '',
      'Best regards,', i.company,
    ].join('\n'),
  };
}

export type FollowupAsk = 'rate' | 'currency_unit' | 'validity' | 'transit' | 'departure' | 'carrier' | 'routing' | 'coverage';
const ASK_EN: Record<FollowupAsk, string> = {
  rate: 'the rate for this shipment', currency_unit: 'the currency, and whether the rate is per container, per cbm, per kg, per truck, per pallet or a total',
  validity: 'how long the rate is valid', transit: 'the transit time', departure: 'the earliest departure date', carrier: 'the carrier',
  routing: 'whether the routing is direct or via a hub (and which hub)', coverage: 'where the rate stops: port to port, airport to airport, or to the door (and the place it stops at)',
};
const ASK_AR: Record<FollowupAsk, string> = {
  rate: 'السعر لهذه الشحنة', currency_unit: 'العملة، وهل السعر لكل حاوية أو متر مكعب أو كيلوغرام أو شاحنة أو منصّة نقالة أم إجمالي',
  validity: 'مدة سريان السعر', transit: 'مدة العبور', departure: 'أقرب موعد مغادرة', carrier: 'الناقل',
  routing: 'هل المسار مباشر أم عبر ميناء تحويل (وأيّ ميناء)', coverage: 'إلى أين يمتد السعر: من ميناء إلى ميناء، أو من مطار إلى مطار، أو إلى الباب (والمكان الذي ينتهي عنده)',
};
/** A short follow-up asking for what a reply left out. Never the customer. */
export function partnerFollowupMessage(i: { reference: string; lane: RequestLane; lanes?: RequestLane[]; partner: { name: string }; company: string; language: PartnerLanguage; asks: FollowupAsk[]; requestSubject: string | null }): Composed {
  const ar = i.language === 'ar';
  const subject = i.requestSubject ? `${/^(re|رد)\s*:/i.test(i.requestSubject) ? '' : (ar ? 'رد: ' : 'Re: ')}${i.requestSubject}` : `[${i.reference}] ${ar ? 'استفسار عن عرضكم' : 'Question about your offer'}`;
  const shipment = shipmentWords(i.lane, i.lanes);
  const list = i.asks.map((a, n) => `${n + 1}. ${(ar ? ASK_AR : ASK_EN)[a]}`);
  return ar
    ? { subject, body: [`السادة ${i.partner.name} المحترمين،`, '', `شكراً لردكم بخصوص ${shipment} (مرجعنا ${i.reference}). لنتمكن من اعتماد عرضكم نرجو إفادتنا بما يلي:`, '', ...list, '', 'مع أطيب التحيات،', i.company].join('\n') }
    : { subject, body: [`Dear ${i.partner.name} team,`, '', `Thank you for your reply about ${shipment} (our reference ${i.reference}). To be able to use your offer we need you to confirm:`, '', ...list, '', 'Best regards,', i.company].join('\n') };
}
