// THE CARGO BLIND-SET RECORDING RUN (round 3.3). Asks the enquiry reader's model about the 30 SYNTHETIC blind mails (fixtures/cargo-blind/cargo-facts-blind-30.json), through the name-shield
// gateway with the fixture dictionary, with exactly the request the eval `cargo-facts-merged` (evals/cargo.eval.ts) replays: task enquiry, the date line CARGO_BLIND_TODAY (2026-12-08), no sender.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-cargo-blind.ts    (the key is read from .env; it is never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-cargo-blind.ts    (dry pass: replay only, no key, no call; writes ONLY docs/records/CARGO-BLIND-RECORDING-RUN.dry-pass.md)
// Hard cap: 40 calls or USD 0.10 by default (MAX_CALLS / MAX_USD replace it), whichever comes first; at the cap the run stops and says so. One call per mail.
// Nothing is tuned here: the expected facts were written blind, before the run; the report only counts (the same scoring as the eval).
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { cassetteDir, createGateway, fixedDictionary, setUsageSink } from '../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { readCargoFacts } from '../../packages/intake/src/read/cargo-facts.ts';
import { groundModelCargo } from '../../packages/intake/src/read/cargo-model.ts';
import { mergeCargoFacts } from '../../packages/intake/src/read/cargo-merge.ts';
import { askModel, ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText, parseModel } from '../../packages/intake/src/read/enquiry.ts';
import { BLIND, CARGO_BLIND_TODAY, cargoBlindMail, RIGHT } from '../../evals/cargo.eval.ts';
import { capOf, dropKeyOnDryPass, endRun, halted, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';

loadEnv();
dropKeyOnDryPass();
const CAP = capOf({ calls: 40, usd: 0.1 });
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
type A = Record<string, any>;

async function main(): Promise<void> {
  if (!REPORT_ONLY && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed), or run with REPORT_ONLY=1. Nothing was called.'); process.exitCode = 2; return; }
  const usage: Array<{ task: string; model: string; status: string; in: number | null; out: number | null; cost: number | null }> = [];
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cost: e.cost }); });
  const capped = runClient(CAP);
  const cap = capped.stats;
  const reader = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: REPORT_ONLY ? 'replay' : 'fill', client: capped.client, dir: cassetteDir() });
  const pending = new PendingCalls();
  if (REPORT_ONLY) pending.watch(reader);

  const lines: string[] = [], details: string[] = [];
  let stated = 0, right = 0, shown = 0, shownWrong = 0, toPerson = 0, read = 0, noReading = 0;
  for (const m of BLIND()) {
    if (halted(cap)) break;
    pending.caseId = m.id;
    const before = reader.failures;
    const { data, failed } = await askModel('enquiry', ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText(cargoBlindMail(m)), { reader, today: CARGO_BLIND_TODAY }, parseModel);
    if (!data || failed || reader.failures > before) { noReading++; lines.push(`| ${m.id} | ${REPORT_ONLY ? 'no cassette' : failed ? 'FAILED' : 'unusable'} | - | - | - |`); continue; }
    read++;
    const text = `${m.subject}\n${m.body.slice(0, 8000)}`;
    const { facts, checks } = mergeCargoFacts(readCargoFacts(text), data.cargo ? groundModelCargo(data.cargo, text) : null);
    let r = 0, s = 0, sw = 0, tp = 0;
    for (const k of Object.keys(RIGHT)) {
      const x = (m.expected as A)[k], f = (facts as A)[k], c = (checks as A)[k];
      if (f) { s++; if (x == null || !RIGHT[k]!(f, x)) { sw++; details.push(`- **${m.id}** ${k}: SHOWN WRONG ${JSON.stringify(f.value ?? f).slice(0, 120)} (expected ${JSON.stringify(x)})`); } }
      if (x == null) continue;
      stated++;
      if (f && RIGHT[k]!(f, x)) r++;
      else if (c) { tp++; if ([c.model, c.rules].some((y: A | undefined) => y && RIGHT[k]!(y, x))) r++; else details.push(`- **${m.id}** ${k}: to a person, no right reading among the candidates (expected ${JSON.stringify(x)})`); }
      else details.push(`- **${m.id}** ${k}: MISSED (expected ${JSON.stringify(x)})`);
    }
    right += r; shown += s; shownWrong += sw; toPerson += tp;
    lines.push(`| ${m.id} | read | ${s} (${sw} wrong) | ${tp} | ${r} |`);
    process.stdout.write(`${m.id.padEnd(6)} shown=${s} wrong=${sw} toPerson=${tp} right=${r}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }
  const ok = usage.filter((u) => u.status === 'ok');
  const sum = (f: (u: (typeof usage)[number]) => number | null) => ok.reduce((a, u) => a + (f(u) ?? 0), 0);
  const md = [
    `# Cargo blind-set recording run, ${new Date().toISOString().slice(0, 10)}${REPORT_ONLY ? ' (DRY PASS: replay only, no live call)' : ''}`,
    '',
    `The 30 synthetic blind mails (fixtures/cargo-blind/cargo-facts-blind-30.json), task enquiry, date line ${CARGO_BLIND_TODAY.toISOString().slice(0, 10)}, no sender: the request evals/cargo.eval.ts (cargo-facts-merged) replays.`,
    `${liveCallsLine(cap)} (cap ${CAP.calls}, counting both); cost from the usage log USD ${sum((u) => u.cost).toFixed(6)} (cap ${CAP.usd})${haltNote(cap)}. Tokens: ${sum((u) => u.in)} in, ${sum((u) => u.out)} out.`,
    `Mails with a model reading: ${read}; without: ${noReading}. Facts stated (in the mails with a reading): ${stated}; right (shown right, or put to a person with a right reading): ${right}; shown: ${shown} (${shownWrong} wrong, must stay 0); to a person: ${toPerson}.`,
    '',
    '| mail | model | facts shown | to a person | right |', '|---|---|---|---|---|', ...lines,
    '', '## Misses and wrong facts', ...(details.length ? details : ['- none']),
    '', '## Refused or failed API calls', ...(cap.refusals.length ? cap.refusals.map((x) => `- ${x}`) : ['- none']),
    ...(REPORT_ONLY ? pending.report('record-cargo-blind', CAP, 'MAX_CALLS / MAX_USD') : []),
  ].join('\n');
  const reportFile = REPORT_ONLY ? 'CARGO-BLIND-RECORDING-RUN.dry-pass.md' : 'CARGO-BLIND-RECORDING-RUN.md';
  fs.writeFileSync(path.join(root, 'docs/records', reportFile), `${md}\n`);
  if (!REPORT_ONLY && usage.length) {
    fs.mkdirSync(path.join(root, 'fixtures/cargo-blind'), { recursive: true });
    fs.appendFileSync(path.join(root, 'fixtures/cargo-blind/usage.jsonl'), `${usage.map((u) => JSON.stringify({ ...u, run: new Date().toISOString() })).join('\n')}\n`);
  }
  console.log(`\n${md.split('\n').slice(0, 6).join('\n')}\n(full report: docs/records/${reportFile})`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
