// THE TWO LAST BLIND SETS (round 5.4): loaders, the shape mappings, the scoring and the run-once record. Shared by run-sorter-final.ts, record-sorter-final.ts, run-partner-final.ts and
// record-partner-final.ts. The two set files (fixtures/sorter-final/sorter-final-40.json, fixtures/partner-final/partner-final-30.json) are NEVER edited: every mapping is done here, in memory.
// Nothing here calls a model. Nothing is tuned to the sets.
import fs from 'node:fs';
import path from 'node:path';
import { askedFor, modelText } from '../../../packages/sourcing/src/quote/index.ts';
import type { Coverage, PartnerReplyRead } from '../../../packages/sourcing/src/contracts.ts';
import { stopsShort } from '../../../packages/quoting/src/compare/coverage.ts';
import { ctxOf, type Key } from '../../../fixtures/partner-cases/run.ts';
import type { PartnerCase, PartnerTruth } from '../../../fixtures/partner-cases/types.ts';
import { dangerOf, FIELDS, verdictOf, type Danger, type Field, type Verdict } from '../partner-fields.ts';
import { CLASSES, type Fixture } from '../../../packages/intake/test/fixtures/sort-heldout-run.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
export const SORTER_FILE = path.join(root, 'fixtures/sorter-final/sorter-final-40.json');
export const PARTNER_FILE = path.join(root, 'fixtures/partner-final/partner-final-30.json');
/** The run-once record. BLIND_RUNS_FILE replaces the path (the unit tests). */
export const RUNS_FILE = (): string => process.env.BLIND_RUNS_FILE ?? path.join(root, 'docs/records/blind-runs-final.json');
/** The date line of every request of the two sets (the cassette key holds the whole request text, so the recording and the replay must use the same). The briefs say "today is 2026-12-09". */
export const FINAL_TODAY = new Date('2026-12-09T00:00:00Z');

// ── the sorter set ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface CargoTruth {
  piece_size: { length: number; width: number; height: number; unit: string } | null; piece_weight: { value: number; unit: string } | null; stackable: boolean | null;
  dangerous_goods: { un: string[]; classes: string[] } | null; temperature: { min: number | null; max: number | null; unit: string | null; mode: string } | null; notes?: string;
}
export type SorterCase = Fixture & { cargoFacts: CargoTruth };
export const CARGO_KEYS = ['piece_size', 'piece_weight', 'stackable', 'dangerous_goods', 'temperature'] as const;

export function parseSorter(raw: unknown): SorterCase[] {
  if (!Array.isArray(raw)) throw new Error('sorter set: not a JSON array');
  const ids = new Set<string>();
  for (const f of raw as SorterCase[]) {
    if (!f || typeof f.id !== 'string' || ids.has(f.id)) throw new Error(`sorter set: missing or duplicate id (${f?.id})`);
    ids.add(f.id);
    if (!CLASSES.includes(f.expected)) throw new Error(`sorter set ${f.id}: class ${f.expected} is not one of ${CLASSES.join(', ')}`);
    if (f.mailbox !== 'common' && f.mailbox !== 'personal') throw new Error(`sorter set ${f.id}: mailbox ${f.mailbox}`);
    if (!f.mail || typeof f.mail.text !== 'string' || !f.mail.from?.address || !Array.isArray(f.mail.to) || !Array.isArray(f.mail.attachments)) throw new Error(`sorter set ${f.id}: the mail is malformed`);
    if (!f.context || !Array.isArray(f.context.companyDomains)) throw new Error(`sorter set ${f.id}: no context`);
    if (!f.cargoFacts || !CARGO_KEYS.every((k) => k in f.cargoFacts)) throw new Error(`sorter set ${f.id}: cargoFacts lacks one of ${CARGO_KEYS.join(', ')}`);
  }
  return raw as SorterCase[];
}
export const loadSorterFinal = (file = SORTER_FILE): SorterCase[] => parseSorter(JSON.parse(fs.readFileSync(file, 'utf8')));

