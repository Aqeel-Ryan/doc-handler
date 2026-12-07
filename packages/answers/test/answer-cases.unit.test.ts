// The recorded answer cases, replayed: every synthetic case goes through readCustomerAnswer with the model answering ONLY from its cassette (no key, no network).
// What the reader did when recorded is held in fixtures/answer-cases/observed.json. Before the recording run exists the per-case checks are skipped with a message;
// the structure checks and the rules-only safety checks always run.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { setUsageSink } from '../../llm/src/index.ts';
import { pendingReader } from '../../../fixtures/shield/reader.ts';
import { CASES } from '../../../fixtures/answer-cases/index.ts';
import { keyOf, runCase, type Key } from '../../../fixtures/answer-cases/run.ts';

const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../fixtures/answer-cases');
const observedFile = path.join(dir, 'observed.json');
const observed: Record<string, Key> | null = fs.existsSync(observedFile) ? (JSON.parse(fs.readFileSync(observedFile, 'utf8')) as Record<string, Key>) : null;
setUsageSink(() => undefined);

describe('the case file', () => {
  it('has 40 cases with unique ids and the planned groups, English and Arabic', () => {
    expect(CASES).toHaveLength(40);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(40);
    const n = (g: string) => CASES.filter((c) => c.group === g).length;
    expect([n('plain_yes'), n('yes_condition'), n('counter'), n('too_expensive'), n('question'), n('change'), n('cancel'), n('other')]).toEqual([10, 5, 4, 3, 5, 6, 3, 4]);
    expect(CASES.some((c) => c.lang === 'ar') && CASES.some((c) => c.lang === 'en')).toBe(true);
  });
  it('holds no API key pattern', () => { expect(JSON.stringify(CASES)).not.toMatch(/sk-ant/i); });
});

describe('the rules alone (always run)', () => {
  it('never read a plain yes where a person reads none, and read every plain yes of the file as one', async () => {
    for (const c of CASES) {
      const r = await runCase(c, null);
      expect(r.plainYes, c.id).toBe(c.truth.plainYes);
    }
  });
  it('read the intent a person reads for every case the rules decide', async () => {
    for (const c of CASES) { const r = await runCase(c, null); if (!r.modelAsked && r.intent !== 'other') expect(r.intent, c.id).toBe(c.truth.intent); }
  });
  it('read the values of the change cases that the rules can read', async () => {
    for (const c of CASES.filter((x) => x.truth.values && x.truth.values.destination === undefined)) expect((await runCase(c, null)).values, c.id).toMatchObject(c.truth.values!);
  });
});

describe('every recorded case', () => {
  if (!observed) {
    it.skip('SKIPPED: no recording yet (fixtures/answer-cases/observed.json is missing). The owner records the cassettes after approving the cost estimate: SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-answer-cases.ts', () => undefined);
    return;
  }
  // through the name-shield gateway with the fixture dictionary (decision 28). The full re-recording is done: a recorded case whose shielded text has no cassette FAILS (never skipped)
  const replay = pendingReader();
  it.for(CASES.filter((c) => observed[c.id]))('$id', async (c) => {
    replay.reset();
    const key: unknown = JSON.parse(JSON.stringify(keyOf(await runCase(c, replay))));
    expect(replay.missing, `${c.id}: no cassette for the shielded text`).toBe(0);
    expect(key).toEqual(observed[c.id]);
  });
});
