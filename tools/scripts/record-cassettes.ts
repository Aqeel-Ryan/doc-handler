// Records model cassettes by calling the LIVE model, on purpose. Never run by tests.
//   SPOT_RECORD=1 ANTHROPIC_API_KEY=... pnpm exec tsx tools/scripts/record-cassettes.ts [task-file.json ...]
// A task file holds one JsonTask ({name, instructions, schema, text, maxTokens?}) or an array of them; synthetic text only (the cassettes are committed).
// With no argument it reads every *.json in fixtures/llm-cassettes/tasks. With DATABASE_URL set, usage is written to llm_usage (no company: to LLM_USAGE_LOG if set); else it is only counted here.
// Cap: 50 calls or USD 0.20 by default (MAX_CALLS / MAX_USD replace it). REPORT_ONLY=1: dry pass, counts the tasks with no cassette; no key, no call, writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import type { JsonTask } from '../../packages/kernel/src/index.ts';
import { createPool } from '../../packages/db/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { cassetteDir, createGateway, fixedDictionary, installUsageSink, setUsageSink } from '../../packages/llm/src/index.ts';
import { recordCassette } from '../../packages/llm/src/record.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { capOf, dropKeyOnDryPass, halted, endRun, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';

loadEnv();
dropKeyOnDryPass();
const CAP = capOf({ calls: 50, usd: 0.2 });

function taskFiles(): string[] {
  const tasksDir = path.join(cassetteDir(), 'tasks');
  const files = process.argv.slice(2).filter((a) => a !== '--');
  return files.length ? files : fs.existsSync(tasksDir) ? fs.readdirSync(tasksDir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(tasksDir, f)) : [];
}
const tasksOf = (f: string): JsonTask[] => { const parsed = JSON.parse(fs.readFileSync(f, 'utf8')) as JsonTask | JsonTask[]; return Array.isArray(parsed) ? parsed : [parsed]; };

/** Dry pass: how many of the task files' tasks have no cassette (each would be one live call). Writes nothing. */
async function dryPass(): Promise<void> {
  const keyer = createGateway({ mode: 'replay', dir: cassetteDir(), dictionary: fixedDictionary(FIXTURE_DICTIONARY) });
  const pending = new PendingCalls();
  let n = 0;
  for (const f of taskFiles()) for (const t of tasksOf(f)) { n++; await pending.note(keyer, t, path.basename(f)); }
  console.log(`record-cassettes dry pass: ${n} task(s) in the task files, ${pending.total} with no cassette.`);
  pending.report('record-cassettes', CAP, 'MAX_CALLS / MAX_USD');
}

async function main(): Promise<void> {
  if (REPORT_ONLY) { await dryPass(); return; }
  if (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY) {
    console.error('Recording calls the live model and costs money. Run it by hand with SPOT_RECORD=1 and ANTHROPIC_API_KEY set.');
    process.exitCode = 2;
    return;
  }
  const inputs = taskFiles();
  if (!inputs.length) { console.error(`No task files: pass paths, or put *.json in ${path.join(cassetteDir(), 'tasks')}.`); process.exitCode = 2; return; }
  const capped = runClient(CAP);

  const db = process.env.DATABASE_URL ? createPool(process.env.DATABASE_URL) : null;
  let calls = 0;
  if (db) installUsageSink(db); else setUsageSink(() => { calls++; });
  let failed = 0;
  try {
    for (const f of inputs) {
      for (const task of tasksOf(f)) {
        if (halted(capped.stats)) break;
        try {
          const r = await recordCassette(task, { dictionary: fixedDictionary(FIXTURE_DICTIONARY), client: capped.client });
          console.log(`recorded ${task.name}: ${path.relative(process.cwd(), r.file)}`);
        } catch (e) { failed++; console.error(`FAILED ${task.name} (${f}): ${(e as Error).message}`); }
      }
    }
  } finally { await db?.end(); }
  console.log(`done${db ? '' : ` (${calls} usage rows, not written to the database)`}; ${liveCallsLine(capped.stats)}; ${failed} task(s) not recorded`);
  if (!endRun(capped.stats) && failed) process.exitCode = 1;
}
void main();
