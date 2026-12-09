// THE FINAL BLIND PARTNER SET, RECORDING RUN (round 5.4; the MAIN SESSION runs it, once, untouched). Asks the quote reader's model about the 30 replies of fixtures/partner-final/partner-final-30.json
// with the request the product makes ("Mail date: 2026-12-09. We asked for: FCL 40HC x2 ..."), through the name-shield gateway with the fixture dictionary, and writes the cassettes. One call per reply.
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-partner-final.ts                              (dry pass: replay only, no key, no call; the exact call count and cost; writes ONLY docs/records/PARTNER-FINAL-RECORDING.dry-pass.md)
//   SPOT_RECORD=1 MAX_CALLS=<n> MAX_USD=<usd> pnpm exec tsx tools/scripts/record-partner-final.ts   (live; pre-flight first (tools/scripts/preflight.ts); the key is read from .env, never printed)
// Refuses a second live run (a recorded one in docs/records/blind-runs-final.json, or a recording for every reply) unless ALLOW_RERUN=1. Then score with run-partner-final.ts.
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { cassetteDir, createGateway, fixedDictionary, readCassette, setUsageSink } from '../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { askPartnerModel, PARTNER_QUOTE_TASK, QUOTE_INSTRUCTIONS, QUOTE_SCHEMA } from '../../packages/sourcing/src/quote/index.ts';
import { capOf, dropKeyOnDryPass, endRun, halted, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import { appendRun, finalRequestText, loadPartnerFinal, refuseSecondLive } from './lib/final-sets.ts';

loadEnv();
dropKeyOnDryPass();
// 30 calls expected, about USD 0.22 (the blind partner run of round 3.4 cost USD 0.215 for 30); the cap is a money cap (W10): the call count is stated, not a stop.
const CAP = capOf({ calls: 40, usd: 0.5 });
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

async function main(): Promise<void> {
  const cases = loadPartnerFinal();
  const dir = cassetteDir();
  const keyer = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'replay', dir });
  const task = (text: string) => ({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text, maxTokens: 4000 });
  const recorded = new Set<string>();
  for (const c of cases) { const f = await keyer.cassetteFileOf(task(finalRequestText(c))); if (f && readCassette(f)) recorded.add(c.id); }
  if (!REPORT_ONLY) {
    if (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed), or run with REPORT_ONLY=1. Nothing was called.'); process.exitCode = 2; return; }
    const refusal = refuseSecondLive('partner', recorded.size === cases.length);
    if (refusal) { console.error(`REFUSED: ${refusal}`); process.exitCode = 4; return; }
  }
  const usage: Array<{ task: string; model: string; status: string; in: number | null; out: number | null; cost: number | null }> = [];
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cost: e.cost }); });
  const capped = runClient(CAP);
  const cap = capped.stats;
  const recorder = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: REPORT_ONLY ? 'replay' : 'fill', client: capped.client, dir });
  const pending = new PendingCalls();
  const lines: string[] = [];
  for (const c of cases) {
    if (halted(cap)) break;
    const text = finalRequestText(c);
    if (REPORT_ONLY) { pending.caseId = c.id; await pending.note(keyer, task(text), c.id); continue; }
    if (recorded.has(c.id)) { lines.push(`| ${c.id} | already recorded |`); continue; }
    const { data, failed } = await askPartnerModel(recorder, text);
    lines.push(`| ${c.id} | ${failed ? 'FAILED' : data ? 'recorded' : 'unusable answer'} |`);
    process.stdout.write(`${c.id.padEnd(8)} ${failed ? 'FAILED' : 'recorded'}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }
  const ok = usage.filter((u) => u.status === 'ok');
  const sum = (f: (u: (typeof usage)[number]) => number | null) => ok.reduce((a, u) => a + (f(u) ?? 0), 0);
  const md = [
    `# Final blind partner set, recording run, ${new Date().toISOString().slice(0, 10)}${REPORT_ONLY ? ' (DRY PASS: replay only, no live call)' : ''}`,
    '',
    `${cases.length} replies (fixtures/partner-final/partner-final-30.json), task ${PARTNER_QUOTE_TASK}, date line 2026-12-09, the lane told as the product tells it. Already recorded: ${recorded.size}.`,
    `${liveCallsLine(cap)} (cap ${CAP.calls}); cost from the usage log USD ${sum((u) => u.cost).toFixed(6)} (money cap USD ${CAP.usd})${haltNote(cap)}. Tokens: ${sum((u) => u.in)} in, ${sum((u) => u.out)} out.`,
    ...(REPORT_ONLY ? [] : ['', '| reply | result |', '|---|---|', ...lines]),
    '', '## Refused or failed API calls', ...(cap.refusals.length ? cap.refusals.map((x) => `- ${x}`) : ['- none']),
    ...(REPORT_ONLY ? pending.report('record-partner-final', CAP, 'MAX_CALLS / MAX_USD') : []),
  ].join('\n');
  const reportFile = REPORT_ONLY ? 'PARTNER-FINAL-RECORDING.dry-pass.md' : 'PARTNER-FINAL-RECORDING.md';
  fs.writeFileSync(path.join(root, 'docs/records', reportFile), `${md}\n`);
  if (!REPORT_ONLY) {
    if (usage.length) { fs.mkdirSync(path.join(root, 'fixtures/partner-final'), { recursive: true }); fs.appendFileSync(path.join(root, 'fixtures/partner-final/usage.jsonl'), `${usage.map((u) => JSON.stringify({ ...u, run: new Date().toISOString() })).join('\n')}\n`); }
    appendRun('partner', { kind: 'live', calls: cap.answered, usd: Math.round(cap.spent * 1e6) / 1e6, note: halted(cap) ? 'stopped early' : 'complete' });
  }
  console.log(`\n${md.split('\n').slice(0, 5).join('\n')}\n(full report: docs/records/${reportFile})`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