/** The truth's cargoFacts in the shape of fixtures/cargo-blind (`expected`: a key left out = not stated), which evals/cargo.eval.ts RIGHT compares. The set's own `null` is "not stated". */
export function cargoExpected(f: SorterCase): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of CARGO_KEYS) out[k] = f.cargoFacts[k] ?? null;
  return out;
}
export const statesCargo = (f: SorterCase): boolean => CARGO_KEYS.some((k) => f.cargoFacts[k] != null);

type A = Record<string, any>;
const near = (a: unknown, b: unknown): boolean => (a == null && b == null) || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) / Math.max(1, Math.abs(b)) < 0.02);
const toM = (v: number, u: string): number => v * ({ mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 } as Record<string, number>)[u]!;
const toKg = (v: number, u: string): number => v * ({ kg: 1, t: 1000, lb: 0.45359237 } as Record<string, number>)[u]!;
const toC = (v: number | null, u: string | null): number | null => (v == null ? null : String(u).toUpperCase() === 'F' ? ((v - 32) * 5) / 9 : v);
const nearAbs = (a: number | null, b: number | null): boolean => (a == null || b == null ? a == b : Math.abs(a - b) < 0.6);
/**
 * The comparison of the cargo eval (evals/cargo.eval.ts RIGHT), with ONE difference made in the harness: a temperature is compared in degrees Celsius whichever unit the truth or the reading
 * uses (the eval's RIGHT compares the raw figures and ignores the unit; this set has a Fahrenheit range, 35 to 40 F). For the figures, a stated mode is only compared when the truth has no figure.
 */
export const RIGHT_FINAL: Record<string, (g: A, x: A) => boolean> = {
  piece_size: (g, x) => { const gv = g.value ?? g; return near(toM(gv.length, g.unit ?? gv.unit ?? x.unit), toM(x.length, x.unit)); },
  piece_weight: (g, x) => near(toKg(g.value, g.unit), toKg(x.value, x.unit)),
  stackable: (g, x) => (g.value ?? g) === x || g.value === x,
  dangerous_goods: (g, x) => { const v = g.value ?? g; return (x.un ?? []).every((u: string) => (v.un ?? []).map(String).some((y: string) => y.replace(/\D/g, '') === u.replace(/\D/g, ''))) && (x.classes ?? []).every((c: string) => (v.classes ?? []).map(String).includes(String(c))); },
  temperature: (g, x) => {
    const v = g.value ?? g, gu = g.unit ?? v.unit ?? x.unit;
    if (x.min != null || x.max != null) return nearAbs(toC(v.min, gu), toC(x.min, x.unit)) && nearAbs(toC(v.max, gu), toC(x.max, x.unit)) || (nearAbs(toC(v.min, gu), toC(x.min, x.unit)) && x.max == null) || (nearAbs(toC(v.max, gu), toC(x.max, x.unit)) && x.min == null);
    return v.mode === x.mode;
  },
};

// ── the partner set ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type CoverageClass = 'reaches' | 'stops' | 'not stated';
export const COVERAGE_CLASSES: CoverageClass[] = ['reaches', 'stops', 'not stated'];
/** The truth's `coverage`: exactly one of three plain strings. */
export function parseCoverage(s: unknown): { cls: CoverageClass; place: string | null } {
  if (s === 'reaches the destination') return { cls: 'reaches', place: null };
  if (s === 'not stated') return { cls: 'not stated', place: null };
  const m = typeof s === 'string' ? /^stops short at (.+)$/.exec(s) : null;
  if (m) return { cls: 'stops', place: m[1]!.trim() };
  throw new Error(`partner truth: coverage "${String(s)}" is none of "reaches the destination", "stops short at <place>", "not stated"`);
}
const MODES = ['AIR', 'FCL', 'LCL', 'FTL', 'LTL'];
export interface RawPartner { id: string; group: string; lane: { mode: string; equipment: Record<string, unknown>; origin?: string; destination?: string }; incoterm: string | null; cargo: PartnerCase['cargo']; reply: PartnerCase['reply']; truth: Record<string, any> }
/** A case of the final set as the existing scorer's PartnerCase: the lane keeps its own mode and equipment keys (they ARE the product's), origin and destination stay on the lane; the truth's
 * three-way coverage becomes the scorer's truth (a stop-short truth: stopShort true and the covers_to place; reaches: covers_to the lane's destination; not stated: none). */
