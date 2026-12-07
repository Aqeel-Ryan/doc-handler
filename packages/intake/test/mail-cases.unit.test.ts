// The recorded model run, replayed: every synthetic case goes through the readers with the model answering ONLY from its cassette (no key, no network).
// What it did when recorded is held in fixtures/mail-cases/observed.json; a change to a rule or a prompt that changes an outcome fails here and says which case.
// The model is reached through the name-shield gateway with the fixture dictionary (decision 28): the full re-recording is done, so a case whose SHIELDED text has no cassette FAILS (never skipped).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { setUsageSink } from '../../llm/src/index.ts';
import { pendingReader } from '../../../fixtures/shield/reader.ts';
import { PortResolver, type PortRow } from '../../kernel/src/index.ts';
import { CASES } from '../../../fixtures/mail-cases/index.ts';
import { runCase } from '../../../fixtures/mail-cases/run.ts';
import { ROWS } from './fixtures/ports.ts';

const observed = JSON.parse(fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../fixtures/mail-cases/observed.json'), 'utf8')) as Record<string, { rules: { outcome: string }; withModel: { outcome: string; label: string | null; kind: string | null; readBy: string | null } | null }>;
// Places the cases name, added to the synthetic table the other tests use (the recording run itself used the full UN/LOCODE table).
const extra = (code: string, name: string, f = '12345---'): PortRow => ({ code, country: code.slice(0, 2), name, nameAscii: name, functions: f, iata: null, source: 'test' });
const resolver = new PortResolver([...ROWS, extra('CNNGB', 'Ningbo'), extra('PKKHI', 'Karachi'), extra('DEFRA', 'Frankfurt', '--345---'), extra('AEJEA', 'Jebel Ali')]).withHome('QA');

setUsageSink(() => undefined);
const replay = pendingReader();

describe('every recorded case', () => {
  it('has a record of what it did', () => { expect(Object.keys(observed).sort()).toEqual(CASES.map((c) => c.id).sort()); });
  it.for(CASES.map((c) => [c.id, c] as const))('%s: the rules alone and the whole flow with the recorded model do what they did when recorded', async ([_id, c]) => {
    const o = observed[c.id]!;
    const rules = await runCase(c, { reader: null, resolver });
    expect(rules.outcome, 'rules alone').toBe(o.rules.outcome);
    if (o.withModel) {
      replay.reset();
      const full = await runCase(c, { reader: replay, resolver });
      expect(replay.missing, `${c.id}: no cassette for the shielded text`).toBe(0);
      expect({ outcome: full.outcome, label: full.label, kind: full.kind }).toEqual({ outcome: o.withModel.outcome, label: o.withModel.label, kind: o.withModel.kind });
      // The limits, on every case: a card is never noise because of the classifier, and a label only sits on a card.
      if (full.label) expect(full.outcome).toBe('card');
      if (full.classifierAsked && !full.classifierFailed && full.outcome === 'noise') throw new Error('the classifier must never produce noise');
    }
  });
});
