import { describe, expect, it } from 'vitest';
import { CARGO_CHECKS_KEY, cargoFlags, cargoFactLines, cleanCargoChecks, cleanCargoFacts, sameCargoFact, type CargoFacts } from '@spot/kernel/cargo';
import {
  CARGO_MODEL_KEYS, CargoModelZ, ENQUIRY_BASE_SCHEMA, ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, groundModelCargo, mergeCargoFacts, mergeCargoFlags, parseModel, readCargoFacts, readEnquiry, sentenceInMail,
  type ModelCargo,
} from '../src/read/index.ts';
import { cargoFactsColumn } from '../src/service/cargo-check.ts';
import { PortResolver } from '@spot/kernel';
import { ROWS } from './fixtures/ports.ts';

// Round 3.3, the owner's order: the enquiry model also reads the five cargo facts, each grounded in a sentence the CODE finds in the mail; the rules stay as the cross-check.
// Agree: shown (how 'agreed'). Differ, or only one source: never shown as a fact, a "check this" item for a person. Arithmetic only, nothing about price.

const NONE: ModelCargo = {
  piece_size: { length: 0, width: 0, height: 0, unit: 'none', sentence: '' },
  piece_weight: { value: 0, unit: 'none', sentence: '' },
  stackable: { value: 'not_stated', sentence: '' },
  dangerous_goods: { value: 'not_stated', un_numbers: [], classes: [], sentence: '' },
  temperature: { mode: 'not_stated', min: '', max: '', unit: 'none', sentence: '' },
};
const model = (o: Partial<ModelCargo>): ModelCargo => ({ ...NONE, ...o });
const MAIL = [
  'Please quote 1 x 40HC Shanghai to Jebel Ali.',
  'Each crate weighs 3,200 kg.',
  'Crate size 250 x 120 x 180 cm.',
  'Cargo is non-stackable.',
  'Batteries are UN 3480 class 9.',
  'Keep at +2 to +8 °C.',
].join('\n');

describe('the model\'s cargo facts are grounded by code', () => {
  it('keeps a fact whose sentence is in the mail and whose value is in that sentence', () => {
    const g = groundModelCargo(model({
      piece_weight: { value: 3200, unit: 'kg', sentence: 'Each crate weighs 3,200 kg.' },
      piece_size: { length: 250, width: 120, height: 180, unit: 'cm', sentence: 'Crate size 250 x 120 x 180 cm.' },
      stackable: { value: 'no', sentence: 'Cargo is non-stackable.' },
      dangerous_goods: { value: 'yes', un_numbers: ['UN 3480'], classes: ['9'], sentence: 'Batteries are UN 3480 class 9.' },
      temperature: { mode: 'range', min: '+2', max: '+8', unit: 'C', sentence: 'Keep at +2 to +8 °C.' },
    }), MAIL);
    expect(g.piece_weight).toMatchObject({ value: 3200, unit: 'kg', how: 'read_by_model', evidence: 'Each crate weighs 3,200 kg.' });
    expect(g.piece_size).toMatchObject({ value: { length: 250, width: 120, height: 180 }, unit: 'cm' });
    expect(g.stackable).toMatchObject({ value: false });
    expect(g.dangerous_goods).toMatchObject({ value: { un: ['3480'], classes: ['9'] } });
    expect(g.temperature).toMatchObject({ value: { min: 2, max: 8, mode: 'range' }, unit: 'C' });
  });
  it('a grounding failure drops the fact whole: a sentence not in the mail, or a value not in its sentence', () => {
    const g = groundModelCargo(model({
      piece_weight: { value: 3200, unit: 'kg', sentence: 'Every crate is about 3,200 kg.' },                 // sentence not in the mail
      piece_size: { length: 260, width: 120, height: 180, unit: 'cm', sentence: 'Crate size 250 x 120 x 180 cm.' },   // 260 is not in the sentence
      stackable: { value: 'yes', sentence: 'Please quote 1 x 40HC Shanghai to Jebel Ali.' },                    // no stacking word
      dangerous_goods: { value: 'yes', un_numbers: ['1263'], classes: [], sentence: 'Batteries are UN 3480 class 9.' },   // a UN number the sentence does not hold
      temperature: { mode: 'frozen', min: '', max: '', unit: 'none', sentence: 'Keep at +2 to +8 °C.' },        // "frozen" is not in it
    }), MAIL);
    expect(g).toEqual({});
  });
  it('"not stated" and "no" stay absent; a unit of none is not a stated size', () => {
    expect(groundModelCargo(model({ dangerous_goods: { value: 'no', un_numbers: [], classes: [], sentence: 'Batteries are UN 3480 class 9.' }, piece_size: { length: 250, width: 0, height: 0, unit: 'none', sentence: 'Crate size 250 x 120 x 180 cm.' } }), MAIL)).toEqual({});
    expect(sentenceInMail('ab', MAIL)).toBe(false);
    expect(sentenceInMail('each crate WEIGHS 3,200 kg', MAIL)).toBe(true);
  });
});

