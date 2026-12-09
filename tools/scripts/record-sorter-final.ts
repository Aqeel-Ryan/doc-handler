// THE FINAL BLIND SORTER SET, RECORDING RUN (round 5.4; the MAIN SESSION runs it, once, untouched). The rules sorter needs no recording. The cargo facts of the mails whose TRUTH is RFQ go through the
// product's enquiry reader (readEnquiry, which asks the model: task enquiry, date line 2026-12-09, the sender as the mail has it), and the recordings are written here.
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-sorter-final.ts                               (dry pass: replay only, no key, no call; the exact call count and cost; writes ONLY docs/records/SORTER-FINAL-RECORDING.dry-pass.md)
//   SPOT_RECORD=1 MAX_CALLS=<n> MAX_USD=<usd> pnpm exec tsx tools/scripts/record-sorter-final.ts   (live; pre-flight first (tools/scripts/preflight.ts); the key is read from .env, never printed)
// Refuses a second live run (one recorded in docs/records/blind-runs-final.json, or a recording for every cargo read) unless ALLOW_RERUN=1. Then run tools/scripts/run-sorter-final.ts.
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { cassetteDir, createGateway, fixedDictionary, setUsageSink } from '../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { capOf, dropKeyOnDryPass, endRun, halted, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import { replayReader } from '../../evals/lib.ts';
import { appendRun, loadSorterFinal, refuseSecondLive } from './lib/final-sets.ts';
import { readFinalMail } from './lib/sorter-final-read.ts';

loadEnv();
dropKeyOnDryPass();
// at most 15 calls (one per RFQ mail; a mail the rules gate turns away asks nothing); about USD 0.1 at the earlier per-call average. A money cap (W10): the call count is stated, not a stop.
const CAP = capOf({ calls: 25, usd: 0.5 });
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

async function main(): Promise<void> {
  const rfqs = loadSorterFinal().filter((f) => f.expected === 'RFQ');
  const dir = cassetteDir();
  const mkGateway = (mode: 'replay' | 'fill', client?: ReturnType<typeof runClient>['client']) => createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode, client, dir });
  // the probe: which cargo reads already have every recording they need (a replay that asks the model and finds no cassette = not recorded)
  const probe = replayReader().reader;   // throws CassetteMissing for a request with no cassette: that is how a read without a recording is told
  const missingAtStart = new Set<string>();
  for (const f of rfqs) { const r = await readFinalMail(f, probe); if (r.pending) missingAtStart.add(f.id); }
  if (!REPORT_ONLY) {
    if (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed), or run with REPORT_ONLY=1. Nothing was called.'); process.exitCode = 2; return; }
    const refusal = refuseSecondLive('sorter', missingAtStart.size === 0);
    if (refusal) { console.error(`REFUSED: ${refusal}`); process.exitCode = 4; return; }
  }
  const usage: Array<{ task: string; model: string; status: string; in: number | null; out: number | null; cost: number | null }> = [];
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cost: e.cost }); });
  const capped = runClient(CAP);
  const cap = capped.stats;
  const reader = mkGateway(REPORT_ONLY ? 'replay' : 'fill', capped.client);
  const pending = new PendingCalls();
  if (REPORT_ONLY) pending.watch(reader);
  const lines: string[] = [];
  for (const f of rfqs) {
    if (halted(cap)) break;
    pending.caseId = f.id;
    const before = reader.failures;
    const r = await readFinalMail(f, reader);
    lines.push(`| ${f.id} | ${REPORT_ONLY ? (r.asked ? 'would ask the model' : 'no model call (the rules gate)') : reader.failures > before ? 'FAILED' : r.asked ? 'recorded' : 'no model call'} | ${r.status} |`);
    if (!REPORT_ONLY) process.stdout.write(`${f.id.padEnd(6)} ${r.status}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }
  const ok = usage.filter((u) => u.status === 'ok');
  const sum = (g: (u: (typeof usage)[number]) => number | null) => ok.reduce((a, u) => a + (g(u) ?? 0), 0);
  const md = [
    `# Final blind sorter set, recording run, ${new Date().toISOString().slice(0, 10)}${REPORT_ONLY ? ' (DRY PASS: replay only, no live call)' : ''}`,
    '',
    `${rfqs.length} mails whose truth is RFQ (fixtures/sorter-final/sorter-final-40.json), the cargo-facts read through readEnquiry, date line 2026-12-09. Reads without a recording at the start: ${missingAtStart.size}.`,
    `${liveCallsLine(cap)} (cap ${CAP.calls}); cost from the usage log USD ${sum((u) => u.cost).toFixed(6)} (money cap USD ${CAP.usd})${haltNote(cap)}. Tokens: ${sum((u) => u.in)} in, ${sum((u) => u.out)} out.`,
    '', '| mail | model | status (on a dry pass: the rules alone, no recording yet) |', '|---|---|---|', ...lines,
    '', '## Refused or failed API calls', ...(cap.refusals.length ? cap.refusals.map((x) => `- ${x}`) : ['- none']),
    ...(REPORT_ONLY ? pending.report('record-sorter-final', CAP, 'MAX_CALLS / MAX_USD') : []),
  ].join('\n');
  const reportFile = REPORT_ONLY ? 'SORTER-FINAL-RECORDING.dry-pass.md' : 'SORTER-FINAL-RECORDING.md';
  fs.writeFileSync(path.join(root, 'docs/records', reportFile), `${md}\n`);
  if (!REPORT_ONLY) {
    if (usage.length) { fs.mkdirSync(path.join(root, 'fixtures/sorter-final'), { recursive: true }); fs.appendFileSync(path.join(root, 'fixtures/sorter-final/usage.jsonl'), `${usage.map((u) => JSON.stringify({ ...u, run: new Date().toISOString() })).join('\n')}\n`); }
    appendRun('sorter', { kind: 'live', calls: cap.answered, usd: Math.round(cap.spent * 1e6) / 1e6, note: halted(cap) ? 'stopped early' : 'complete' });
  }
  console.log(`\n${md.split('\n').slice(0, 5).join('\n')}\n(full report: docs/records/${reportFile})`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
