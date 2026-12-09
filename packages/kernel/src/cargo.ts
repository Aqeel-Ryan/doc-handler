// CARGO FIT (decision 49): what the customer states about the pieces, and the flags worked out from it. ARITHMETIC ONLY: every flag is a plain fact (the figure, and the limit it crosses) and
// never advice (no "you should", no "consider"). Nothing here reads a mail, a database or a model: the reading is in packages/intake (rules) and the storing in packages/intake/service.
// PURE: no imports. The ONE table of limits is CARGO_LIMITS below; every limit has its source, marked honestly as a standard dimension or an assumption, and the whole table is listed in
// docs/records/REVIEW-LATER.md (a test keeps the two in step).

/** The five facts. Each is kept only when the customer stated it, with the sentence that says so. */
export const CARGO_FACT_KEYS = ['piece_size', 'piece_weight', 'stackable', 'dangerous_goods', 'temperature'] as const;
export type CargoFactKey = (typeof CARGO_FACT_KEYS)[number];
export type LengthUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';
export type WeightUnit = 'kg' | 't' | 'lb';
export type TempUnit = 'C' | 'F';
/**
 * How a fact was read. `read_by_rules`: the rules alone, held only inside a "check this" item since round 3.3 (one reading is never shown as a fact; older rows may still hold it). `agreed`: the enquiry model and the rules read the same fact from the mail (decision 44a: shown, no review).
 * `read_by_model`: the model's own reading, held only inside a "check this" item (never shown as a fact until a person confirms it). `confirmed_by_person` / `typed`: a person's own act.
 */
export const CARGO_HOWS = ['read_by_rules', 'agreed', 'read_by_model', 'confirmed_by_person', 'typed'] as const;
export type CargoHow = (typeof CARGO_HOWS)[number];

interface FactBase { /** The customer's sentence that says it, at most 300 characters. */ evidence: string; how: CargoHow }
export interface PieceSizeFact extends FactBase { value: { length: number; width: number | null; height: number | null }; unit: LengthUnit }
export interface PieceWeightFact extends FactBase { value: number; unit: WeightUnit }
export interface StackableFact extends FactBase { value: boolean; unit: null }
export interface DangerousGoodsFact extends FactBase { value: { un: string[]; classes: string[] }; unit: null }
export interface TemperatureFact extends FactBase { value: { min: number | null; max: number | null; mode: 'range' | 'controlled' | 'chilled' | 'frozen' }; unit: TempUnit | null }
export interface CargoFacts { piece_size?: PieceSizeFact; piece_weight?: PieceWeightFact; stackable?: StackableFact; dangerous_goods?: DangerousGoodsFact; temperature?: TemperatureFact }

/** A reefer container: 20RF, 40RF (the high-cube reefer), or the words reefer / refrigerated (round 6.4, decision 72). The lane's `container_type` is the only place the equipment says so. */
export const isReeferBox = (containerType: unknown): boolean => typeof containerType === 'string' && /(^|\d|\b)(RF|RH)$|reefer|refrigerat/i.test(containerType.trim());
/** A lane's equipment holds the container type as `containerType` (what the screens and createRfq write) or `container_type` (what the readers write): either is the type. */
export const containerTypeOf = (equipment: unknown): string | null => {
  const e = (equipment ?? {}) as { containerType?: unknown; container_type?: unknown };
  return typeof e.containerType === 'string' ? e.containerType : typeof e.container_type === 'string' ? e.container_type : null;
};
/** The reefer's SET temperature is given: a number as the set point (or the lowest and highest). A mode with no figure ("chilled", "frozen") is not a set temperature. */
export const hasSetTemperature = (facts: unknown): boolean => {
  const v = (facts as { temperature?: { value?: { min?: unknown; max?: unknown } } } | null | undefined)?.temperature?.value;
  return !!v && (typeof v.min === 'number' || typeof v.max === 'number');
};

export const EVIDENCE_MAX = 300;
export const clipEvidence = (s: string): string => Array.from(s.replace(/\s+/g, ' ').trim()).slice(0, EVIDENCE_MAX).join('');

// ── the limits ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `standard dimension`: a published, standard figure (ISO 668 box sizes as carriers publish them, an EU regulation). `assumption`: a typical figure chosen here; it varies by carrier, truck or site. */
export type LimitSource = 'standard dimension' | 'assumption';
export interface CargoLimit { key: string; value: number; unit: 'm' | 'kg' | 'degC'; source: LimitSource; note: string }

