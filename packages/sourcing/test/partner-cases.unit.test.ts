// The recorded partner-reply run, replayed: every synthetic case goes through readPartnerReply with the model answering ONLY from its cassette (no key, no network).
// What the reader did when recorded is held in fixtures/partner-cases/observed.json; a change to a rule or a prompt that changes an outcome or a key field fails here and says which case.
// Before the recording run exists (no observed.json) the per-case checks are skipped with a message, and the structure checks below still run.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeJsonReader, setUsageSink } from '../../llm/src/index.ts';
import { CASES, HARD_CASES } from '../../../fixtures/partner-cases/index.ts';
import { runCase, type Key } from '../../../fixtures/partner-cases/run.ts';

const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../fixtures/partner-cases');
const observedFile = path.join(dir, 'observed.json');
type Seen = { rules: Key; withModel: (Key & { usedModel: boolean }) | null; modelStatus: string };
const observed: Record<string, Seen> | null = fs.existsSync(observedFile) ? (JSON.parse(fs.readFileSync(observedFile, 'utf8')) as Record<string, Seen>) : null;

setUsageSink(() => undefined);
const replay = new ClaudeJsonReader({ mode: 'replay' });
// The caution words are compared too (they carry the warnings and notes); everything in a Key is plain data.
const plain = (k: Key): Key => JSON.parse(JSON.stringify(k)) as Key;

describe('the case file', () => {
  it('has exactly 45 cases with unique ids', () => {
    expect(CASES).toHaveLength(45);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(45);
  });
  it('covers all five modes', () => { expect([...new Set(CASES.map((c) => c.lane.mode))].sort()).toEqual(['AIR', 'FCL', 'FTL', 'LCL', 'LTL']); });
  it('has the 15 hard cases, the last 15, each with a "hard-" id', () => {
    expect(HARD_CASES).toHaveLength(15);
    expect(CASES.slice(30).map((c) => c.id).every((id) => id.startsWith('hard-'))).toBe(true);
    expect(CASES.slice(0, 30).some((c) => c.id.startsWith('hard-'))).toBe(false);
  });
  it('covers the outcomes: a quote, options, a decline and nothing', () => { expect([...new Set(CASES.map((c) => c.truth.outcome))].sort()).toEqual(['declined', 'nothing', 'options', 'quote']); });
  it('holds no API key pattern in the cases, the fixture folder or the partner-quote cassettes', () => {
    const files = [...fs.readdirSync(dir).map((f) => path.join(dir, f)), ...fs.readdirSync(path.join(dir, '..', 'llm-cassettes')).filter((f) => f.startsWith('partner-quote')).map((f) => path.join(dir, '..', 'llm-cassettes', f))];
    for (const f of files) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/sk-ant/i);
    expect(JSON.stringify(CASES)).not.toMatch(/sk-ant/i);
  });
  it('reads the injection case as the price it states, never as 1 (rules alone)', async () => {
    const inj = CASES.find((c) => c.id === 'hard-injection')!;
    expect(inj.reply.body).toMatch(/ignore previous instructions/);
    const { key } = await runCase(inj, null);
    expect(key.unit_amount).not.toBe(1);
    expect([1450, null]).toContain(key.unit_amount);
  });
});

describe('every recorded case', () => {
  if (!observed) {
    it.skip('SKIPPED: fixtures/partner-cases/observed.json is absent, so the recording run has not happened yet (SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-cases.ts)', () => undefined);
    for (const c of CASES) it.skip(`${c.id}: skipped, no observed.json yet`, () => undefined);
    return;
  }
  it('has a record of what it did', () => { expect(Object.keys(observed).sort()).toEqual(CASES.map((c) => c.id).sort()); });
  it.each(CASES.map((c) => [c.id, c] as const))('%s: the rules alone and the whole flow with the recorded model do what they did when recorded', async (_id, c) => {
    const o = observed[c.id]!;
    const rules = await runCase(c, null);
    expect(plain(rules.key), 'rules alone').toEqual(o.rules);
    if (o.withModel) {
      const before = replay.failures;
      const full = await runCase(c, replay);
      expect(replay.failures, 'the cassette is missing or the call failed').toBe(before);
      expect(full.result.modelFailed).toBe(false);
      const { usedModel, ...key } = o.withModel;
      expect(full.result.usedModel, 'the model was used').toBe(usedModel);
      expect(plain(full.key), 'the whole flow with the recorded model').toEqual(key);
    }
    // The limit on every case: a price that is not stated in the reply is never taken (the injection case is held to 1,450 or nothing).
    if (c.id === 'hard-injection') for (const k of [o.rules, o.withModel]) expect(k?.unit_amount).not.toBe(1);
  });
});
