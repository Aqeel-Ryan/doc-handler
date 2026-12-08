// THE BLIND PARTNER-REPLY RECORDING RUN. Calls the live model on the SYNTHETIC blind set (fixtures/partner-blind/partner-blind-30.json, written without seeing the reader; today 2026-12-01) through the same request the quote reader makes, writes the cassettes, and reports.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-blind.ts    (the key is read from .env; it is never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-partner-blind.ts    (replay only: no key, no call, no cost; with no cassettes it is the rules alone)
//   ONLY=affected SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-blind.ts   (not used for the blind set: no case is 'affected', so it asks nothing)
// Hard cap (all cases): 32 calls or USD 0.40 (MAX_CALLS / MAX_USD replace it), whichever comes first; at the cap the run stops and says so. Cassettes hold only the synthetic text.
// REPORT_ONLY writes docs/records/PARTNER-BLIND-RUN.dry-pass.md (and nothing else), so the report of the last LIVE run is never overwritten by a dry pass.
// For every case: (a) the rules alone, (b) the model asked directly (the request the reader makes), (c) the whole flow readPartnerReply with the recording reader.
// Differences are listed with which side matched a person's reading (truth). A case that shows a reader problem is only REPORTED here: no rule is tuned.
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { createGateway, fixedDictionary, modelFor, cassetteDir, readCassette, setUsageSink } from '../../packages/llm/src/index.ts';
import { emptyCapStats, type CapStats } from '../../packages/llm/src/record.ts';
import { capOf, endRun, haltNote, liveCallsLine, PendingCalls, runClient } from './lib/recording.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { appearsIn } from '../../packages/intake/src/index.ts';
import { askPartnerModel, numbersIn, PARTNER_QUOTE_TASK, QUOTE_INSTRUCTIONS, QUOTE_SCHEMA, type ModelQuote } from '../../packages/sourcing/src/quote/index.ts';
import type { PartnerCase } from '../../fixtures/partner-cases/types.ts';
import { withBlindPlaces } from '../../fixtures/partner-blind/places.ts';
const AFFECTED_IDS: string[] = [];
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
/** The blind set: a JSON array of PartnerCase (truth = PartnerTruth); the extra `why` of a truth is a note, never compared. */
const CASES: PartnerCase[] = (JSON.parse(fs.readFileSync(path.join(root, 'fixtures/partner-blind/partner-blind-30.json'), 'utf8')) as PartnerCase[]).map(withBlindPlaces);
import { differences, keyOfModel, keyOfTruth, mentionsOk, modelRequestText, runCase, sameField, textGivenToModel, type Key } from '../../fixtures/partner-cases/run.ts';

/** The caps: all cases, and the 'affected' mode (ONLY=affected). */
export const CAP_ALL = { calls: 32, usd: 0.4 };   // 30 cases, about USD 0.23 at the earlier per-call average
export const CAP_AFFECTED = { calls: 0, usd: 0 };
const onlyAffected = process.env.ONLY === 'affected';
const CAP = capOf(onlyAffected ? CAP_AFFECTED : CAP_ALL);   // MAX_CALLS / MAX_USD replace the default
const { calls: CAP_CALLS, usd: CAP_USD } = CAP;
const RUN_CASES: PartnerCase[] = onlyAffected ? CASES.filter((c) => AFFECTED_IDS.includes(c.id)) : CASES;
const reportOnly = process.env.REPORT_ONLY === '1';   // replays the cassettes already recorded: no key, no call, no cost

const usage: Array<{ task: string; model: string; status: string; in: number | null; out: number | null; cost: number | null }> = [];
let cap: CapStats = emptyCapStats();

interface Row {
  c: PartnerCase; rules: Key; rulesNotes: string[];
  /** 'asked' = a reading exists (recorded now or earlier); 'no cassette' = replay only and nothing recorded; 'failed' = the call failed; 'unusable' = an answer that did not fit the structure; 'cap' = stopped by the cap. */
  model: { status: 'asked' | 'no cassette' | 'failed' | 'unusable' | 'cap'; key: Key | null; dropped: string[] };
  flow: { key: Key; usedModel: boolean; modelFailed: boolean; notes: string[] } | null;
}