const TBC = 'a typical carrier figure, to be confirmed against the line\'s own box (ISO 668 fixes the OUTSIDE size of the box, not these)';
const box = (type: string, len: number, wid: number, hgt: number, doorW: number, doorH: number, payload: number): CargoLimit[] => [
  { key: `box.${type}.inside_length`, value: len, unit: 'm', source: 'assumption', note: `Inside length of a ${type}: ${TBC}.` },
  { key: `box.${type}.inside_width`, value: wid, unit: 'm', source: 'assumption', note: `Inside width of a ${type}: ${TBC}.` },
  { key: `box.${type}.inside_height`, value: hgt, unit: 'm', source: 'assumption', note: `Inside height of a ${type}: ${TBC}.` },
  { key: `box.${type}.door_width`, value: doorW, unit: 'm', source: 'assumption', note: `Door opening width of a ${type}: ${TBC}.` },
  { key: `box.${type}.door_height`, value: doorH, unit: 'm', source: 'assumption', note: `Door opening height of a ${type}: ${TBC}.` },
  { key: `box.${type}.payload`, value: payload, unit: 'kg', source: 'assumption', note: `Payload of a ${type}: a typical figure (maximum gross weight minus the box's own weight), it varies by box and line.` },
];

/** THE table. Add a limit here and it appears in the flags, and a test lists every key in docs/records/REVIEW-LATER.md. */
export const CARGO_LIMITS: readonly CargoLimit[] = [
  ...box('20GP', 5.898, 2.352, 2.393, 2.34, 2.28, 28180),
  ...box('40GP', 12.032, 2.352, 2.393, 2.34, 2.28, 26700),
  ...box('40HC', 12.032, 2.352, 2.698, 2.34, 2.585, 26500),
  { key: 'trailer.inside_length', value: 13.6, unit: 'm', source: 'standard dimension', note: 'Load length of a standard semi-trailer: 13.6 m, the maximum of the EU rule on vehicle dimensions (Directive 96/53/EC).' },
  { key: 'trailer.inside_width', value: 2.48, unit: 'm', source: 'assumption', note: 'Inside width of a standard semi-trailer: a typical figure (the EU rule allows 2.55 m outside).' },
  { key: 'trailer.inside_height', value: 2.7, unit: 'm', source: 'assumption', note: 'Inside height of a standard trailer (varies by trailer type).' },
  { key: 'trailer.payload', value: 24000, unit: 'kg', source: 'assumption', note: 'Typical payload of a 40-tonne tractor and semi-trailer (varies by tractor).' },
  { key: 'fork.capacity', value: 2500, unit: 'kg', source: 'assumption', note: 'Typical lifting capacity of a warehouse forklift (a heavier piece needs a larger one).' },
  { key: 'reefer.set_min', value: -30, unit: 'degC', source: 'assumption', note: 'Coldest set point a typical reefer container holds.' },
  { key: 'reefer.set_max', value: 30, unit: 'degC', source: 'assumption', note: 'Warmest set point a typical reefer container holds.' },
];
export const limitValue = (key: string): number => {
  const l = CARGO_LIMITS.find((x) => x.key === key);
  if (!l) throw new Error(`no cargo limit ${key}`);
  return l.value;
};

/** The boxes the limits table knows, by the container type the RFQ carries. A type not in this list is compared with the largest standard box (40HC). */
export const KNOWN_BOXES = ['20GP', '40GP', '40HC'] as const;
export type KnownBox = (typeof KNOWN_BOXES)[number];
const BOX_ALIASES: Record<string, KnownBox> = { '20GP': '20GP', '20DC': '20GP', '20FT': '20GP', '20': '20GP', '40GP': '40GP', '40DC': '40GP', '40FT': '40GP', '40': '40GP', '40HC': '40HC', '40HQ': '40HC' };

/** What the flags are measured against: the RFQ's mode and its equipment's container type. */
export interface FitContext { mode: string | null; containerType: string | null; piecesTotal?: number }
type Reference = { kind: 'box'; box: KnownBox; label: string; length: number; width: number; height: number; doorW: number; doorH: number; payload: number }
  | { kind: 'trailer'; label: string; length: number; width: number; height: number; doorW: number; doorH: number; payload: number }
  | { kind: 'none' };