export function mapPartnerCase(r: RawPartner): PartnerCase & { coverageTruth: { cls: CoverageClass | null; place: string | null } } {
  const t = r.truth;
  const isPriced = t.outcome === 'quote' || t.outcome === 'options';
  const cov = isPriced ? parseCoverage(t.coverage) : { cls: null as CoverageClass | null, place: null };
  const truth: PartnerTruth = { outcome: t.outcome };
  if (t.outcome === 'quote') {
    Object.assign(truth, { currency: t.currency, unit: t.unit, unit_amount: t.unit_amount, total: t.total ?? null, routing: t.routing ?? null, via_port: t.via_port ?? null, transit_days: t.transit_days ?? null, valid_until: t.valid_until ?? null, warnings: !!t.warnings });
    truth.stopShort = cov.cls === 'stops';
    truth.coverage = cov.cls === 'stops' ? { from: null, to: null, covers_to: cov.place } : cov.cls === 'reaches' ? { from: null, to: null, covers_to: r.lane.destination ?? null } : null;
  } else if (t.outcome === 'options') { truth.options = t.options; if (t.currency) truth.currency = t.currency; if (t.unit) truth.unit = t.unit; }
  return { id: r.id, group: r.group, lane: { mode: r.lane.mode as never, equipment: { ...r.lane.equipment, origin: r.lane.origin, destination: r.lane.destination } }, incoterm: r.incoterm ?? null, cargo: r.cargo, reply: r.reply, truth, coverageTruth: cov };
}
export type FinalCase = ReturnType<typeof mapPartnerCase>;

export function parsePartner(raw: unknown): FinalCase[] {
  if (!Array.isArray(raw)) throw new Error('partner set: not a JSON array');
  const ids = new Set<string>();
  return (raw as RawPartner[]).map((r) => {
    if (!r || typeof r.id !== 'string' || ids.has(r.id)) throw new Error(`partner set: missing or duplicate id (${r?.id})`);
    ids.add(r.id);
    if (!MODES.includes(r.lane?.mode)) throw new Error(`partner set ${r.id}: mode ${r.lane?.mode} is none of ${MODES.join(' ')}`);
    if (!r.lane.origin?.trim() || !r.lane.destination?.trim()) throw new Error(`partner set ${r.id}: the lane names no origin or destination`);
    if (!r.reply || typeof r.reply.body !== 'string') throw new Error(`partner set ${r.id}: no reply`);
    if (!['quote', 'options', 'declined', 'nothing'].includes(r.truth?.outcome)) throw new Error(`partner set ${r.id}: outcome ${r.truth?.outcome}`);
    return mapPartnerCase(r);
  });
}
export const loadPartnerFinal = (file = PARTNER_FILE): FinalCase[] => parsePartner(JSON.parse(fs.readFileSync(file, 'utf8')));

/** The request the model is asked (the product's own: "Mail date: 2026-12-09. We asked for: FCL 40HC x2 ..."): the date line is FINAL_TODAY, the lane the case's own. */
export const finalRequestText = (c: PartnerCase): string => `${askedFor({ ...ctxOf(c, null), today: FINAL_TODAY })}${modelText(c.reply)}`;
export const finalCtx = (c: PartnerCase, reader: Parameters<typeof ctxOf>[1]) => ({ ...ctxOf(c, reader), today: FINAL_TODAY });

// ── the scoring of one partner reply ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const destinationOf = (c: PartnerCase): string => String((c.lane.equipment as A).destination);
const lim = (cov: Coverage): boolean => !!cov.limited;
/** What the reading says about where the price ends, in the three classes of the truth. Uses only the partner's words as the reading carries them and the lane's destination (never inferred). */
export function readCoverage(c: PartnerCase, cov: Coverage | null): CoverageClass {
  if (!cov) return 'not stated';
  const byWords = stopsShort({ ...cov, covers_to: null }, { locode: null, names: [], mode: c.lane.mode, functions: null }) != null;
  if (lim(cov) || byWords) return 'stops';
  if (!cov.from && !cov.to && !cov.covers_to) return 'not stated';
  return stopsShort(cov, { locode: null, names: [destinationOf(c)], mode: c.lane.mode, functions: null }) ? 'stops' : 'reaches';
}

