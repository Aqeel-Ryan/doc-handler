// THE CUSTOMER-ANSWER RECORDING RUN. Calls the live model on SYNTHETIC customer answers (fixtures/answer-cases) through the same request the reader makes, writes the cassettes, and reports.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-answer-cases.ts    (the key is read from .env; it is never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-answer-cases.ts    (replay only: no key, no call, no cost; with no cassettes it is the rules alone)
// DO NOT RUN LIVE without the owner's approval of the cost estimate (see docs/records/ANSWER-RECORDING-RUN.md, "Estimate").
// Hard cap: 80 calls or USD 0.30 by default (MAX_CALLS / MAX_USD replace it), whichever comes first; at the cap the run stops and says so. Cassettes hold only the synthetic text.
// For every case: (a) the rules alone, (b) the model asked directly with the reader's own request (its values checked against the mail), (c) the product's whole path.
// A difference is only REPORTED with which side matched a person's reading (truth): no rule is tuned here.
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { createGateway, fixedDictionary, cassetteDir, setUsageSink } from '../../packages/llm/src/index.ts';
import { emptyCapStats, type CapStats } from '../../packages/llm/src/record.ts';
import { capOf, dropKeyOnDryPass, endRun, halted, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { askModel } from '../../packages/intake/src/index.ts';
import { ANSWER_INSTRUCTIONS, ANSWER_SCHEMA, answerModelText, CUSTOMER_ANSWER_TASK, groundValues, newTextOf, parseAnswer, readByRules } from '../../packages/answers/src/index.ts';
import { CASES, TODAY, type AnswerCase } from '../../fixtures/answer-cases/index.ts';
import { keyOf, runCase, type Key } from '../../fixtures/answer-cases/run.ts';

loadEnv();
dropKeyOnDryPass();
/** The caps: calls and dollars. */
const CAP = capOf({ calls: 80, usd: 0.3 });
export const CAP_CALLS = CAP.calls, CAP_USD = CAP.usd;
const reportOnly = REPORT_ONLY;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const usage: Array<{ task: string; model: string; status: string; in: number | null; out: number | null; cost: number | null }> = [];
let cap: CapStats = emptyCapStats();

interface Row { c: AnswerCase; rules: { intent: string; plainYes: boolean; decided: boolean }; model: { status: 'asked' | 'failed' | 'unusable' | 'no cassette' | 'cap'; intent: string | null; dropped: string[] }; flow: Key }

async function main(): Promise<void> {
  if (!reportOnly && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed). Nothing was called.'); process.exitCode = 2; return; }
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cost: e.cost }); });
  const capped = runClient(CAP);
  cap = capped.stats;
  const dir = cassetteDir();
  const recorder = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: reportOnly ? 'replay' : 'fill', client: capped.client, dir });
  const flow = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: reportOnly ? 'replay' : 'fill', client: capped.client, dir });
  const pending = new PendingCalls();   // dry pass: the requests with no cassette (what a live run would call)
  if (reportOnly) { pending.watch(recorder); pending.watch(flow); }
  const rows: Row[] = [];
  for (const c of CASES) {
    if (halted(cap)) break;
    pending.caseId = c.id;
    const text = newTextOf(c.body);
    const r = readByRules(text, TODAY);
    const rules = { intent: r.intent, plainYes: r.plainYes, decided: r.decided };
    let model: Row['model'] = { status: 'asked', intent: null, dropped: [] };
    try {
      const before = recorder.failures;
      const { data, failed } = await askModel(CUSTOMER_ANSWER_TASK, ANSWER_INSTRUCTIONS, ANSWER_SCHEMA, answerModelText({ subject: c.subject, body: c.body }), { reader: recorder, today: TODAY }, parseAnswer);
      if (failed || recorder.failures > before) model = { status: 'failed', intent: null, dropped: [] };
      else if (!data) model = { status: 'unusable', intent: null, dropped: [] };
      else model = { status: 'asked', intent: data.intent, dropped: data.intent === 'change' ? groundValues(data, text, TODAY).dropped : [] };
    } catch (e) { model = { status: reportOnly ? 'no cassette' : 'cap', intent: null, dropped: [] }; if (!reportOnly && !halted(cap)) throw e; }
    let fl: Key;
    try { fl = keyOf(await runCase(c, flow)); } catch { fl = keyOf(await runCase(c, null)); }
    rows.push({ c, rules, model, flow: fl });
    process.stdout.write(`${c.id.padEnd(24)} rules=${rules.intent.padEnd(11)} model=${(model.intent ?? model.status).padEnd(11)} truth=${c.truth.intent}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }

  const side = (got: string | null, truth: string, other: string | null) => (got === truth ? (other === truth ? 'both right' : 'THIS side right') : 'wrong');
  const lines: string[] = [], diffs: string[] = [];
  const st = { n: rows.length, rulesRight: 0, modelRight: 0, flowRight: 0, plainYesWrong: 0, modelDropped: 0 };
  for (const r of rows) {
    const t = r.c.truth;
    if (r.rules.intent === t.intent) st.rulesRight++;
    if (r.model.intent === t.intent) st.modelRight++;
    if (r.flow.intent === t.intent && r.flow.plainYes === t.plainYes) st.flowRight++;
    if (r.flow.plainYes && !t.plainYes) st.plainYesWrong++;
    st.modelDropped += r.model.dropped.length;
    const d: string[] = [];
    if (r.model.intent && r.model.intent !== r.rules.intent) d.push(`intent: rules ${r.rules.intent}${r.rules.decided ? '' : ' (undecided)'} / model ${r.model.intent} / truth ${t.intent}: rules ${side(r.rules.intent, t.intent, r.model.intent)}, model ${side(r.model.intent, t.intent, r.rules.intent)}`);
    if (!r.model.intent) d.push(`the model gave nothing (${r.model.status}); rules stand: ${r.rules.intent}`);
    if (r.model.intent === 'accept' && !t.plainYes) d.push('the MODEL read an acceptance that is not a plain yes (the rules check refuses it in the flow)');
    if (r.model.dropped.length) d.push(`model values NOT in the mail (dropped by the check): ${r.model.dropped.join(', ')}`);
    if (r.flow.plainYes && !t.plainYes) d.push('FLOW read a plain yes that is not one (SAFETY PROBLEM)');
    for (const [k, v] of Object.entries(t.values ?? {})) if (r.flow.values[k] !== v) d.push(`value ${k}: truth ${JSON.stringify(v)} / flow ${JSON.stringify(r.flow.values[k] ?? null)}`);
    lines.push(`| ${r.c.id} | ${r.c.lang} | ${t.intent}${t.plainYes ? ' (plain yes)' : ''} | ${r.rules.intent}${r.rules.decided ? '' : ' (undecided)'} | ${r.model.intent ?? r.model.status} | ${r.flow.intent}${r.flow.plainYes ? ' (plain yes)' : ''} | ${d.length || 'agree'} |`);
    for (const x of d) diffs.push(`- **${r.c.id}** ${x}`);
  }
  const ok = usage.filter((u) => u.status === 'ok');
  const sum = (f: (u: (typeof usage)[number]) => number | null) => ok.reduce((a, u) => a + (f(u) ?? 0), 0);
  const md = [
    `# Customer-answer recording run, ${new Date().toISOString().slice(0, 10)}${reportOnly ? ' (replay: no live call)' : ''}`,
    '',
    `Synthetic customer answers only (fixtures/answer-cases). ${st.n} cases. ${liveCallsLine(cap)} (cap ${CAP_CALLS}, counting both); cost from the usage log USD ${sum((u) => u.cost).toFixed(6)} (cap ${CAP_USD})${haltNote(cap)}. Tokens: ${sum((u) => u.in)} in, ${sum((u) => u.out)} out.`,
    '',
    '## Estimate for the owner to approve (not yet run)',
    `- The run asks the model once for EVERY case so rules and model can be compared: ${CASES.length} calls (the product itself asks only for mail the rules cannot decide). Cap: ${CAP_CALLS} calls / USD ${CAP_USD}.`,
    '- Tokens per call, about 650 in (instructions, schema, mail) and 90 out. Haiku 5.5 at USD 0.10 in / 0.50 out per million tokens: about USD 0.0001 per call, so about USD 0.005 for the whole run, well under the cap.',
    '',
    `## Outcomes: rules alone matched a person's reading in ${st.rulesRight} of ${st.n}; the model asked directly in ${st.modelRight}; the whole flow (intent and plain yes) in ${st.flowRight}. A plain yes read where the truth is not one: ${st.plainYesWrong}.`,
    '',
    '| case | lang | truth | rules alone | model | whole flow | differences |', '|---|---|---|---|---|---|---|', ...lines,
    '', '## Every difference', ...(diffs.length ? diffs : ['- none']),
    '', '## Refused or failed API calls', ...(cap.refusals.length ? cap.refusals.map((x) => `- ${x}`) : ['- none']),
    ...(reportOnly ? pending.report('record-answer-cases', CAP, 'MAX_CALLS / MAX_USD') : []),
  ].join('\n');
  fs.mkdirSync(path.join(root, 'docs/records'), { recursive: true });
  // a replay never overwrites the report of the last LIVE run
  fs.writeFileSync(path.join(root, 'docs/records', reportOnly ? 'ANSWER-RECORDING-RUN.dry-pass.md' : 'ANSWER-RECORDING-RUN.md'), `${md}\n`);
  if (!reportOnly) {
    fs.appendFileSync(path.join(root, 'fixtures/answer-cases/usage.jsonl'), usage.length ? `${usage.map((u) => JSON.stringify({ ...u, run: new Date().toISOString() })).join('\n')}\n` : '');
    // not after a refusal: a run cut short would drop the cases it did not reach from observed.json (the replay test holds it)
    if (!cap.stopped) fs.writeFileSync(path.join(root, 'fixtures/answer-cases/observed.json'), `${JSON.stringify(Object.fromEntries(rows.map((r) => [r.c.id, r.flow])), null, 2)}\n`);
  }
  console.log(`\n${md.split('\n').slice(0, 12).join('\n')}\n(full report: docs/records/)`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