/** The box or trailer the stated figures are compared with; `none` for air (no dimension limit is held) and for a mode that is not known. */
export function referenceFor(ctx: FitContext): Reference {
  const mode = ctx.mode?.toUpperCase() ?? null;
  if (mode === 'AIR') return { kind: 'none' };
  if (mode === 'FTL' || mode === 'LTL') return { kind: 'trailer', label: 'a standard trailer', length: limitValue('trailer.inside_length'), width: limitValue('trailer.inside_width'), height: limitValue('trailer.inside_height'), doorW: limitValue('trailer.inside_width'), doorH: limitValue('trailer.inside_height'), payload: limitValue('trailer.payload') };
  const boxKey = (ctx.containerType ?? '').toUpperCase().replace(/[\s'’-]+/g, '');
  const b: KnownBox = BOX_ALIASES[boxKey] ?? '40HC';
  const k = (n: string) => limitValue(`box.${b}.${n}`);
  return { kind: 'box', box: b, label: `a ${b}`, length: k('inside_length'), width: k('inside_width'), height: k('inside_height'), doorW: k('door_width'), doorH: k('door_height'), payload: k('payload') };
}

// ── units ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const M_PER: Record<LengthUnit, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };
const KG_PER: Record<WeightUnit, number> = { kg: 1, t: 1000, lb: 0.45359237 };
export const toMetres = (v: number, u: LengthUnit): number => v * M_PER[u];
export const toKg = (v: number, u: WeightUnit): number => v * KG_PER[u];
export const toCelsius = (v: number, u: TempUnit | null): number => (u === 'F' ? ((v - 32) * 5) / 9 : v);
const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

// ── the flags ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const FLAG_KINDS = ['long_piece', 'heavy_piece', 'not_stackable', 'dangerous_goods', 'temperature'] as const;
export type FlagKindCargo = (typeof FLAG_KINDS)[number];

/**
 * One flag: a plain fact. `figure` is what the customer stated, `limit` the figure it is compared with (null when the fact has no limit to cross), both with their unit; `crosses` says whether the figure is over
 * the limit; `against` names what the limit belongs to ("a 40HC", "a standard trailer", "a warehouse forklift"); `limitKey` names the CARGO_LIMITS line and `source` its honesty mark. `evidence` is the customer's sentence.
 * The web puts the words around these (in English and Arabic): no sentence of advice exists anywhere.
 */
export interface CargoFlag {
  kind: FlagKindCargo;
  /** What the figure is, for the wording: 'length', 'width', 'height', 'weight', 'floor', 'un', 'temperature'. */
  what: 'length' | 'width' | 'height' | 'weight' | 'floor' | 'danger' | 'temperature';
  figure: { value: number | string; unit: string };
  limit: { value: number; unit: string } | null;
  against: string | null;
  /** What `against` is, as a code the screen words in both languages. */
  ref: { kind: 'box' | 'trailer' | 'forklift' | 'reefer'; box?: string } | null;
  limitKey: string | null;
  source: LimitSource | null;
  crosses: boolean;
  /** Extra plain facts for the words: the UN numbers and classes, or the temperature mode. */
  detail?: Record<string, unknown>;
  evidence: string;
}

/** The flags of the stated facts. A fact the customer did not state gives no flag; a stated size or weight that crosses no limit gives none either. Arithmetic only. */
export function cargoFlags(facts: CargoFacts | null | undefined, ctx: FitContext, pieces: { count?: number } = {}): CargoFlag[] {
  const out: CargoFlag[] = [];
  if (!facts) return out;
  const ref = referenceFor(ctx);
  const sz = facts.piece_size;
  if (sz && ref.kind !== 'none') {
    const sides: Array<{ what: 'length' | 'width' | 'height'; v: number | null; limit: number; limitKey: string }> = [
      { what: 'length', v: sz.value.length, limit: ref.length, limitKey: ref.kind === 'box' ? `box.${ref.box}.inside_length` : 'trailer.inside_length' },
      { what: 'width', v: sz.value.width, limit: ref.doorW, limitKey: ref.kind === 'box' ? `box.${ref.box}.door_width` : 'trailer.inside_width' },
      { what: 'height', v: sz.value.height, limit: ref.doorH, limitKey: ref.kind === 'box' ? `box.${ref.box}.door_height` : 'trailer.inside_height' },
    ];
    for (const s of sides) {
      if (s.v == null) continue;
      const m = r3(toMetres(s.v, sz.unit));
      if (m > s.limit) out.push({ kind: 'long_piece', what: s.what, figure: { value: m, unit: 'm' }, limit: { value: s.limit, unit: 'm' }, against: ref.label, ref: ref.kind === 'box' ? { kind: 'box', box: ref.box } : { kind: 'trailer' }, limitKey: s.limitKey, source: CARGO_LIMITS.find((l) => l.key === s.limitKey)!.source, crosses: true, evidence: sz.evidence });
    }
  }
  const wt = facts.piece_weight;
  if (wt) {
    const kg = r2(toKg(wt.value, wt.unit));
    const fork = limitValue('fork.capacity');
    if (kg > fork) out.push({ kind: 'heavy_piece', what: 'weight', figure: { value: kg, unit: 'kg' }, limit: { value: fork, unit: 'kg' }, against: 'a warehouse forklift', ref: { kind: 'forklift' }, limitKey: 'fork.capacity', source: 'assumption', crosses: true, evidence: wt.evidence });
    if (ref.kind !== 'none' && kg > ref.payload) out.push({ kind: 'heavy_piece', what: 'weight', figure: { value: kg, unit: 'kg' }, limit: { value: ref.payload, unit: 'kg' }, against: `the payload of ${ref.label}`, ref: ref.kind === 'box' ? { kind: 'box', box: ref.box } : { kind: 'trailer' }, limitKey: ref.kind === 'box' ? `box.${ref.box}.payload` : 'trailer.payload', source: 'assumption', crosses: true, evidence: wt.evidence });
  }
  const st = facts.stackable;
  if (st && st.value === false) {
    // the floor the pieces take in one layer, against the floor of the box: only when the size and the number of pieces are known
    const w = sz?.value.width, n = pieces.count ?? ctx.piecesTotal ?? null;
    if (sz && w != null && n && ref.kind !== 'none') {
      const area = r2(toMetres(sz.value.length, sz.unit) * toMetres(w, sz.unit) * n);
      const floor = r2(ref.length * ref.width);
      out.push({ kind: 'not_stackable', what: 'floor', figure: { value: area, unit: 'm2' }, limit: { value: floor, unit: 'm2' }, against: `the floor of ${ref.label}`, ref: ref.kind === 'box' ? { kind: 'box', box: ref.box } : { kind: 'trailer' }, limitKey: ref.kind === 'box' ? `box.${ref.box}.inside_length` : 'trailer.inside_length', source: 'assumption', crosses: area > floor, detail: { pieces: n }, evidence: st.evidence });
    } else out.push({ kind: 'not_stackable', what: 'floor', figure: { value: 'not stackable', unit: '' }, limit: null, against: null, ref: null, limitKey: null, source: null, crosses: false, evidence: st.evidence });
  }
  const dg = facts.dangerous_goods;
  if (dg) out.push({ kind: 'dangerous_goods', what: 'danger', figure: { value: [...dg.value.un.map((u) => `UN ${u}`), ...dg.value.classes.map((c) => `class ${c}`)].join(', '), unit: '' }, limit: null, against: null, ref: null, limitKey: null, source: null, crosses: false, detail: { un: dg.value.un, classes: dg.value.classes }, evidence: dg.evidence });
  const tp = facts.temperature;
  if (tp) {
    const lo = tp.value.min == null ? null : r2(toCelsius(tp.value.min, tp.unit)), hi = tp.value.max == null ? null : r2(toCelsius(tp.value.max, tp.unit));
    const minL = limitValue('reefer.set_min'), maxL = limitValue('reefer.set_max');
    const low = lo != null && lo < minL, high = hi != null && hi > maxL;
    const stated = lo != null || hi != null;
    const fig = lo != null && hi != null ? (lo === hi ? `${lo}` : `${lo} to ${hi}`) : lo != null ? `${lo}` : hi != null ? `${hi}` : tp.value.mode;
    const side = low ? { key: 'reefer.set_min', v: minL } : high ? { key: 'reefer.set_max', v: maxL } : null;
    out.push({
      kind: 'temperature', what: 'temperature', figure: { value: fig, unit: stated ? 'degC' : '' },
      limit: side ? { value: side.v, unit: 'degC' } : null, against: side ? 'the set range of a reefer container' : null, ref: side ? { kind: 'reefer' } : null, limitKey: side?.key ?? null, source: side ? 'assumption' : null, crosses: !!side,
      detail: { mode: tp.value.mode, min: lo, max: hi, reeferMin: minL, reeferMax: maxL, boxIsReefer: /^RF|^RH|REEFER/i.test(ctx.containerType ?? '') }, evidence: tp.evidence,
    });
  }
  return out;
}

// ── the words in a partner request (templated text, never a model) ──────────────────────────────────────────────────────────────────────────────────────────

/** The lines of the stated facts for the partner request: the stated figures only, never the customer's sentence (a sentence could name the customer). English; the Arabic request uses the same figures. */
export function cargoFactLines(facts: CargoFacts | null | undefined): { en: string[]; ar: string[] } {
  const en: string[] = [], ar: string[] = [];
  if (!facts) return { en, ar };
  const num = (n: number) => String(r3(n));
  const sz = facts.piece_size;
  if (sz) {
    const dims = [sz.value.length, sz.value.width, sz.value.height].filter((x): x is number => x != null).map(num).join(' x ');
    en.push(`Piece size: ${dims} ${sz.unit}`); ar.push(`أبعاد القطعة: ${dims} ${sz.unit}`);
  }
  const wt = facts.piece_weight;
  if (wt) { en.push(`Piece weight: ${num(wt.value)} ${wt.unit}`); ar.push(`وزن القطعة: ${num(wt.value)} ${wt.unit}`); }
  const st = facts.stackable;
  if (st) { en.push(st.value ? 'Stackable: yes' : 'Stackable: no'); ar.push(st.value ? 'قابلة للتكديس: نعم' : 'قابلة للتكديس: لا'); }
  const dg = facts.dangerous_goods;
  if (dg) {
    const parts = [...dg.value.un.map((u) => `UN ${u}`), ...dg.value.classes.map((c) => `class ${c}`)];
    en.push(`Dangerous goods: ${parts.length ? parts.join(', ') : 'yes (no UN number or class stated)'}`);
    ar.push(`بضائع خطرة: ${parts.length ? parts.join('، ') : 'نعم (لم يُذكر رقم UN أو الفئة)'}`);
  }
  const tp = facts.temperature;
  if (tp) {
    const u = tp.unit ? `°${tp.unit}` : '';
    const t = tp.value.min != null && tp.value.max != null ? (tp.value.min === tp.value.max ? `${num(tp.value.min)}${u}` : `${num(tp.value.min)} to ${num(tp.value.max)}${u}`) : tp.value.min != null ? `${num(tp.value.min)}${u}` : tp.value.max != null ? `${num(tp.value.max)}${u}` : tp.value.mode;
    en.push(`Temperature: ${t}`); ar.push(`درجة الحرارة: ${t}`);
  }
  return { en, ar };
}

/** What a stored `rfq.cargo_facts` value may hold: each key is one of the five, with the shape its fact needs. Anything else is dropped (the column holds what the rules, the model and the rules together, or a person put there; the "check this" items under `to_check` are never returned here: cleanCargoChecks). */
export function cleanCargoFacts(raw: unknown): CargoFacts {
  const out: CargoFacts = {};
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, any>;
  const ev = (x: any) => clipEvidence(String(x?.evidence ?? ''));
  const how = (x: any): CargoHow => ((CARGO_HOWS as readonly string[]).includes(x?.how) ? x.how : 'read_by_rules');
  const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const LU: LengthUnit[] = ['mm', 'cm', 'm', 'in', 'ft'], WU: WeightUnit[] = ['kg', 't', 'lb'];
  const s = r.piece_size;
  if (s && n(s.value?.length) && LU.includes(s.unit)) out.piece_size = { value: { length: s.value.length, width: n(s.value.width), height: n(s.value.height) }, unit: s.unit, evidence: ev(s), how: how(s) };
  const w = r.piece_weight;
  if (w && n(w.value) && WU.includes(w.unit)) out.piece_weight = { value: w.value, unit: w.unit, evidence: ev(w), how: how(w) };
  const k = r.stackable;
  if (k && typeof k.value === 'boolean') out.stackable = { value: k.value, unit: null, evidence: ev(k), how: how(k) };
  const d = r.dangerous_goods;
  if (d && d.value && Array.isArray(d.value.un) && Array.isArray(d.value.classes)) out.dangerous_goods = { value: { un: d.value.un.map(String).filter((x: string) => /^\d{4}$/.test(x)).slice(0, 10), classes: d.value.classes.map(String).filter((x: string) => /^[1-9](\.\d)?$/.test(x)).slice(0, 10) }, unit: null, evidence: ev(d), how: how(d) };
  const t = r.temperature;
  if (t && t.value && ['range', 'controlled', 'chilled', 'frozen'].includes(t.value.mode)) out.temperature = { value: { min: typeof t.value.min === 'number' ? t.value.min : null, max: typeof t.value.max === 'number' ? t.value.max : null, mode: t.value.mode }, unit: t.unit === 'F' ? 'F' : t.unit === 'C' ? 'C' : null, evidence: ev(t), how: how(t) };
  return out;
}

// ── model and rules: the cross-check (round 3.3; owner's order, decisions 44a and 49) ──────────────────────────────────────────────────────────────────────

/** Is a person to look at this fact, and why: the model and the rules read different values, or only one of the two read it at all. */
export type CargoCheckWhy = 'differ' | 'model_only' | 'rules_only';
/** One "check this" item: the readings of one fact that were NOT shown as a fact. The person confirms one reading (it becomes the fact, `confirmed_by_person`) or removes the item. */
export type CargoCheck<K extends CargoFactKey = CargoFactKey> = { why: CargoCheckWhy; model?: NonNullable<CargoFacts[K]>; rules?: NonNullable<CargoFacts[K]> };
export type CargoChecks = { [K in CargoFactKey]?: CargoCheck<K> };
/** Where the checks are kept: one key of the same `rfq.cargo_facts` object (cleanCargoFacts never returns it, so nothing that reads the facts ever sees a check as a fact). */
export const CARGO_CHECKS_KEY = 'to_check';

const near = (a: number | null | undefined, b: number | null | undefined): boolean => (a == null || b == null ? a == null && b == null : Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 0.01));
const sameSet = (a: string[], b: string[]): boolean => { const x = new Set(a.map((v) => v.trim().toUpperCase())), y = new Set(b.map((v) => v.trim().toUpperCase())); return x.size === y.size && [...x].every((v) => y.has(v)); };

/** Do two readings of one fact say the same thing? Units are converted first (120 cm = 1.2 m; 1 t = 1000 kg; 46.4 F = 8 C), figures within 1 percent. Arithmetic only. */
export function sameCargoFact<K extends CargoFactKey>(key: K, a: NonNullable<CargoFacts[K]>, b: NonNullable<CargoFacts[K]>): boolean {
  switch (key) {
    case 'piece_size': {
      const x = a as PieceSizeFact, y = b as PieceSizeFact, m = (v: number | null, u: LengthUnit) => (v == null ? null : toMetres(v, u));
      return near(m(x.value.length, x.unit), m(y.value.length, y.unit)) && near(m(x.value.width, x.unit), m(y.value.width, y.unit)) && near(m(x.value.height, x.unit), m(y.value.height, y.unit));
    }
    case 'piece_weight': { const x = a as PieceWeightFact, y = b as PieceWeightFact; return near(toKg(x.value, x.unit), toKg(y.value, y.unit)); }
    case 'stackable': return (a as StackableFact).value === (b as StackableFact).value;
    case 'dangerous_goods': { const x = a as DangerousGoodsFact, y = b as DangerousGoodsFact; return sameSet(x.value.un, y.value.un) && sameSet(x.value.classes, y.value.classes); }
    case 'temperature': {
      const x = a as TemperatureFact, y = b as TemperatureFact, c = (v: number | null, u: TempUnit | null) => (v == null ? null : toCelsius(v, u));
      const figures = x.value.min != null || x.value.max != null || y.value.min != null || y.value.max != null;
      return figures ? near(c(x.value.min, x.unit), c(y.value.min, y.unit)) && near(c(x.value.max, x.unit), c(y.value.max, y.unit)) : x.value.mode === y.value.mode;
    }
    default: return false;
  }
}

/** What a stored `rfq.cargo_facts.to_check` may hold: each reading cleaned like a fact (cleanCargoFacts), the reason one of the three. Anything else is dropped. */
export function cleanCargoChecks(raw: unknown): CargoChecks {
  const out: CargoChecks = {};
  const tc = raw && typeof raw === 'object' ? (raw as Record<string, any>)[CARGO_CHECKS_KEY] : null;
  if (!tc || typeof tc !== 'object') return out;
  const model = cleanCargoFacts(Object.fromEntries(CARGO_FACT_KEYS.map((k) => [k, tc[k]?.model])));
  const rules = cleanCargoFacts(Object.fromEntries(CARGO_FACT_KEYS.map((k) => [k, tc[k]?.rules])));
  for (const k of CARGO_FACT_KEYS) {
    const why = tc[k]?.why;
    if (!['differ', 'model_only', 'rules_only'].includes(why)) continue;
    const m = model[k], r = rules[k];
    if (!m && !r) continue;
    (out as Record<string, CargoCheck>)[k] = { why, ...(m ? { model: { ...m, how: 'read_by_model' } } : {}), ...(r ? { rules: { ...r, how: 'read_by_rules' } } : {}) } as CargoCheck;
  }
  return out;
}
