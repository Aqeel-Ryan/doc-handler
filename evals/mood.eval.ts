// mood-read: every synthetic mood case replayed (fixtures/mood-cases); right = the replay equals the recorded run AND no label is wrong or missed against the expected labels written before the run (same checks as packages/signals/test/mood-cases.unit.test.ts).
import fs from 'node:fs';
import path from 'node:path';
import { CASES, RFQ_ID } from '../fixtures/mood-cases/index.ts';
import { observe, score, type Observed } from '../fixtures/mood-cases/score.ts';
import { mentionsPrice, readMood, sentenceInMail, moodMailText } from '../packages/signals/src/index.ts';
import { pendingNote, replayReader, type Eval } from './lib.ts';

const recorded = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../fixtures/mood-cases/observed.json'), 'utf8')) as Record<string, Observed>;
export const evals: Eval[] = [{
  name: 'mood-read', task: 'mood-read', what: 'mood labels vs expected, replayed',
  async run() {
    const { reader } = replayReader();
    let passed = 0, pending = 0;
    for (const c of CASES) {
      reader.reset();
      try {
        const r = await readMood(reader, { rfqId: RFQ_ID, mailText: c.mail, language: c.lang, earlierCustomerMails: c.earlier });
        if (reader.missing) { pending++; continue; }
        if (!r) continue;
        const o = observe(r), s = score(c, o), text = moodMailText(c.mail);
        const grounded = r.labels.every((l) => sentenceInMail(l.sentence, text) && !mentionsPrice(l.sentence));
        if (JSON.stringify(o) === JSON.stringify(recorded[c.id]) && grounded && !s.wrong.length && !s.missed.length) passed++;
      } catch { if (reader.missing) pending++; }
    }
    return { passed, total: CASES.length - pending, note: pendingNote(pending) };
  },
}];