describe('the merge: model and rules', () => {
  const rules = readCargoFacts(MAIL);
  it('agree: shown as a fact (how agreed), no check', () => {
    const m = groundModelCargo(model({ piece_weight: { value: 3.2, unit: 'none', sentence: '' } }), MAIL);   // nothing grounded
    expect(m).toEqual({});
    const agreeing: CargoFacts = { piece_weight: { value: 3.2, unit: 't', evidence: 'Each crate weighs 3,200 kg.', how: 'read_by_model' } };   // 3.2 t = 3,200 kg
    const r = mergeCargoFacts({ piece_weight: rules.piece_weight! }, agreeing);
    expect(r.facts.piece_weight).toMatchObject({ value: 3200, unit: 'kg', how: 'agreed' });
    expect(r.checks).toEqual({});
  });
  it('differ: not shown; a check holding both readings', () => {
    const r = mergeCargoFacts({ piece_weight: rules.piece_weight! }, { piece_weight: { value: 2300, unit: 'kg', evidence: 'Each crate weighs 3,200 kg.', how: 'read_by_model' } });
    expect(r.facts).toEqual({});
    expect(r.checks.piece_weight).toMatchObject({ why: 'differ', model: { value: 2300, how: 'read_by_model' }, rules: { value: 3200, how: 'read_by_rules' } });
  });
  it('one source only: not shown; a check (model only, rules only)', () => {
    const r = mergeCargoFacts({ stackable: rules.stackable! }, { temperature: { value: { min: null, max: null, mode: 'chilled' }, unit: null, evidence: 'Keep at +2 to +8 °C.', how: 'read_by_model' } });
    expect(r.facts).toEqual({});
    expect(r.checks.stackable).toMatchObject({ why: 'rules_only', rules: { value: false } });
    expect(r.checks.stackable!.model).toBeUndefined();
    expect(r.checks.temperature).toMatchObject({ why: 'model_only', model: { value: { mode: 'chilled' } } });
  });
  it('the model was not asked or failed (null): one reading only, so nothing is shown; every rules fact is a check (rules only) for the person', () => {
    const r = mergeCargoFacts(rules, null);
    expect(r.facts).toEqual({});
    expect(Object.keys(r.checks).sort()).toEqual(Object.keys(rules).sort());
    for (const c of Object.values(r.checks)) { expect(c.why).toBe('rules_only'); expect(c.rules?.how).toBe('read_by_rules'); expect(c.model).toBeUndefined(); }
  });
  it('a grounding failure is "the model did not read it": the rules\' reading goes to a person, never shown', () => {
    const m = groundModelCargo(model({ piece_weight: { value: 3200, unit: 'kg', sentence: 'a sentence that is not in the mail at all' } }), MAIL);
    const r = mergeCargoFacts({ piece_weight: rules.piece_weight! }, m);
    expect(r.facts.piece_weight).toBeUndefined();
    expect(r.checks.piece_weight?.why).toBe('rules_only');
  });
  it('a check is never a fact anywhere: no flag, no partner-request line, not in cleanCargoFacts', () => {
    const r = mergeCargoFacts({ piece_weight: rules.piece_weight! }, { piece_weight: { value: 2300, unit: 'kg', evidence: 'x', how: 'read_by_model' } });
    const column = cargoFactsColumn(r.facts, r.checks) as Record<string, unknown>;
    expect(column[CARGO_CHECKS_KEY]).toBeTruthy();
    expect(cleanCargoFacts(column)).toEqual({});
    expect(cargoFlags(cleanCargoFacts(column), { mode: 'FCL', containerType: '40HC' })).toEqual([]);
    expect(cargoFactLines(cleanCargoFacts(column)).en).toEqual([]);
    expect(cleanCargoChecks(column).piece_weight?.why).toBe('differ');
  });
  it('the same fact in other units agrees (arithmetic only)', () => {
    expect(sameCargoFact('piece_size', { value: { length: 2.5, width: 1.2, height: 1.8 }, unit: 'm', evidence: '', how: 'read_by_rules' }, { value: { length: 250, width: 120, height: 180 }, unit: 'cm', evidence: '', how: 'read_by_model' })).toBe(true);
    expect(sameCargoFact('temperature', { value: { min: 2, max: 8, mode: 'range' }, unit: 'C', evidence: '', how: 'read_by_rules' }, { value: { min: 35.6, max: 46.4, mode: 'range' }, unit: 'F', evidence: '', how: 'read_by_model' })).toBe(true);
    expect(sameCargoFact('dangerous_goods', { value: { un: ['3480'], classes: ['9'] }, unit: null, evidence: '', how: 'read_by_rules' }, { value: { un: ['3480'], classes: [] }, unit: null, evidence: '', how: 'read_by_model' })).toBe(false);
  });
});