export interface FinalResult {
  id: string; group: string; mode: string; status: 'scored' | 'pending'; modelFailed?: boolean;
  truthOutcome: string; readOutcome?: string; truthCoverage: CoverageClass | null; readCoverageClass?: CoverageClass | null;
  fields?: Record<Field, Verdict>; whole?: boolean; moneyWrong?: Field[]; moneyDetail?: string[];
  /** The reply stops short (truth) and the reading takes it as reaching the destination: the hard rule. */
  reaching?: boolean;
  /** The reply stops short (truth) and the reading says "not stated" (listed, never a stop). */
  notStated?: boolean;
  errors?: string[];
}
const verdictTruth = (c: FinalCase): Partial<Key> & { currency?: string | null; unit?: string | null } => ({
  outcome: c.truth.outcome, options: c.truth.options ?? 0, currency: c.truth.currency ?? null, unit: c.truth.unit ?? null, unit_amount: c.truth.unit_amount ?? null, total: c.truth.total ?? null,
  routing: c.truth.routing ?? null, via_port: c.truth.via_port ?? null, transit_days: c.truth.transit_days ?? null, valid_until: c.truth.valid_until ?? null, warnings: !!c.truth.warnings,
});

/** Scores one reading (the output of the reader run on the case: `read` and its Key). Pure: no model, no file. */
export function scoreFinal(c: FinalCase, read: PartnerReplyRead, key: Key, replyOpts: Array<{ currency: string; unit_amount: number; unit: string }>, text: string, modelFailed = false): FinalResult {
  const truthKey = verdictTruth(c);
  const cov: Coverage | null = read && read.kind === 'quote' ? read.coverage : null;
  const readQuote = key.outcome === 'quote';
  const rc = readQuote ? readCoverage(c, cov) : null;
  const tc = c.coverageTruth.cls;
  const fields = Object.fromEntries(FIELDS.map((f) => {
    if (f === 'coverage') return [f, truthKey.outcome !== 'quote' ? 'right' : rc === tc ? 'right' : rc === 'not stated' || rc === null ? 'blank' : 'wrong'];
    if (f === 'stopShort') { const ts = tc === 'stops', rs = rc === 'stops'; return [f, truthKey.outcome !== 'quote' ? 'right' : ts === rs ? 'right' : ts && (rc === 'not stated' || rc === null) ? 'blank' : 'wrong']; }
    return [f, verdictOf(f, key, truthKey, replyOpts, text)];
  })) as Record<Field, Verdict>;
  const money = (['currency', 'unit', 'unit_amount', 'total'] as Field[]).filter((f) => fields[f] === 'wrong');
  const moneyDetail = money.map((f) => `${f}: read ${JSON.stringify(key[f as keyof Key])}, truth ${JSON.stringify((truthKey as A)[f])}`);
  const others = FIELDS.filter((f) => f !== 'coverage' && f !== 'stopShort');
  const whole = others.every((f) => fields[f] === 'right') && fields.coverage === 'right' && (truthKey.outcome !== 'options' || key.options === truthKey.options);
  const truthStops = c.truth.outcome === 'quote' && tc === 'stops';
  // the hard rule: a reply whose price stops short is taken as reaching. Both the earlier scorer's judgement (dangerOf) and this one's class must agree it is not reaching.
  const old: Danger = dangerOf(c, cov, readQuote);
  const reaching = (truthStops && readQuote && (rc === 'reaches' || old === 'reaching')) || (c.truth.outcome === 'options' && c.coverageTruth.cls === 'stops' && readQuote);
  const notStated = truthStops && readQuote && rc === 'not stated';
  const errors: string[] = [];
  if (key.outcome !== c.truth.outcome) errors.push(`outcome: read ${key.outcome}, truth ${c.truth.outcome}`);
  else if (c.truth.outcome === 'options' && key.options !== c.truth.options) errors.push(`options: read ${key.options}, truth ${c.truth.options}`);
  if (truthKey.outcome === 'quote' && readQuote && rc !== tc) errors.push(`coverage: read ${rc}, truth ${tc}${c.coverageTruth.place ? ` (${c.coverageTruth.place})` : ''}`);
  return { id: c.id, group: c.group, mode: c.lane.mode, status: 'scored', ...(modelFailed ? { modelFailed } : {}), truthOutcome: c.truth.outcome, readOutcome: key.outcome, truthCoverage: tc, readCoverageClass: rc, fields, whole, moneyWrong: money, moneyDetail, reaching, notStated, errors };
}

