// partner-quote: synthetic partner replies through the reader with the recorded model. Cases are scored on the same fields a person compares (Key).
//   partner-quote          57 cases: right = what it did when recorded (observed.json), as packages/sourcing/test/partner-cases.unit.test.ts
//   partner-quote-fresh    30 cases written later, scored against the TRUTH written before the run (every field of the truth must match)
//   partner-quote-heldout  25 held-out cases, scored against the truth the same way
// A case with no cassette for the current prompt is "pending re-record": left out of the total and named in the note (never a live call).
import fs from 'node:fs';
import path from 'node:path';
import { readCassette } from '../packages/llm/src/index.ts';
import { PARTNER_QUOTE_TASK, QUOTE_INSTRUCTIONS, QUOTE_SCHEMA } from '../packages/sourcing/src/quote/index.ts';
import { CASES as MAIN } from '../fixtures/partner-cases/index.ts';
import { CASES as FRESH } from '../fixtures/partner-fresh/index.ts';
import { CASES as HELDOUT } from '../fixtures/partner-heldout/index.ts';
import type { PartnerCase } from '../fixtures/partner-cases/types.ts';
import { differences, keyOfTruth, mentionsOk, modelRequestText, runCase, type Key } from '../fixtures/partner-cases/run.ts';
import { plain, replayReader, type Eval } from './lib.ts';
import { fixtureGateway } from '../fixtures/shield/reader.ts';

const fx = (n: string) => path.resolve(import.meta.dirname, `../fixtures/${n}/observed.json`);
type Seen = { withModel: (Key & { usedModel: boolean }) | null; modelStatus: string };
// recorded = a cassette exists for the SHIELDED request (the name-shield gateway with the fixture dictionary: decision 28)
const keys = fixtureGateway();
const hasCassette = async (c: PartnerCase): Promise<boolean> => { const f = await keys.cassetteFileOf({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text: modelRequestText(c), maxTokens: 4000 }); return !!f && !!readCassette(f); };

function make(name: string, what: string, cases: PartnerCase[], mode: 'observed' | 'truth'): Eval {
  return {
    name, task: 'partner-quote', what,
    async run() {
      const { reader } = replayReader();
      const seen = mode === 'observed' ? (JSON.parse(fs.readFileSync(fx('partner-cases'), 'utf8')) as Record<string, Seen>) : null;
      const live: PartnerCase[] = [];
      for (const c of cases) if (await hasCassette(c)) live.push(c);
      let passed = 0;
      for (const c of live) {
        try {
          const full = await runCase(c, reader);
          if (full.result.modelFailed) continue;
          const key = plain(full.key);
          if (seen) { const o = seen[c.id]?.withModel; if (o) { const { usedModel, ...k } = o; if (full.result.usedModel === usedModel && JSON.stringify(key) === JSON.stringify(k)) passed++; } }
          else if (!differences(key, keyOfTruth(c)).length && mentionsOk(c, key)) passed++;
        } catch { /* missing cassette */ }
      }
      return { passed, total: live.length, note: cases.length > live.length ? `${cases.length - live.length} pending re-record` : undefined };
    },
  };
}
export const evals: Eval[] = [
  make('partner-quote', 'partner replies (57), vs the recorded run', MAIN, 'observed'),
  make('partner-quote-fresh', 'fresh partner replies (30), vs the truth', FRESH, 'truth'),
  make('partner-quote-heldout', 'held-out partner replies (25), vs the truth', HELDOUT, 'truth'),
];