describe('the enquiry schema and instructions', () => {
  it('the enquiry schema holds the five facts, each with its sentence; the shared base (classifier, colleague request, images) does not', () => {
    const props = ENQUIRY_SCHEMA.properties as Record<string, { properties?: Record<string, unknown>; required?: string[]; additionalProperties?: boolean }>;
    expect(CARGO_MODEL_KEYS).toEqual(['piece_size', 'piece_weight', 'stackable', 'dangerous_goods', 'temperature']);
    for (const k of CARGO_MODEL_KEYS) {
      expect(props[k]!.properties!.sentence, k).toBeTruthy();
      expect(props[k]!.required!.sort(), k).toEqual(Object.keys(props[k]!.properties!).sort());
      expect(props[k]!.additionalProperties, k).toBe(false);
      expect(ENQUIRY_SCHEMA.required, k).toContain(k);
      expect((ENQUIRY_BASE_SCHEMA.properties as Record<string, unknown>)[k], k).toBeUndefined();
    }
    expect(ENQUIRY_INSTRUCTIONS).toMatch(/piece_size, piece_weight, stackable, dangerous_goods, temperature/);
    expect(ENQUIRY_INSTRUCTIONS).not.toMatch(/price|rate|cost/i);
  });
  it('the answer parser reads the five facts apart: an answer without them (or with a broken one) is still read for the lane, with no model cargo', () => {
    const base = { is_enquiry: true, customer_name: '', mode: 'FCL', origin: 'Shanghai', destination: 'Jebel Ali', goods: '', container_type: '40HC', container_count: 1, trucks: 0, truck_type: '', pallets: 0, pieces: 0, weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'likely', unsure_fields: [] };
    expect(parseModel(base)).toMatchObject({ mode: 'FCL', cargo: null });
    expect(parseModel({ ...base, ...NONE, piece_weight: { value: 'heavy' } })).toMatchObject({ cargo: null });
    expect(parseModel({ ...base, ...NONE })!.cargo).toEqual(NONE);
    expect(parseModel({ ...base, is_enquiry: 'yes' })).toBeNull();
    expect(CargoModelZ.safeParse(NONE).success).toBe(true);
  });
});