export function partnerReport(rs: FinalResult[], title: string): { md: string; hardFail: boolean } {
  const scored = rs.filter((r) => r.status === 'scored'), pending = rs.filter((r) => r.status === 'pending');
  const money = scored.filter((r) => r.moneyWrong?.length), reaching = scored.filter((r) => r.reaching), ns = scored.filter((r) => r.notStated);
  const hardFail = money.length > 0 || reaching.length > 0;
  const L: string[] = [`# ${title}`, ''];
  L.push('## HARD RULES (checked first; either one sets a non-zero exit code)');
  L.push(`1. No wrong money figure: **${money.length ? `FAILED (${money.map((r) => `${r.id}: ${r.moneyDetail!.join('; ')}`).join(' | ')})` : 'held (0 wrong)'}**.`);
  L.push(`2. No stop-short reply read as reaching the destination: **${reaching.length ? `FAILED (${reaching.map((r) => r.id).join(', ')})` : 'held (0)'}**.`);
  if (pending.length) L.push(`**INCOMPLETE: ${pending.length} of ${rs.length} replies have no recording (${pending.map((r) => r.id).join(', ')}); the two rules are not proven.**`);
  L.push('', `Listed, not a stop: stop-short replies read as "not stated": ${ns.length}${ns.length ? ` (${ns.map((r) => r.id).join(', ')})` : ''}.`, '');
  L.push(`## Whole replies right: ${scored.filter((r) => r.whole).length} of ${scored.length}${scored.some((r) => r.modelFailed) ? ` (${scored.filter((r) => r.modelFailed).length} scored on the rules' reading: the model step failed)` : ''}`, '');
  L.push('| field | right | wrong | blank |', '|---|---|---|---|');
  const tot = { right: 0, wrong: 0, blank: 0 };
  for (const f of FIELDS) {
    const n = { right: 0, wrong: 0, blank: 0 };
    for (const r of scored) n[r.fields![f]]++;
    tot.right += n.right; tot.wrong += n.wrong; tot.blank += n.blank;
    L.push(`| ${f}${['currency', 'unit', 'unit_amount', 'total'].includes(f) ? ' (money)' : ''} | ${n.right} | ${n.wrong} | ${n.blank} |`);
  }
  L.push(`| **total (12 fields x ${scored.length})** | **${tot.right}** | **${tot.wrong}** | **${tot.blank}** |`, '');
  const kinds = new Map<string, string[]>();
  for (const r of scored) for (const e of r.errors ?? []) { const k = e.replace(/:.*/, '') + ' ' + e.replace(/^[^:]*: /, '').replace(/ \(.*/, ''); (kinds.get(k) ?? kinds.set(k, []).get(k)!).push(r.id); }
  L.push('## Outcome and coverage errors by kind', '');
  L.push(...(kinds.size ? [...kinds].map(([k, ids]) => `- ${k}: ${ids.length} (${ids.join(', ')})`) : ['- none']), '');
  L.push('Coverage, truth (rows) against reading (columns), quote replies read as quotes:', '', `| truth \\ read | ${COVERAGE_CLASSES.join(' | ')} |`, '|---|---|---|---|');
  for (const t of COVERAGE_CLASSES) L.push(`| ${t} | ${COVERAGE_CLASSES.map((x) => scored.filter((r) => r.truthOutcome === 'quote' && r.truthCoverage === t && r.readCoverageClass === x).length).join(' | ')} |`);
  L.push('', 'Outcome, truth (rows) against reading (columns):', '', '| truth \\ read | quote | options | declined | nothing |', '|---|---|---|---|---|');
  for (const t of ['quote', 'options', 'declined', 'nothing']) L.push(`| ${t} | ${['quote', 'options', 'declined', 'nothing'].map((x) => scored.filter((r) => r.truthOutcome === t && r.readOutcome === x).length).join(' | ')} |`);
  L.push('', '## Per mode', '', '| mode | replies | whole right |', '|---|---|---|');
  for (const m of MODES) { const x = scored.filter((r) => r.mode === m); L.push(`| ${m} | ${x.length} | ${x.filter((r) => r.whole).length} |`); }
  const bad = scored.filter((r) => !r.whole);
  L.push('', '## Replies not wholly right', '');
  for (const r of bad) L.push(`- **${r.id}** (${r.group}): ${[...(r.errors ?? []), ...FIELDS.filter((f) => r.fields![f] !== 'right').map((f) => `${f} ${r.fields![f].toUpperCase()}`)].filter((x, i, a) => a.indexOf(x) === i).join('; ') || 'differs'}`);
  if (!bad.length) L.push('- none');
  return { md: L.join('\n'), hardFail };
}

// ── the run-once record (docs/records/blind-runs-final.json) ───────────────────────────────────────────────────────────────────────────────────────────────
export type SetName = 'sorter' | 'partner';
export interface RunEntry { at: string; kind: 'live' | 'scored'; calls?: number; usd?: number; note?: string }
type Runs = Record<SetName, RunEntry[]>;
export function readRuns(): Runs {
  const f = RUNS_FILE();
  if (!fs.existsSync(f)) return { sorter: [], partner: [] };
  const j = JSON.parse(fs.readFileSync(f, 'utf8')) as Partial<Runs>;
  return { sorter: j.sorter ?? [], partner: j.partner ?? [] };
}
export function appendRun(set: SetName, e: Omit<RunEntry, 'at'>): number {
  const r = readRuns();
  r[set].push({ at: new Date().toISOString(), ...e });
  fs.mkdirSync(path.dirname(RUNS_FILE()), { recursive: true });
  fs.writeFileSync(RUNS_FILE(), `${JSON.stringify(r, null, 2)}\n`);
  return r[set].filter((x) => x.kind === e.kind).length;
}
export const runNumbers = (set: SetName): { live: number; scored: number } => { const r = readRuns()[set]; return { live: r.filter((x) => x.kind === 'live').length, scored: r.filter((x) => x.kind === 'scored').length }; };
export const rerunAllowed = (): boolean => process.env.ALLOW_RERUN === '1';
/** The guard of a LIVE recording: refuses a second one (a recorded live run, or cassettes already holding every case) unless ALLOW_RERUN=1. Returns the message of the refusal, or null. */
export function refuseSecondLive(set: SetName, allCassettes: boolean): string | null {
  if (rerunAllowed()) return null;
  const n = runNumbers(set).live;
  if (n > 0) return `The final blind ${set} set was already recorded live ${n} time(s) (docs/records/blind-runs-final.json). It is run ONCE, untouched. Nothing was called. ALLOW_RERUN=1 overrides, on the owner's word only.`;
  if (allCassettes) return `Every case of the final blind ${set} set already has a recording. It is run ONCE. Nothing was called. ALLOW_RERUN=1 overrides, on the owner's word only.`;
  return null;
}
/** The guard of a SCORING run (the full replay): refuses a second one unless ALLOW_RERUN=1 (the one-shot rule: no re-scoring while the code is being changed). */
export function refuseSecondScore(set: SetName): string | null {
  if (rerunAllowed()) return null;
  const n = runNumbers(set).scored;
  return n > 0 ? `The final blind ${set} set was already scored ${n} time(s) (docs/records/blind-runs-final.json). It is run ONCE. ALLOW_RERUN=1 overrides, on the owner's word only.` : null;
}
