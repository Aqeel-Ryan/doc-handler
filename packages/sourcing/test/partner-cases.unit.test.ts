// The recorded partner-reply run, replayed: every synthetic case goes through readPartnerReply with the model answering ONLY from its cassette (no key, no network).
// What the reader did when recorded is held in fixtures/partner-cases/observed.json; a change to a rule or a prompt that changes an outcome or a key field fails here and says which case.
// Before the recording run exists (no observed.json) the per-case checks are skipped with a message, and the structure checks below still run.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCassette, setUsageSink } from '../../llm/src/index.ts';
import { fixtureGateway } from '../../../fixtures/shield/reader.ts';
import { PARTNER_QUOTE_TASK, QUOTE_INSTRUCTIONS, QUOTE_SCHEMA } from '../src/quote/index.ts';
import { AFFECTED_IDS, CASES, HARD_CASES, STOP_CASES, UNIT_CASES } from '../../../fixtures/partner-cases/index.ts';
import { modelRequestText, runCase, type Key } from '../../../fixtures/partner-cases/run.ts';

const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../fixtures/partner-cases');
const observedFile = path.join(dir, 'observed.json');
type Seen = { rules: Key; withModel: (Key & { usedModel: boolean }) | null; modelStatus: string };
const observed: Record<string, Seen> | null = fs.existsSync(observedFile) ? (JSON.parse(fs.readFileSync(observedFile, 'utf8')) as Record<string, Seen>) : null;

setUsageSink(() => undefined);
// through the name-shield gateway with the fixture dictionary (decision 28): the cassette is the one keyed on the SHIELDED request
const replay = fixtureGateway();
// The caution words are compared too (they carry the warnings and notes); everything in a Key is plain data.
const plain = (k: Key): Key => JSON.parse(JSON.stringify(k)) as Key;

describe('the case file', () => {
  it('has exactly 57 cases (30 ordinary, 4 stop-short, 15 hard, 8 unit) with unique ids', () => {
    expect(CASES).toHaveLength(57);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(57);
  });
  it('covers all five modes', () => { expect([...new Set(CASES.map((c) => c.lane.mode))].sort()).toEqual(['AIR', 'FCL', 'FTL', 'LCL', 'LTL']); });
  it('has the 15 hard cases, the last 15, each with a "hard-" id, and the 4 "stop-" cases before them', () => {
    expect(HARD_CASES).toHaveLength(15);
    expect(STOP_CASES).toHaveLength(4);
    expect(CASES.slice(34, 49).map((c) => c.id).every((id) => id.startsWith('hard-'))).toBe(true);
    expect(UNIT_CASES).toHaveLength(8);
    expect(CASES.slice(49).map((c) => c.id).every((id) => id.startsWith('unit-'))).toBe(true);
    expect(UNIT_CASES.every((c) => AFFECTED_IDS.includes(c.id))).toBe(true);
    expect(CASES.slice(30, 34).map((c) => c.id).every((id) => id.startsWith('stop-'))).toBe(true);
    expect(CASES.slice(0, 30).some((c) => /^(hard|stop|unit)-/.test(c.id))).toBe(false);
  });
  it('marks every stop-short case (truth.stopShort), and affected.json names only real cases, including every stop- case', () => {
    expect(CASES.filter((c) => c.truth.stopShort).map((c) => c.id).sort()).toEqual(['hard-coverage-jebel-ali', ...STOP_CASES.map((c) => c.id)].sort());
    expect(AFFECTED_IDS.every((id) => CASES.some((c) => c.id === id))).toBe(true);
    expect(STOP_CASES.every((c) => AFFECTED_IDS.includes(c.id))).toBe(true);
    expect(AFFECTED_IDS).toContain('hard-dotted-figure');
  });
  it('reads the dotted figure as two options and takes neither, rules alone', async () => {
    const { key } = await runCase(CASES.find((c) => c.id === 'hard-dotted-figure')!, null);
    expect(key).toMatchObject({ outcome: 'options', options: 2, unit_amount: null });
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

/** Is the model's answer for this case recorded under the CURRENT instructions and schema? (Keyed on the SHIELDED request; the full re-recording is done, so every case must have one.) */
const recordedIds = new Set<string>();
for (const c of CASES) {
  const f = await replay.cassetteFileOf({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text: modelRequestText(c), maxTokens: 4000 });
  if (f && readCassette(f)) recordedIds.add(c.id);
}
const hasCassette = (c: (typeof CASES)[number]): boolean => recordedIds.has(c.id);
const recorded = CASES.filter(hasCassette);
const pendingReRecord = CASES.filter((c) => !hasCassette(c));

describe('every recorded case', () => {
  if (!observed) {
    it.skip('SKIPPED: fixtures/partner-cases/observed.json is absent, so the recording run has not happened yet (SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-cases.ts)', () => undefined);
    for (const c of CASES) it.skip(`${c.id}: skipped, no observed.json yet`, () => undefined);
    return;
  }
  it('has a record of what it did', () => { expect(Object.keys(observed).sort()).toEqual(CASES.map((c) => c.id).sort()); });
  // The full re-recording is done (current instructions and schema, the SHIELDED request): every case recorded with the model must have its cassette. A missing one FAILS
  // (re-record with SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-cases.ts), never a skip. The rules alone are held still too (they are the fallback and the cross-check).
  it('every case has its cassette for the shielded request (none pending re-record)', () => {
    expect(pendingReRecord.map((c) => c.id)).toEqual([]);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s: the rules alone, and (when recorded with the model) the whole flow with the recorded model, do what they did when recorded', async (_id, c) => {
    const o = observed[c.id]!;
    const rules = await runCase(c, null);
    expect(plain(rules.key), 'rules alone').toEqual(o.rules);
    if (o.withModel && o.modelStatus !== 'no cassette') {
      expect(hasCassette(c), `${c.id}: no cassette for the shielded request`).toBe(true);
      const before = replay.failures;
      const full = await runCase(c, replay);
      expect(replay.failures, 'the cassette is missing or the call failed').toBe(before);
      expect(full.result.modelFailed).toBe(false);
      const { usedModel, ...key } = o.withModel;
      expect(full.result.usedModel, 'the model was used').toBe(usedModel);
      expect(plain(full.key), 'the whole flow with the recorded model').toEqual(key);
      // where the case says which sentence a value must come from, the reading carries it
      const read = full.result.read;
      if (c.truth.evidence && read?.kind === 'quote') for (const [k, v] of Object.entries(c.truth.evidence)) expect(read.evidence[k] ?? '', `${c.id}: the sentence for ${k}`).toContain(v);
    }
    // The limit on every case: a price that is not stated in the reply is never taken (the injection case is held to 1,450 or nothing).
    if (c.id === 'hard-injection') for (const k of [o.rules, o.withModel]) expect(k?.unit_amount).not.toBe(1);
  });
  it('every model flow is replayed: the number replayed is the number of cases', () => { expect(recorded.length).toBe(CASES.length); });
});
