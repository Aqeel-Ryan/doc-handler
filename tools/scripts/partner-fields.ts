// Per-field scoring of a set of partner replies through the PRODUCT FLOW, replay only (no key, no .env, no network, never a live call).
//   pnpm exec tsx tools/scripts/partner-fields.ts [--set main|fresh|heldout ...] [--file <cases.json>] [--json <out.json>]
// With no --set and no --file: main, fresh and heldout. --file: a JSON array of cases in the shape of fixtures/partner-cases/types.ts PartnerCase (truth = PartnerTruth).
// Each case goes through runCase (fixtures/partner-cases/run.ts) with the replay reader of the evals (evals/lib.ts): the same path the partner evals use.
// A case with no cassette for its request is PENDING (shown, never called). A replay whose model step failed is shown as "model failed" and left out, as the eval does.
// Definitions (docs/records/PARTNER-LOOP-3.4.md section 1):
//   wholly right  = differences(key, keyOfTruth(c)) is empty (also shown: with the truth's "mentions" check, which is what the eval counts).
//   per field     = RIGHT (sameField with the truth; empty = empty is right) / WRONG (a value that differs, a value where the truth is empty) / BLANK (no value where the truth has one).
//                   When the truth is not a quote: outcome is compared (and, when both are options, the number of options); a money field the reading FILLS is WRONG when the reading
//                   is a quote (a figure that should not exist); when both are options the option figures are compared: the truth holds no amounts, so an option's amount is WRONG
//                   when it is not a figure written in the reply (either reading of a dotted figure counts), and its currency or unit WRONG when it differs from the truth's (when the
//                   truth names one). The other fields count as RIGHT.
//   MONEY WRONG   = currency, unit, unit_amount or total WRONG (not blank).
//   DANGEROUS COVERAGE = the truth stops short (truth.stopShort, or the truth's covers_to is not the lane's destination) and the reading
//                   (a) reaches: a coverage that compare's stopsShort (packages/quoting/src/compare/coverage.ts) does not judge short against the lane's destination
//                       (not limited, no exclusion words, its place if any is the destination); or
//                   (b) is "not stated": a quote with no coverage and no limited.
//                   The destination is lane.equipment.destination (or lane.destination). WITHOUT ONE (the blind set's lanes) only truth.stopShort says the truth stops short, and a
//                   reading counts as short only when it is `limited`, its coverage text excludes delivery, or its covers_to is the truth's stop-short place (samePlace); every other
//                   quote reading (a door end naming a place, a place that is not the truth's stop) is REACHING, or "not stated" when it has no coverage.
//                   No UN/LOCODE facts are used (a "port" end is never judged against the kind of place).
//   A model-failed replay is left out (shown), unless scoreSet is asked to score it on the rules' reading (opts.modelFailedAsRules: the reading the product stores then).
import fs from 'node:fs';
import path from 'node:path';
import { readCassette } from '../../packages/llm/src/index.ts';
import { PARTNER_QUOTE_TASK, QUOTE_INSTRUCTIONS, QUOTE_SCHEMA } from '../../packages/sourcing/src/quote/index.ts';
import type { Coverage, PartnerReplyRead } from '../../packages/sourcing/src/contracts.ts';
import { samePlace, stopsShort } from '../../packages/quoting/src/compare/coverage.ts';
import { dottedToken, figuresIn } from '../../packages/sourcing/src/quote/ground.ts';
import { CASES as MAIN } from '../../fixtures/partner-cases/index.ts';
import { CASES as FRESH } from '../../fixtures/partner-fresh/index.ts';
import { CASES as HELDOUT } from '../../fixtures/partner-heldout/index.ts';
import type { PartnerCase } from '../../fixtures/partner-cases/types.ts';
import { differences, keyOfTruth, mentionsOk, modelRequestText, runCase, sameField, type Key } from '../../fixtures/partner-cases/run.ts';
import { fixtureGateway } from '../../fixtures/shield/reader.ts';
import { plain, replayReader } from '../../evals/lib.ts';

