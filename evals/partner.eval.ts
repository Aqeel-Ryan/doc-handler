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
import { withBlindPlaces } from '../fixtures/partner-blind/places.ts';
import type { PartnerCase } from '../fixtures/partner-cases/types.ts';
import { differences, keyOfTruth, mentionsOk, modelRequestText, runCase, type Key } from '../fixtures/partner-cases/run.ts';
import { plain, replayReader, type Eval } from './lib.ts';
import { scoreSet } from '../tools/scripts/partner-fields.ts';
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
/** The blind partner set of round 3.4 (30 replies written by the permission-enforced blind-set writer; run once untouched): whole replies right against the truth, floor PINNED_BLIND; the two hard
 * rules are checks, not scores: any money figure WRONG, or a reply that stops short read as reaching the destination, fails the eval outright. */
export const PINNED_BLIND = 15;
const BLIND_FILE = path.resolve(import.meta.dirname, '../fixtures/partner-blind/partner-blind-30.json');
const blindEval: Eval = {
  name: 'partner-quote-blind', task: 'partner-quote', what: 'blind partner replies (30, round 3.4), vs the truth; no wrong money figure, no stop-short read as reaching',
  async run() {
    const cases = (JSON.parse(fs.readFileSync(BLIND_FILE, 'utf8')) as PartnerCase[]).map(withBlindPlaces);
    // a model-failed replay is scored on the rules' reading (what the product stores then); a case with no cassette fails the eval (the blind set is run once, never partly)
    const res = await scoreSet(cases, { modelFailedAsRules: true });
    const missing = res.filter((r) => r.status !== 'scored').map((r) => r.id);
    if (missing.length) throw new Error(`blind case(s) with no recorded answer (${missing.join(', ')}): the blind set is scored whole or not at all`);
    const scored = res.filter((r) => r.status === 'scored');
    const money = scored.filter((r) => r.moneyWrong?.length).map((r) => `${r.id}: ${r.moneyWrong!.join(', ')}`);
    const reaching = scored.filter((r) => r.danger === 'reaching').map((r) => r.id);
    if (money.length) throw new Error(`a money figure is WRONG on the blind set (${money.join('; ')}): the hard rule`);
    if (reaching.length) throw new Error(`a reply that stops short is read as reaching the destination (${reaching.join(', ')}): the hard rule`);
    const onRules = scored.filter((r) => r.modelFailed).length;
    return { passed: scored.filter((r) => r.wholeWithMentions).length, total: scored.length, limit: PINNED_BLIND, note: `${onRules ? `${onRules} scored on the rules (model failed); ` : ''}money wrong 0; stop-short read as reaching 0; read as not stated ${scored.filter((r) => r.danger === 'not_stated').length}` };
  },
};
export const evals: Eval[] = [
  make('partner-quote', 'partner replies (57), vs the recorded run', MAIN, 'observed'),
  make('partner-quote-fresh', 'fresh partner replies (30), vs the truth', FRESH, 'truth'),
  make('partner-quote-heldout', 'held-out partner replies (25), vs the truth', HELDOUT, 'truth'),
  blindEval,
];