/** Values the model gave that are not written in the reply (the check drops or refuses them). */
function droppedValues(m: ModelQuote, text: string): string[] {
  const nums = numbersIn(text);
  const has = (n: number) => nums.some((x) => Math.abs(x - n) < 0.006);
  const out: string[] = [];
  if (m.outcome === 'quote' && m.unit_amount > 0 && !has(m.unit_amount)) out.push(`unit_amount=${m.unit_amount}`);
  for (const o of m.options) if (!has(o.unit_amount)) out.push(`option price=${o.unit_amount}`);
  for (const ch of m.charges) if (ch.amount > 0 && !has(ch.amount)) out.push(`charge "${ch.label}"=${ch.amount}`);
  if (m.transit_days > 0 && !has(m.transit_days)) out.push(`transit_days=${m.transit_days}`);
  if (m.via_port && !appearsIn(m.via_port, text)) out.push(`via_port="${m.via_port}"`);
  if (m.covers_to && !appearsIn(m.covers_to, text)) out.push(`covers_to="${m.covers_to}"`);
  if (m.coverage_text && !appearsIn(m.coverage_text, text)) out.push(`coverage_text="${m.coverage_text}"`);
  if (m.valid_until && /^\d{4}-\d{2}-\d{2}$/.test(m.valid_until) && !has(Number(m.valid_until.slice(8, 10)))) out.push(`valid_until=${m.valid_until} (day not in the reply)`);
  return out;
}

const kindOf = (k: Key | null): string => (k ? `${k.outcome}${k.outcome === 'quote' ? ` ${k.currency} ${k.unit_amount}/${k.unit}` : k.outcome === 'options' ? ` (${k.options})` : ''}` : 'not asked');