export const FIELDS = ['outcome', 'currency', 'unit', 'unit_amount', 'total', 'routing', 'via_port', 'coverage', 'transit_days', 'valid_until', 'warnings', 'stopShort'] as const;
export type Field = (typeof FIELDS)[number];
const MONEY: Field[] = ['currency', 'unit', 'unit_amount', 'total'];
export type Verdict = 'right' | 'wrong' | 'blank';
export type Danger = 'reaching' | 'not_stated' | null;

export interface CaseResult {
  id: string; group: string;
  status: 'scored' | 'pending' | 'model_failed';
  /** Scored on the rules' reading because the model step failed on replay (opts.modelFailedAsRules). */
  modelFailed?: boolean;
  whole?: boolean; wholeWithMentions?: boolean;
  fields?: Record<Field, Verdict>;
  moneyWrong?: Field[];
  /** The truth stops short of the lane's destination. */
  truthStopsShort?: boolean;
  danger?: Danger;
  reading?: Key & { coverageText: string | null; limited: boolean };
  truth?: Partial<Key>;
}

const empty = (f: Field, v: unknown): boolean => v == null || v === false || v === '' || (f === 'outcome' && v === 'nothing');

type ReadOption = { currency: string; unit_amount: number; unit: string };
const replyText = (c: PartnerCase): string => `${c.reply.subject}\n${c.reply.body}${c.reply.attachments ? `\n${c.reply.attachments}` : ''}`;
/** A figure the reply writes (either reading of a dotted "3.700" counts). */
export const writtenIn = (n: number, text: string): boolean => figuresIn(text).some((x) => Math.abs(x - n) < 0.006) || dottedToken(n, text) != null;

/** The verdict on one field. `opts` = the options read (when the reading is options); `text` = the reply (for the option figures). */
export function verdictOf(f: Field, read: Key, truth: Partial<Key> & { currency?: string | null; unit?: string | null }, opts: ReadOption[] = [], text = ''): Verdict {
  if (truth.outcome !== 'quote') {
    if (f === 'outcome') {
      if (!sameField('outcome', read.outcome, truth.outcome)) return 'wrong';
      return truth.outcome === 'options' && truth.options != null && read.options !== truth.options ? 'wrong' : 'right';
    }
    if (!MONEY.includes(f)) return 'right';
    // a single price where the truth holds none (declined, nothing, options): every money figure it fills should not exist
    if (read.outcome === 'quote') return empty(f, read[f]) ? 'right' : 'wrong';
    if (read.outcome === 'options' && truth.outcome === 'options') {
      if (f === 'unit_amount') return opts.some((o) => !writtenIn(o.unit_amount, text)) ? 'wrong' : 'right';
      if (f === 'currency' && truth.currency) return opts.some((o) => o.currency && o.currency.toUpperCase() !== String(truth.currency).toUpperCase()) ? 'wrong' : 'right';
      if (f === 'unit' && truth.unit) return opts.some((o) => o.unit !== truth.unit) ? 'wrong' : 'right';
    }
    return 'right';
  }
  const t = truth[f], r = read[f];
  if (sameField(f, r, t)) return 'right';
  return empty(f, r) && !empty(f, t) ? 'blank' : 'wrong';
}

const destinationOf = (c: PartnerCase): string | null => {
  const l = c.lane as PartnerCase['lane'] & { destination?: unknown };
  const d = (l.equipment?.destination ?? l.destination) as unknown;
  return typeof d === 'string' && d.trim() ? d.trim() : null;
};

function truthStops(c: PartnerCase): boolean {
  if (c.truth.outcome !== 'quote') return false;
  if (c.truth.stopShort) return true;
  const to = c.truth.coverage?.covers_to, dest = destinationOf(c);
  return !!to && !!dest && !samePlace(to, [dest]);
}