describe('the whole enquiry read', () => {
  const resolver = new PortResolver(ROWS).withHome('QA');
  const today = new Date('2026-12-01T00:00:00Z');
  const fake = (answer: unknown) => ({ id: 'fake', failures: 0, readJson: async () => answer });
  const mail = { from: 'buyer@example.com', fromName: 'Buyer', subject: 'Quote please', body: 'Please quote by air to Doha, ready 10 Dec 2026.\nEach crate weighs 3,200 kg.\nCargo is non-stackable.' };
  const answer = (cargo: Partial<ModelCargo>) => ({ is_enquiry: true, customer_name: '', mode: 'AIR', origin: '', destination: 'Doha', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0, weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'likely', unsure_fields: [], ...NONE, ...cargo });
  it('the model and the rules agree on the weight: shown; the model leaves stacking out: a check (rules only)', async () => {
    const r = await readEnquiry(mail, { reader: fake(answer({ piece_weight: { value: 3200, unit: 'kg', sentence: 'Each crate weighs 3,200 kg.' } })), resolver, companyCountry: 'QA', today });
    if (r.status !== 'read') throw new Error(r.status);
    expect(r.read.cargoFacts.piece_weight).toMatchObject({ how: 'agreed', value: 3200 });
    expect(r.read.cargoFacts.stackable).toBeUndefined();
    expect(r.read.cargoChecks.stackable?.why).toBe('rules_only');
  });
  it('a model answer without a usable cargo part: nothing shown; the rules\' facts go to the person (rules only)', async () => {
    const { piece_weight: _w, ...broken } = answer({});
    void _w;
    const r = await readEnquiry(mail, { reader: fake(broken), resolver, companyCountry: 'QA', today });
    if (r.status !== 'read') throw new Error(r.status);
    expect(r.read.readBy).toMatch(/model/);
    expect(r.read.cargoFacts).toEqual({});
    expect(r.read.cargoChecks.stackable).toMatchObject({ why: 'rules_only', rules: { how: 'read_by_rules', value: false } });
    expect(r.read.cargoChecks.piece_weight?.why).toBe('rules_only');
  });
  it('without a model (not asked): nothing shown; the rules\' facts go to the person (rules only)', async () => {
    const r = await readEnquiry(mail, { reader: null, resolver, companyCountry: 'QA', today });
    if (r.status !== 'read') throw new Error(r.status);
    expect(r.read.cargoFacts).toEqual({});
    expect(r.read.cargoChecks.piece_weight).toMatchObject({ why: 'rules_only', rules: { value: 3200, how: 'read_by_rules' } });
    expect(r.read.cargoChecks.stackable?.rules?.value).toBe(false);
  });
  it('the model call fails: nothing shown; the rules\' facts go to the person (rules only)', async () => {
    const failing = { id: 'fake', failures: 0, readJson: async () => { failing.failures++; throw new Error('api down'); } };
    const r = await readEnquiry(mail, { reader: failing, resolver, companyCountry: 'QA', today });
    if (r.status !== 'read') throw new Error(r.status);
    expect(r.read.modelFailed).toBe(true);
    expect(r.read.cargoFacts).toEqual({});
    expect(r.read.cargoChecks.piece_weight?.why).toBe('rules_only');
  });
});

