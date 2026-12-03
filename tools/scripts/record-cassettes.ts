// Records model cassettes by calling the LIVE model, on purpose. Never run by tests.
//   SPOT_RECORD=1 ANTHROPIC_API_KEY=... pnpm exec tsx tools/scripts/record-cassettes.ts [task-file.json ...]
// A task file holds one JsonTask ({name, instructions, schema, text, maxTokens?}) or an array of them; synthetic text only (the cassettes are committed).
// With no argument it reads every *.json in fixtures/llm-cassettes/tasks. With DATABASE_URL set, usage is written to llm_usage (no company: to LLM_USAGE_LOG if set); else it is only counted here.
import fs from 'node:fs';
import path from 'node:path';
import type { JsonTask } from '../../packages/kernel/src/index.ts';
import { createPool } from '../../packages/db/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { cassetteDir, installUsageSink, recordCassette, setUsageSink } from '../../packages/llm/src/index.ts';

loadEnv();

async function main(): Promise<void> {
  if (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY) {
    console.error('Recording calls the live model and costs money. Run it by hand with SPOT_RECORD=1 and ANTHROPIC_API_KEY set.');
    process.exitCode = 2;
    return;
  }
  const tasksDir = path.join(cassetteDir(), 'tasks');
  const files = process.argv.slice(2).filter((a) => a !== '--');
  const inputs = files.length ? files : fs.existsSync(tasksDir) ? fs.readdirSync(tasksDir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(tasksDir, f)) : [];
  if (!inputs.length) { console.error(`No task files: pass paths, or put *.json in ${tasksDir}.`); process.exitCode = 2; return; }

  const db = process.env.DATABASE_URL ? createPool(process.env.DATABASE_URL) : null;
  let calls = 0;
  if (db) installUsageSink(db); else setUsageSink(() => { calls++; });
  let failed = 0;
  try {
    for (const f of inputs) {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8')) as JsonTask | JsonTask[];
      for (const task of Array.isArray(parsed) ? parsed : [parsed]) {
        try {
          const r = await recordCassette(task);
          console.log(`recorded ${task.name}: ${path.relative(process.cwd(), r.file)}`);
        } catch (e) { failed++; console.error(`FAILED ${task.name} (${f}): ${(e as Error).message}`); }
      }
    }
  } finally { await db?.end(); }
  console.log(`done${db ? '' : ` (${calls} calls, not written to the database)`}; ${failed} failed`);
  if (failed) process.exitCode = 1;
}
void main();