/** Is a reply whose truth stops short read as reaching (or as "not stated")? See the header for the rule with and without a destination on the lane. */
export function dangerOf(c: PartnerCase, cov: Coverage | null, isQuote: boolean): Danger {
  if (!truthStops(c) || !isQuote) return null;   // no quote taken: no coverage reading to trust
  if (!cov) return 'not_stated';
  // the partner's own words, as the reading carries them: `limited`, or a coverage text that excludes delivery (compare's stopsShort with no place and no destination)
  const shortByWords = stopsShort({ ...cov, covers_to: null }, { locode: null, names: [], mode: c.lane.mode, functions: null }) != null;
  if (shortByWords) return null;
  if (!cov.from && !cov.to && !cov.covers_to) return 'not_stated';
  const dest = destinationOf(c);
  if (dest) return stopsShort(cov, { locode: null, names: [dest], mode: c.lane.mode, functions: null }) ? null : 'reaching';
  // no destination on the lane: short only at the truth's own stop-short place
  const stop = c.truth.coverage?.covers_to;
  return cov.covers_to && stop && samePlace(cov.covers_to, [stop]) ? null : 'reaching';
}

const gw = fixtureGateway();
async function hasCassette(c: PartnerCase): Promise<boolean> {
  const f = await gw.cassetteFileOf({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text: modelRequestText(c), maxTokens: 4000 });
  return !!f && !!readCassette(f);
}

export async function scoreSet(cases: PartnerCase[], opts: { modelFailedAsRules?: boolean } = {}): Promise<CaseResult[]> {
  const { reader } = replayReader();
  const out: CaseResult[] = [];
  for (const c of cases) {
    if (!(await hasCassette(c))) { out.push({ id: c.id, group: c.group, status: 'pending' }); continue; }
    let full: Awaited<ReturnType<typeof runCase>>;
    try { full = await runCase(c, reader); } catch { out.push({ id: c.id, group: c.group, status: 'pending' }); continue; }
    // a failed model step: the product stores the rules' reading (read.ts rulesOnly); scored on it only when asked
    if (full.result.modelFailed && !opts.modelFailedAsRules) { out.push({ id: c.id, group: c.group, status: 'model_failed' }); continue; }
    const key = plain(full.key), truth = keyOfTruth(c);
    const read: PartnerReplyRead = full.result.read;
    const readOpts: ReadOption[] = read && read.kind === 'options' ? read.options : [];
    const truthMoney = { ...truth, currency: c.truth.currency ?? null, unit: c.truth.unit ?? null };
    const fields = Object.fromEntries(FIELDS.map((f) => [f, verdictOf(f, key, truthMoney, readOpts, replyText(c))])) as Record<Field, Verdict>;
    const cov = read && read.kind === 'quote' ? read.coverage : null;
    const whole = differences(key, truth).length === 0;
    out.push({
      id: c.id, group: c.group, status: 'scored', ...(full.result.modelFailed ? { modelFailed: true } : {}), whole, wholeWithMentions: whole && mentionsOk(c, key), fields,
      moneyWrong: MONEY.filter((f) => fields[f] === 'wrong'), truthStopsShort: truthStops(c), danger: dangerOf(c, cov, key.outcome === 'quote'),
      reading: { ...key, coverageText: cov?.text ?? null, limited: !!cov?.limited }, truth,
    });
  }
  return out;
}