// Round 4.0, the owner's order: "Dangerous-goods and temperature flags follow the same rule as the others: shown when model and rules agree, to the person when they differ."
describe('the dangerous-goods and temperature flags: the same rule as the facts (round 4.0)', () => {
  const DG = { kind: 'dangerous_goods' as const, text: 'Dangerous goods are mentioned (“UN 3480”): say so in the partner requests; acceptance, rates and documents differ.' };
  const RF = { kind: 'reefer' as const, text: 'Temperature-controlled cargo is mentioned (“+8 °C”): a reefer and its set temperature must be in the partner requests.' };
  const OOG = { kind: 'out_of_gauge' as const, text: 'Out-of-gauge or special equipment is mentioned (“flat rack”): standard rates will not apply.' };
  const dgFact = groundModelCargo(model({ dangerous_goods: { value: 'yes', un_numbers: ['3480'], classes: ['9'], sentence: 'Batteries are UN 3480 class 9.' } }), MAIL);
  const tempFact = groundModelCargo(model({ temperature: { mode: 'range', min: '2', max: '8', unit: 'C', sentence: 'Keep at +2 to +8 °C.' } }), MAIL);
  const kinds = (f: Array<{ kind: string }>) => f.map((x) => x.kind).sort();
  it('both read it: the rules\' flag is shown unchanged', () => {
    expect(mergeCargoFlags([DG, RF], { ...dgFact, ...tempFact })).toEqual([DG, RF]);
  });
  it('only the rules read it (the model was asked and read cargo, but not this): a check for the person that says so, never the flag', () => {
    const out = mergeCargoFlags([DG, RF], {});
    expect(kinds(out)).toEqual(['check_dangerous_goods', 'check_reefer']);
    expect(out.find((f) => f.kind === 'check_dangerous_goods')!.text).toBe('Only the rules found dangerous goods in this mail (“UN 3480”); the model’s reading did not. Check it, and mark the RFQ as dangerous goods if it is: until then the partner requests do not say so.');
  });
  it('only the model read it: a check naming the model\'s values (never the customer\'s sentence)', () => {
    const out = mergeCargoFlags([], { ...dgFact, ...tempFact });
    expect(kinds(out)).toEqual(['check_dangerous_goods', 'check_reefer']);
    expect(out.find((f) => f.kind === 'check_dangerous_goods')!.text).toMatch(/^Only the model found dangerous goods in this mail \(UN 3480, class 9\); the rules did not\./);
    expect(out.find((f) => f.kind === 'check_reefer')!.text).toMatch(/\(2 to 8 C\)/);
    for (const f of out) expect(f.text).not.toContain('Batteries are');
  });
  it('no second reading (the model not asked, failed, or no usable cargo part): the rules\' flag is a check too', () => {
    const out = mergeCargoFlags([DG, OOG], null);
    expect(kinds(out)).toEqual(['check_dangerous_goods', 'out_of_gauge']);
    expect(out.find((f) => f.kind === 'check_dangerous_goods')!.text).toMatch(/there was no second reading to confirm it/);
  });
  it('neither read it: nothing; every other flag passes through unchanged', () => {
    expect(mergeCargoFlags([OOG], {})).toEqual([OOG]);
    expect(mergeCargoFlags([], null)).toEqual([]);
  });
  it('on the whole read: a rules-only dangerous-goods flag leaves the RFQ\'s dangerous-goods mark OFF; an agreed one sets it', async () => {
    const resolver = new PortResolver(ROWS).withHome('QA');
    const today = new Date('2026-12-01T00:00:00Z');
    const mail = { from: 'buyer@example.com', fromName: 'Buyer', subject: 'Quote please', body: 'Please quote by air to Doha, ready 10 Dec 2026.\nBatteries are UN 3480 class 9.' };
    const answer = (cargo: Partial<ModelCargo>) => ({ is_enquiry: true, customer_name: '', mode: 'AIR', origin: '', destination: 'Doha', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0, weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'likely', unsure_fields: [], ...NONE, ...cargo });
    const fake = (a: unknown) => ({ id: 'fake', failures: 0, readJson: async () => a });
    const one = await readEnquiry(mail, { reader: fake(answer({})), resolver, companyCountry: 'QA', today });
    if (one.status !== 'read') throw new Error(one.status);
    expect(one.read.cargo.dangerousGoods).toBe(false);
    expect(one.read.flags.map((f) => f.kind)).toEqual(['check_dangerous_goods']);
    const both = await readEnquiry(mail, { reader: fake(answer({ dangerous_goods: { value: 'yes', un_numbers: ['3480'], classes: ['9'], sentence: 'Batteries are UN 3480 class 9.' } })), resolver, companyCountry: 'QA', today });
    if (both.status !== 'read') throw new Error(both.status);
    expect(both.read.cargo.dangerousGoods).toBe(true);
    expect(both.read.flags.map((f) => f.kind)).toEqual(['dangerous_goods']);
  });
});