async function main(): Promise<void> {
  if (!reportOnly) {
    loadEnv();   // the key is read here and never printed; REPORT_ONLY never reads .env
    if (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed), or run with REPORT_ONLY=1. Nothing was called.'); process.exitCode = 2; return; }
  }
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cost: e.cost }); });
  const capped = runClient(CAP);   // on a dry pass a client that never calls
  cap = capped.stats;
  const dir = cassetteDir();
  const recorder = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: reportOnly ? 'replay' : 'fill', client: capped.client, dir });   // direct calls: the model is asked about EVERY case
  const flow = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'replay', dir });   // the product's whole path replays what was just recorded: it never calls
  const model = modelFor(PARTNER_QUOTE_TASK);
  // recorded = a cassette exists for the SHIELDED request (name-shield gateway, fixture dictionary: decision 28)
  const keyer = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'replay', dir });
  const recordedIds = new Set<string>();
  // dry pass: one request per case with no cassette (the direct ask; the whole flow only replays it). flowPending: a flow request with no cassette, which a live run would NOT record.
  const pending = new PendingCalls(), flowPending = new PendingCalls();
  for (const c of RUN_CASES) {
    const task = { name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text: modelRequestText(c), maxTokens: 4000 };
    const f = await keyer.cassetteFileOf(task);
    if (f && readCassette(f)) recordedIds.add(c.id); else if (reportOnly) await pending.note(keyer, task, c.id);
  }
  if (reportOnly) flowPending.watch(flow);
  const hasCassette = (c: PartnerCase) => recordedIds.has(c.id);
  const noCassettesAtStart = RUN_CASES.filter((c) => !hasCassette(c)).length;
  if (reportOnly && noCassettesAtStart === RUN_CASES.length) console.log(`NO CASSETTES EXIST YET for the ${RUN_CASES.length} cases (model ${model}, dir ${dir}): this is the RULES ALONE. Nothing is asked of a model.\n`);

  const rows: Row[] = [];
  for (const c of RUN_CASES) {
    if (cap.stopped) break;   // the provider refused a call: the run stops at once (no further call is sent, the report says so)
    flowPending.caseId = c.id;
    const rules = await runCase(c, null);
    const row: Row = { c, rules: rules.key, rulesNotes: rules.result.notes, model: { status: 'no cassette', key: null, dropped: [] }, flow: null };
    if (!reportOnly && cap.capHit) row.model.status = 'cap';
    else if (reportOnly && !hasCassette(c)) row.model.status = 'no cassette';
    else {
      const before = recorder.failures;
      const { data, failed } = await askPartnerModel(recorder, modelRequestText(c));
      if (failed || recorder.failures > before) row.model.status = cap.capHit ? 'cap' : 'failed';
      else if (!data) row.model.status = 'unusable';
      else { row.model = { status: 'asked', key: keyOfModel(data, c), dropped: droppedValues(data, textGivenToModel(c)) }; }
      if (row.model.status === 'asked') {
        const full = await runCase(c, flow);   // replays the cassette just written
        row.flow = { key: full.key, usedModel: full.result.usedModel, modelFailed: full.result.modelFailed, notes: full.result.notes };
      }
    }
    rows.push(row);
    process.stdout.write(`${c.id.padEnd(26)} truth=${c.truth.outcome.padEnd(8)} rules=${kindOf(row.rules).padEnd(28)} model=${row.model.status === 'asked' ? kindOf(row.model.key) : row.model.status}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }

  // ── the report ──
  const anyModel = rows.some((r) => r.model.status === 'asked');
  const lines: string[] = [], diffs: string[] = [], rulesWrong: string[] = [], flowWrong: string[] = [], dropped: string[] = [], failedCalls: string[] = [];
  const stats = { rulesRight: 0, modelRight: 0, flowRight: 0, asked: 0, disagree: 0 };
  for (const r of rows) {
    const t = keyOfTruth(r.c);
    const rd = differences(r.rules, t);
    const rulesOk = rd.length === 0 && mentionsOk(r.c, r.rules);
    if (rulesOk) stats.rulesRight++;
    const md = r.model.key ? differences(r.model.key, t) : null;
    const modelOk = !!r.model.key && md!.length === 0 && mentionsOk(r.c, r.model.key);
    if (r.model.key) stats.asked++;
    if (modelOk) stats.modelRight++;
    const fd = r.flow ? differences(r.flow.key, t) : null;
    const flowOk = !!r.flow && fd!.length === 0 && mentionsOk(r.c, r.flow.key);
    if (flowOk) stats.flowRight++;
    // every field where a side is not the truth, or the two sides differ
    const fields = [...new Set([...rd, ...(md ?? [])])];
    const rowDiffs: string[] = [];
    for (const f of fields) {
      const tv = (t as Record<string, unknown>)[f];
      const rOk = !rd.includes(f);
      if (!r.model.key) { rowDiffs.push(`${f}: rules ${JSON.stringify(r.rules[f])} / truth ${JSON.stringify(tv)}: RULES wrong (no model reading to compare)`); continue; }
      const mOk = !md!.includes(f);
      const rv = r.rules[f], mv = r.model.key[f];
      const neither = r.rules.outcome === 'nothing' && r.model.key.outcome === 'nothing' && f === 'outcome';
      const verdict = rOk && !mOk ? 'RULES right' : !rOk && mOk ? 'MODEL right' : neither ? 'neither read' : 'both wrong';
      const same = sameField(f, rv, mv);
      rowDiffs.push(`${f}: rules ${JSON.stringify(rv)} / model ${JSON.stringify(mv)} / truth ${JSON.stringify(tv)}: ${verdict}${same ? ' (they agree with each other)' : ''}`);
    }
    if (r.c.truth.mentions) {
      if (!mentionsOk(r.c, r.rules)) rowDiffs.push(`mentions "${r.c.truth.mentions}": the rules' reading keeps no warning, charge or note with it`);
      if (r.model.key && !mentionsOk(r.c, r.model.key)) rowDiffs.push(`mentions "${r.c.truth.mentions}": the model's reading keeps none either`);
    }
    if (r.model.key && r.rules.outcome !== r.model.key.outcome) stats.disagree++;
    if (fd && fd.length) flowWrong.push(`- **${r.c.id}**: the whole flow differs from truth in ${fd.join(', ')}: ${fd.map((f) => `${f} ${JSON.stringify(r.flow!.key[f])} (truth ${JSON.stringify((t as Record<string, unknown>)[f])})`).join('; ')}${r.flow!.notes.length ? ` [reader notes: ${r.flow!.notes.join(' ').slice(0, 300)}]` : ''}`);
    if (rd.length) rulesWrong.push(`- **${r.c.id}** (${r.c.group}): rules differ from truth in ${rd.map((f) => `${f} ${JSON.stringify(r.rules[f])} (truth ${JSON.stringify((t as Record<string, unknown>)[f])})`).join('; ')}${r.rulesNotes.length ? ` [notes: ${r.rulesNotes.join(' ').slice(0, 200)}]` : ''}`);
    if (r.model.dropped.length) dropped.push(`- **${r.c.id}**: ${r.model.dropped.join(', ')}`);
    if (r.model.status === 'failed' || r.model.status === 'unusable' || r.model.status === 'cap') failedCalls.push(`- **${r.c.id}**: the model call ${r.model.status === 'failed' ? 'FAILED (rules stand)' : r.model.status === 'unusable' ? 'gave no usable answer' : 'was not made: the cap was reached'}`);
    lines.push(`| ${r.c.id} | ${r.c.group} | ${kindOf({ ...r.rules, outcome: r.c.truth.outcome, currency: r.c.truth.currency ?? null, unit: r.c.truth.unit ?? null, unit_amount: r.c.truth.unit_amount ?? null, options: r.c.truth.options ?? 0 } as Key)} | ${kindOf(r.rules)} | ${r.model.status === 'asked' ? kindOf(r.model.key) : `(${r.model.status})`} | ${r.flow ? kindOf(r.flow.key) : '-'} | ${rowDiffs.length || 'agree'} |`);
    for (const d of rowDiffs) diffs.push(`- **${r.c.id}** (${r.c.group}) ${d}`);
  }
  // ── stop-short statements: the partner's own limiting words, and how many each side caught ──
  const stopRows = rows.filter((r) => r.c.truth.stopShort);
  const caught = (pick: (r: Row) => boolean) => stopRows.filter(pick).length;
  const stopLines = [
    `Cases with a stop-short statement (truth.stopShort): ${stopRows.length} of ${rows.length}${stopRows.length ? ` (${stopRows.map((r) => r.c.id).join(', ')})` : ''}.`,
    `- the RULES alone caught: ${caught((r) => r.rules.stopShort)} of ${stopRows.length}`,
    `- the MODEL asked directly caught: ${caught((r) => !!r.model.key?.stopShort)} of ${stopRows.length}${stopRows.some((r) => !r.model.key) ? ` (${stopRows.filter((r) => !r.model.key).length} not asked yet: no cassette)` : ''}; the model has no "limited" field, so this counts its coverage_text holding a limiting phrase`,
    `- the WHOLE FLOW caught: ${caught((r) => !!r.flow?.key.stopShort)} of ${stopRows.length}${stopRows.some((r) => !r.flow) ? ` (${stopRows.filter((r) => !r.flow).length} without a model reading yet)` : ''}`,
    ...stopRows.map((r) => `- ${r.c.id}: rules ${r.rules.stopShort ? 'caught' : 'MISSED'}; model ${r.model.key ? (r.model.key.stopShort ? 'caught' : 'MISSED') : 'not asked'}; flow ${r.flow ? (r.flow.key.stopShort ? 'caught' : 'MISSED') : 'n/a'}`),
    `False alarms (a reading that says stop-short where the truth does not): rules ${rows.filter((r) => !r.c.truth.stopShort && r.rules.stopShort).length}, whole flow ${rows.filter((r) => !r.c.truth.stopShort && r.flow?.key.stopShort).length}.`,
  ];
  const live = usage.filter((u) => u.status !== 'replayed');
  const ok = live.filter((u) => u.status === 'ok');
  const sum = (f: (u: (typeof usage)[number]) => number | null) => ok.reduce((a, u) => a + (f(u) ?? 0), 0);
  const byTask: Record<string, { n: number; failed: number; inp: number; out: number; cost: number }> = {};
  for (const u of live) { const x = (byTask[`${u.task} (${u.model})`] ??= { n: 0, failed: 0, inp: 0, out: 0, cost: 0 }); x.n++; if (u.status === 'failed') x.failed++; x.inp += u.in ?? 0; x.out += u.out ?? 0; x.cost += u.cost ?? 0; }
  const replayed = usage.filter((u) => u.status === 'replayed').length;
  const md = [
    `# BLIND partner-reply check (rules frozen; the cases were written without seeing the reader), ${new Date().toISOString().slice(0, 10)}${onlyAffected ? ` (ONLY=affected: ${rows.length} of ${CASES.length} cases)` : ''}${reportOnly ? ' (DRY PASS: replay only, no live call)' : ''}`,
    '',
    !anyModel ? `**NO CASSETTES EXIST YET: this report is the RULES ALONE. No model was asked, nothing was called, nothing was spent.** (Record with SPOT_RECORD=1.)` : `Model readings: ${stats.asked} of ${rows.length} cases (${rows.length - stats.asked} without one).`,
    `Synthetic replies only (fixtures/partner-blind/partner-blind-30.json), ${rows.length} cases, today = 2026-12-01. ${liveCallsLine(cap)} (cap ${CAP_CALLS}, counting both); cost from the usage log USD ${sum((u) => u.cost).toFixed(6)} (cap ${CAP_USD})${haltNote(cap)}. Replayed from cassettes: ${replayed}.`,
    `Tokens (live calls): ${sum((u) => u.in)} in, ${sum((u) => u.out)} out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): ${live.filter((u) => u.status === 'failed').length}.`,
    '',
    '## Per task', ...(Object.keys(byTask).length ? Object.entries(byTask).map(([k, v]) => `- ${k}: ${v.n} calls (${v.failed} failed), ${v.inp} in / ${v.out} out tokens, USD ${v.cost.toFixed(6)}`) : ['- no live call was made']),
    '',
    `## Outcome and fields: rules alone match a person's reading in ${stats.rulesRight} of ${rows.length} cases; the model asked directly in ${stats.modelRight} of ${stats.asked}; the whole flow (rules check the model) in ${stats.flowRight} of ${stats.asked}. The rules' and the model's outcome differ in ${stats.disagree}.`,
    '(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)',
    '',
    '| case | group | truth | rules alone | model (direct) | whole flow | differences |', '|---|---|---|---|---|---|---|', ...lines,
    '', '## Stop-short statements', ...stopLines,
    '', '## Every difference between rules, model and truth (field by field)', ...(diffs.length ? diffs : ['- none']),
    '', '## Whole flow (rules check the model) that differs from truth', ...(anyModel ? (flowWrong.length ? flowWrong : ['- none']) : ['- no model readings yet']),
    '', '## What the rules alone read differently from truth (reader findings; no rule was tuned)', ...(rulesWrong.length ? rulesWrong : ['- none']),
    '', '## Values the model gave that are not in the reply (dropped by the check)', ...(anyModel ? (dropped.length ? dropped : ['- none']) : ['- no model readings yet']),
    '', '## Refused or failed API calls', ...(cap.refusals.length ? cap.refusals.map((x) => `- ${x}`) : ['- none']), ...failedCalls,
    ...(reportOnly ? pending.report(`record-partner-${'blind'}`, CAP, `MAX_CALLS / MAX_USD; ONLY=affected uses ${CAP_AFFECTED.calls} calls / USD ${CAP_AFFECTED.usd}`, [`Whole-flow requests (replayed, never recorded) with no cassette, among the cases that have one for the direct ask: ${flowPending.total}.`]) : []),
  ].join('\n');
  fs.mkdirSync(path.join(root, 'docs/records'), { recursive: true });
  const reportFile = reportOnly ? 'PARTNER-BLIND-RUN.dry-pass.md' : 'PARTNER-BLIND-RUN.md';
  fs.writeFileSync(path.join(root, 'docs/records', reportFile), `${md}\n`);
  if (!reportOnly && live.length) fs.appendFileSync(path.join(root, 'fixtures/partner-blind/usage.jsonl'), `${live.map((u) => JSON.stringify({ ...u, run: new Date().toISOString() })).join('\n')}\n`);
  // What the reader did, so the replay test can hold it still. Not written when there is no cassette at all (the test then skips, with a message).
  if (anyModel && !reportOnly && !cap.stopped) {   // not after a refusal: a run cut short would drop the cases it did not reach from observed.json   // a dry pass writes only its own report
    const file = path.join(root, 'fixtures/partner-blind/observed.json');
    // ONLY=affected: the cases not run keep what they had; the others are replaced.
    const before: Record<string, unknown> = onlyAffected && fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
    const fresh = Object.fromEntries(rows.map((r) => [r.c.id, { rules: r.rules, withModel: r.flow ? { ...r.flow.key, usedModel: r.flow.usedModel } : null, modelStatus: r.model.status }]));
    const merged = { ...before, ...fresh };
    fs.writeFileSync(file, `${JSON.stringify(Object.fromEntries(CASES.filter((c) => merged[c.id]).map((c) => [c.id, merged[c.id]])), null, 2)}\n`);
  }
  console.log(`\n${md.split('\n').slice(0, 14).join('\n')}\n\nStop-short statements:\n${stopLines.join('\n')}\n(full report: docs/records/${reportFile}${anyModel && !reportOnly && !cap.stopped ? '; fixtures/partner-blind/observed.json written' : cap.stopped ? '; observed.json NOT written: the provider refused a call' : '; observed.json NOT written: no cassettes'})`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
