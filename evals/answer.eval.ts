// customer-answer: every synthetic customer reply (fixtures/answer-cases) through the reader with the recorded model; right = the same reading as when recorded (observed.json), as in packages/answers/test/answer-cases.unit.test.ts.
import fs from 'node:fs';
import path from 'node:path';
import { CASES } from '../fixtures/answer-cases/index.ts';
import { keyOf, runCase, type Key } from '../fixtures/answer-cases/run.ts';
import { pendingNote, plain, replayReader, type Eval } from './lib.ts';

const observed = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../fixtures/answer-cases/observed.json'), 'utf8')) as Record<string, Key>;
export const evals: Eval[] = [{
  name: 'customer-answer', task: 'customer-answer', what: 'customer reply intent and values, replayed',
  async run() {
    const { reader } = replayReader();
    let passed = 0, pending = 0;
    const cases = CASES.filter((c) => observed[c.id]);
    for (const c of cases) {
      reader.reset();
      let same = false;
      try { same = JSON.stringify(plain(keyOf(await runCase(c, reader)))) === JSON.stringify(observed[c.id]); } catch { /* missing cassette: counted below */ }
      if (reader.missing) pending++; else if (same) passed++;
    }
    return { passed, total: cases.length - pending, note: pendingNote(pending) };
  },
}];
