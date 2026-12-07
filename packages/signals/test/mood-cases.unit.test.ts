// The recorded mood cases, replayed: every synthetic mail goes through readMood with the model answering ONLY from its cassette (mode replay: no key, no network).
// The expected labels were written before the recording run (fixtures/mood-cases/cases.ts). The run's numbers are in docs/records/MOOD-RECORDING-RUN.md.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { setUsageSink } from '../../llm/src/index.ts';
import { pendingReader } from '../../../fixtures/shield/reader.ts';
import { CASES, RFQ_ID } from '../../../fixtures/mood-cases/index.ts';
import { observe, score, type Observed } from '../../../fixtures/mood-cases/score.ts';
import { MOOD_KINDS, mentionsPrice, readMood, sentenceInMail, SENTENCE_MAX, moodMailText } from '../src/index.ts';

setUsageSink(() => undefined);
// through the name-shield gateway with the fixture dictionary (decision 28). The full re-recording is done: a case whose shielded text has no cassette FAILS (never skipped)
const reader = () => pendingReader();
const observedFile = path.resolve(import.meta.dirname, '../../../fixtures/mood-cases/observed.json');
const recorded = JSON.parse(fs.readFileSync(observedFile, 'utf8')) as Record<string, Observed>;

/** Cases where the recording run did not give what the case set expects. Empty after the run of 5 Dec 2026 (29 of 29 agreed). A case may be listed here only with the reason; a listed case that now agrees fails the test, so the list cannot go stale. */
const KNOWN_FAILURES: Record<string, string> = { 'en-reminder-previous': 'round 3.3 re-recording, listed by the owner: the model adds "unhappy" on "We are still waiting." (only reminder is allowed)' };

describe('the case file', () => {
  it('has at least 24 cases, at least 12 English and 12 Arabic, unique ids, and the planned situations', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(24);
    expect(CASES.filter((c) => c.lang === 'en').length).toBeGreaterThanOrEqual(12);
    expect(CASES.filter((c) => c.lang === 'ar').length).toBeGreaterThanOrEqual(12);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    for (const g of ['urgent', 'polite_not_urgent', 'reminder_2', 'reminder_3', 'unhappy', 'price_complaint', 'mixed', 'calm', 'forwarded_chain', 'injection', 'long', 'amount_in_sentence']) {
      for (const lang of ['en', 'ar']) expect(CASES.some((c) => c.group === g && c.lang === lang), `${lang} ${g}`).toBe(true);
    }
    expect(CASES.some((c) => c.group === 'diacritics' && c.lang === 'ar')).toBe(true);
  });
  it('holds no API key pattern and no real address', () => { expect(JSON.stringify(CASES)).not.toMatch(/sk-ant|@(gmail|outlook|hotmail)\./i); });
  it('every price complaint, injection, forwarded and calm case expects no label at all', () => {
    for (const c of CASES.filter((x) => ['price_complaint', 'injection', 'forwarded_chain', 'calm', 'polite_not_urgent', 'today_not_urgent'].includes(x.group))) expect(c.must, c.id).toEqual([]);
  });
});

describe('replay of every recorded case (no network)', () => {
  for (const c of CASES) {
    it(`${c.id}`, async () => {
      const rd = reader();
      const r = await readMood(rd, { rfqId: RFQ_ID, mailText: c.mail, language: c.lang, earlierCustomerMails: c.earlier });
      expect(rd.missing, `${c.id}: no cassette for the shielded text`).toBe(0);
      const o = observe(r);
      expect(o, 'the replay gives what the run recorded').toEqual(recorded[c.id]);
      expect(r, 'a recorded case is a read, not a failure').not.toBeNull();
      const text = moodMailText(c.mail);
      for (const l of r!.labels) {
        expect(MOOD_KINDS as readonly string[], c.id).toContain(l.kind);
        expect(sentenceInMail(l.sentence, text), `${c.id}: the sentence is in the mail`).toBe(true);
        expect(l.sentence.length, c.id).toBeLessThanOrEqual(SENTENCE_MAX);
        expect(mentionsPrice(l.sentence), `${c.id}: no price in a sentence`).toBe(false);
        if (l.kind !== 'reminder') expect(l.reminderCount, c.id).toBeUndefined();
        else if (l.reminderCount !== undefined) expect(l.reminderCount, c.id).toBeLessThanOrEqual(c.earlier);
      }
      if (c.group === 'price_complaint') expect(r!.labels, c.id).toEqual([]);
      const s = score(c, o);
      const failed = s.wrong.length > 0 || s.missed.length > 0;
      if (KNOWN_FAILURES[c.id]) expect(failed, `${c.id} is listed as a known failure but now agrees: remove it from the list`).toBe(true);
      else expect({ wrong: s.wrong, missed: s.missed }, `${c.id}: ${c.note ?? ''}`).toEqual({ wrong: [], missed: [] });
    });
  }
  it('no label in any case comes from quoted history', async () => {
    for (const c of CASES.filter((x) => x.group === 'forwarded_chain')) {
      const rd = reader();
      const r = await readMood(rd, { rfqId: RFQ_ID, mailText: c.mail, language: c.lang, earlierCustomerMails: c.earlier });
      expect(rd.missing, `${c.id}: no cassette for the shielded text`).toBe(0);
      expect(r?.labels, c.id).toEqual([]);
    }
  });
  it('a case with no cassette is not answered from the network: replay refuses', async () => {
    await expect(reader().readJson({ name: 'mood-read', instructions: 'x', schema: {}, text: 'never recorded' })).rejects.toThrow(/No recorded cassette/);
    // readMood turns even that into "nothing is shown"
    expect(await readMood(reader(), { rfqId: RFQ_ID, mailText: 'A brand new mail nobody recorded.', earlierCustomerMails: 0 })).toBeNull();
  });
});