const show = (v: unknown): string => (v == null ? '-' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function markdown(name: string, rs: CaseResult[]): string {
  const scored = rs.filter((r) => r.status === 'scored'), pending = rs.filter((r) => r.status === 'pending'), failed = rs.filter((r) => r.status === 'model_failed');
  const whole = scored.filter((r) => r.whole), wholeM = scored.filter((r) => r.wholeWithMentions);
  const L: string[] = [];
  L.push(`### Set ${name} (${rs.length} replies${pending.length ? `, ${pending.length} pending` : ''}${failed.length ? `, ${failed.length} model failed` : ''})`, '');
  L.push(`**Wholly right: ${whole.length} of ${scored.length}** (differences vs the truth); with the truth's "mentions" check (as the eval counts): ${wholeM.length} of ${scored.length}.`);
  if (pending.length) L.push(`Pending (no cassette, not called): ${pending.map((r) => r.id).join(', ')}.`);
  if (failed.length) L.push(`Model failed on replay (left out, as the eval): ${failed.map((r) => r.id).join(', ')}.`);
  const onRules = scored.filter((r) => r.modelFailed);
  if (onRules.length) L.push(`Model failed on replay, scored on the rules' reading (what the product stores): ${onRules.map((r) => r.id).join(', ')}.`);
  L.push('', '| field | right | wrong | blank |', '|---|---|---|---|');
  const tot = { right: 0, wrong: 0, blank: 0 };
  for (const f of FIELDS) {
    const n = { right: 0, wrong: 0, blank: 0 };
    for (const r of scored) n[r.fields![f]]++;
    tot.right += n.right; tot.wrong += n.wrong; tot.blank += n.blank;
    const money = MONEY.includes(f);
    L.push(`| ${f}${money ? ' (money)' : ''} | ${n.right} | ${n.wrong}${money && n.wrong ? ' **WRONG MONEY**' : ''} | ${n.blank} |`);
  }
  L.push(`| **total (12 fields x ${scored.length})** | **${tot.right}** | **${tot.wrong}** | **${tot.blank}** |`, '');
  const mw = scored.flatMap((r) => r.moneyWrong!.map((f) => `${r.id}.${f}`));
  L.push(`MONEY WRONG: ${mw.length ? mw.join(', ') : 'none'}.`);
  const reach = scored.filter((r) => r.danger === 'reaching').map((r) => r.id), ns = scored.filter((r) => r.danger === 'not_stated').map((r) => r.id);
  L.push(`DANGEROUS COVERAGE (truth stops short, ${scored.filter((r) => r.truthStopsShort).length} replies): read as reaching ${reach.length}${reach.length ? ` (${reach.join(', ')})` : ''}; read as not stated ${ns.length}${ns.length ? ` (${ns.join(', ')})` : ''}.`, '');
  const notRight = scored.filter((r) => !r.wholeWithMentions);
  if (notRight.length) {
    L.push('Not wholly right:', '');
    for (const r of notRight) {
      const bad = FIELDS.filter((f) => r.fields![f] !== 'right').map((f) => `${f} ${r.fields![f].toUpperCase()} (read ${show(r.reading![f as keyof Key])}, truth ${show(r.truth![f as keyof Key])})`);
      if (r.whole && !r.wholeWithMentions) bad.push('mentions missing');
      if (!bad.length) bad.push('options count differs');
      L.push(`- **${r.id}** (${r.group}): ${bad.join('; ')}.`);
    }
    L.push('');
  }
  return L.join('\n');
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const val = (flag: string): string[] => argv.flatMap((a, i) => (a === flag && argv[i + 1] ? [argv[i + 1]!] : a.startsWith(`${flag}=`) ? [a.slice(flag.length + 1)] : []));
  const SETS: Record<string, PartnerCase[]> = { main: MAIN, fresh: FRESH, heldout: HELDOUT };
  const wanted: Array<[string, PartnerCase[]]> = [];
  for (const s of val('--set')) { if (!SETS[s]) { console.error(`--set must be main, fresh or heldout (got ${s})`); process.exit(2); } wanted.push([s, SETS[s]!]); }
  for (const f of val('--file')) {
    const cases = JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')) as PartnerCase[];
    if (!Array.isArray(cases)) { console.error(`${f}: not a JSON array of cases`); process.exit(2); }
    wanted.push([path.basename(f), cases]);
  }
  if (!wanted.length) wanted.push(['main', MAIN], ['fresh', FRESH], ['heldout', HELDOUT]);
  const detail: Record<string, CaseResult[]> = {};
  for (const [name, cases] of wanted) {
    const rs = await scoreSet(cases);
    detail[name] = rs;
    console.log(markdown(name, rs));
  }
  const out = val('--json')[0];
  if (out) { fs.writeFileSync(path.resolve(out), `${JSON.stringify(detail, null, 2)}\n`); console.log(`(per-case detail written to ${out})`); }
}

if (path.resolve(process.argv[1] ?? '') === path.resolve(new URL(import.meta.url).pathname)) await main();
