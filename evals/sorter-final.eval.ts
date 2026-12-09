// The FINAL blind sorter set of round 5.4 (40 mails, fixtures/sorter-final/sorter-final-40.json; run once, untouched; never edited). Pinned here as two evals, REPLAY ONLY (no key, no network):
//   sorter-final        the rules sorter (no model) on the 40 mails: 32 as expected, floor PINNED_SORTER_FINAL = 32
//   sorter-final-cargo  the cargo facts of the mails whose truth is RFQ, through the product path (readEnquiry, replay of the recordings): 29 of 36 stated facts right, floor 29;
//                       21 shown, 0 wrong is a CHECK: a cargo fact shown wrong fails the eval outright (and the shown count must stay as pinned)
// A recording missing for a cargo read fails the eval (the set is scored whole or not at all). The scoring is the harness's own (tools/scripts/lib/final-sets.ts, sorter-final-read.ts), unchanged.
import { sortFixture } from '../packages/intake/test/fixtures/sort-heldout-run.ts';
import { loadSorterFinal } from '../tools/scripts/lib/final-sets.ts';
import { readFinalMail, scoreCargo, type CargoScore } from '../tools/scripts/lib/sorter-final-read.ts';
import { replayReader, type Eval } from './lib.ts';

export const PINNED_SORTER_FINAL = 32;
export const PINNED_CARGO_FINAL = 29;
export const PINNED_CARGO_STATED = 36;
export const PINNED_CARGO_SHOWN = 21;

/** The cargo reads of the RFQ mails of the set, scored. Throws when a recording is missing. */
export async function finalCargoScores(): Promise<CargoScore[]> {
  const out: CargoScore[] = [];
  for (const f of loadSorterFinal().filter((x) => x.expected === 'RFQ')) {
    const r = await readFinalMail(f, replayReader().reader);
    if (r.pending) throw new Error(`final sorter set: the cargo read of ${f.id} has no recording: the set is scored whole or not at all`);
    out.push(scoreCargo(f, r));
  }
  return out;
}

export const evals: Eval[] = [{
  name: 'sorter-final', task: 'sorter (rules, no model)', what: 'rules sorter on the final blind set (40 mails, round 5.4), as expected',
  async run() {
    const set = loadSorterFinal();
    let right = 0;
    for (const f of set) if ((await sortFixture(f)).sorted === f.expected) right++;
    return { passed: right, total: set.length, limit: PINNED_SORTER_FINAL };
  },
}, {
  name: 'sorter-final-cargo', task: 'enquiry (cargo facts)', what: 'cargo facts on the product path, final blind sorter set (RFQ mails, round 5.4): right / stated; no wrong fact shown',
  async run() {
    const cargo = await finalCargoScores();
    const sum = (k: 'stated' | 'right' | 'shown' | 'shownWrong' | 'toPerson') => cargo.reduce((a, c) => a + c[k], 0);
    if (sum('shownWrong') > 0) throw new Error(`a wrong cargo fact was SHOWN as a fact (${cargo.flatMap((c) => c.details.filter((d) => d.includes('SHOWN WRONG'))).join('; ')}): never allowed`);
    if (sum('stated') !== PINNED_CARGO_STATED) throw new Error(`final sorter set: ${sum('stated')} stated facts, pinned ${PINNED_CARGO_STATED}`);
    if (sum('shown') < PINNED_CARGO_SHOWN) throw new Error(`final sorter set: ${sum('shown')} cargo facts shown, pinned at least ${PINNED_CARGO_SHOWN} (0 wrong)`);
    return { passed: sum('right'), total: sum('stated'), limit: PINNED_CARGO_FINAL, note: `${sum('shown')} shown (0 wrong), ${sum('toPerson')} to a person` };
  },
}];
