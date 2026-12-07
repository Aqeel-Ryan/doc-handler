import { describe, expect, it } from 'vitest';
import { readCargoFacts, sentencesOf } from '../src/read/cargo-facts.ts';

// DECISION 49: cargo facts are read by RULES, only when the customer states them, each grounded in the sentence that says it (at most 300 characters). English first (decision 52).
describe('piece size', () => {
  it('reads a size with its unit and keeps the sentence', () => {
    const f = readCargoFacts('Hello,\nWe need to move 2 pieces. Each piece is 13.2 x 2.4 x 2.5 m.\nThanks');
    expect(f.piece_size).toMatchObject({ value: { length: 13.2, width: 2.4, height: 2.5 }, unit: 'm', how: 'read_by_rules' });
    expect(f.piece_size!.evidence).toBe('Each piece is 13.2 x 2.4 x 2.5 m.');
  });
  it('reads 120x80x100cm, mm and inches as stated (nothing is converted here), and the longest piece of several', () => {
    expect(readCargoFacts('Pallets of 120x80x100cm.').piece_size).toMatchObject({ value: { length: 120, width: 80, height: 100 }, unit: 'cm' });
    expect(readCargoFacts('Crate 6000 x 1500 x 1800 mm.').piece_size).toMatchObject({ unit: 'mm', value: { length: 6000 } });
    const two = readCargoFacts('Boxes 60x40x40 cm. Also one beam 900 x 30 x 30 cm.');
    expect(two.piece_size!.value.length).toBe(900);
    expect(two.piece_size!.evidence).toBe('Also one beam 900 x 30 x 30 cm.');
  });
  it('reads a stated length alone ("longest piece 13 metres", "12 m long")', () => {
    expect(readCargoFacts('The longest piece is 13 metres.').piece_size).toMatchObject({ value: { length: 13, width: null, height: null }, unit: 'm' });
    expect(readCargoFacts('Steel pipes, 12 m long, 40 pieces.').piece_size).toMatchObject({ value: { length: 12 }, unit: 'm' });
  });
  it('takes nothing when the customer gave no unit or no size (a bare figure is not a stated length)', () => {
    expect(readCargoFacts('Please quote 3 x 40HC, ceramic tiles, 24 tons.').piece_size).toBeUndefined();
    expect(readCargoFacts('Dimensions 120 x 80 x 100.').piece_size).toBeUndefined();
    expect(readCargoFacts('').piece_size).toBeUndefined();
  });
  it('Arabic digits and the Arabic word for length are read', () => {
    expect(readCargoFacts('طول القطعة ١٢٫٥ متر').piece_size).toMatchObject({ value: { length: 12.5 }, unit: 'm' });
  });
});

describe('piece weight', () => {
  it('reads a weight only when it is ONE piece\'s: "each", "per piece", "the heaviest piece weighs"', () => {
    expect(readCargoFacts('There are 4 machines, 3,200 kg each.').piece_weight).toMatchObject({ value: 3200, unit: 'kg' });
    expect(readCargoFacts('Each piece weighs 2.5 tons.').piece_weight).toMatchObject({ value: 2.5, unit: 't' });
    expect(readCargoFacts('The heaviest piece is 12 tonnes.').piece_weight).toMatchObject({ value: 12, unit: 't' });
    expect(readCargoFacts('Weight 450 kg per piece.').piece_weight).toMatchObject({ value: 450, unit: 'kg' });
  });
  it('a total weight is not a piece weight', () => {
    expect(readCargoFacts('Total weight 24,000 kg, ready 20 December.').piece_weight).toBeUndefined();
    expect(readCargoFacts('Cargo: tiles, 24 tons.').piece_weight).toBeUndefined();
  });
  it('keeps the heaviest of several', () => {
    const f = readCargoFacts('Small ones are 50 kg each. The big one weighs 900 kg each.');
    expect(f.piece_weight).toMatchObject({ value: 900, unit: 'kg' });
  });
  it('Arabic digits with an Arabic unit', () => {
    expect(readCargoFacts('وزن القطعة ٥٠٠ كجم').piece_weight).toMatchObject({ value: 500, unit: 'kg' });
  });
});

describe('stackable', () => {
  it('reads "not stackable" and its variants as false, with the sentence', () => {
    for (const t of ['The cargo is not stackable.', 'Non-stackable pallets.', 'Please do not stack.', 'It cannot be stacked.', 'No stacking please.', 'Boxes are unstackable.']) {
      const f = readCargoFacts(`Hi. ${t} Thanks.`);
      expect(f.stackable?.value, t).toBe(false);
      expect(f.stackable!.evidence.length).toBeLessThanOrEqual(300);
    }
  });
  it('reads "stackable" as true, and nothing when it is not mentioned', () => {
    expect(readCargoFacts('The pallets are stackable two high.').stackable?.value).toBe(true);
    expect(readCargoFacts('Two pallets, 120 x 80 x 100 cm.').stackable).toBeUndefined();
  });
  it('an Arabic phrase is read', () => {
    expect(readCargoFacts('البضاعة غير قابلة للتكديس').stackable?.value).toBe(false);
  });
});

describe('dangerous goods', () => {
  it('reads the UN number and the class', () => {
    const f = readCargoFacts('This is dangerous goods, UN 1950, IMDG class 2.1, aerosols.');
    expect(f.dangerous_goods?.value).toEqual({ un: ['1950'], classes: ['2.1'] });
    expect(readCargoFacts('Cargo is UN3480 lithium batteries.').dangerous_goods?.value.un).toEqual(['3480']);
  });
  it('a plain mention without a number is still stated, with empty lists', () => {
    expect(readCargoFacts('It is hazardous cargo.').dangerous_goods?.value).toEqual({ un: [], classes: [] });
  });
  it('"non-DG", "not dangerous" and a bare "class 3" with no dangerous-goods word say nothing', () => {
    expect(readCargoFacts('Non-DG cargo, general goods.').dangerous_goods).toBeUndefined();
    expect(readCargoFacts('This cargo is not dangerous.').dangerous_goods).toBeUndefined();
    expect(readCargoFacts('Class 3 service level please.').dangerous_goods).toBeUndefined();
  });
});

describe('temperature', () => {
  it('reads a range, a single set point, and words', () => {
    expect(readCargoFacts('Keep at +2 to +8 °C.').temperature).toMatchObject({ value: { min: 2, max: 8, mode: 'range' }, unit: 'C' });
    expect(readCargoFacts('Temperature 2-8C throughout.').temperature).toMatchObject({ value: { min: 2, max: 8 }, unit: 'C' });
    expect(readCargoFacts('Frozen fish at -18°C.').temperature).toMatchObject({ value: { min: -18, max: -18 }, unit: 'C' });
    expect(readCargoFacts('It must be minus 20 to minus 18 degrees C.').temperature).toMatchObject({ value: { min: -20, max: -18 } });
    expect(readCargoFacts('The cargo is frozen.').temperature).toMatchObject({ value: { min: null, max: null, mode: 'frozen' }, unit: null });
    expect(readCargoFacts('Chilled vegetables.').temperature?.value.mode).toBe('chilled');
    expect(readCargoFacts('Needs temperature controlled transport.').temperature?.value.mode).toBe('controlled');
  });
  it('a figure with no temperature word is not a temperature', () => {
    expect(readCargoFacts('Please quote 2-8 pallets, 20 days.').temperature).toBeUndefined();
    expect(readCargoFacts('Arrival by 8 December.').temperature).toBeUndefined();
  });
});

describe('the evidence', () => {
  it('is at most 300 characters and always a sentence of the mail that holds the figure', () => {
    const long = `The cargo ${'is very special and '.repeat(30)}is not stackable.`;
    const f = readCargoFacts(`Hello.\n${long}\nBye`);
    expect(f.stackable!.evidence.length).toBeLessThanOrEqual(300);
    const text = 'Hello. One piece 13.2 x 2.4 x 2.5 m and each weighs 3200 kg. Not stackable.';
    const g = readCargoFacts(text);
    for (const fact of Object.values(g)) expect(text.replace(/\s+/g, ' ')).toContain(fact.evidence.slice(0, 20));
  });
  it('splits sentences on full stops, not on decimal points', () => {
    expect(sentencesOf('Piece 13.2 m long. It weighs 3.2 t.')).toEqual(['Piece 13.2 m long.', 'It weighs 3.2 t.']);
  });
  it('reads nothing from a mail that states nothing', () => {
    expect(readCargoFacts('Dear sir, please quote 2 x 40HC from Shanghai to Hamad. Cargo: tiles, 24 tons, ready 20 December. FOB.')).toEqual({});
  });
});

// ROUND 3.0: negations. A keyword next to a negation is never read as the positive fact; an explicit pattern gives stackable = false; a negation the rules cannot place makes the fact absent.
describe('negations (round 3.0)', () => {
  it('"X: no" and "X? nope" answers are read as not stackable', () => {
    for (const t of ['Stackable: NO.', 'stackable? nope.', 'Stackable - no', 'Stackable: N', 'Stacking: no', 'stackable = false', 'Cartons are not stackable.', 'البضاعة قابلة للتكديس: لا']) {
      expect(readCargoFacts(t).stackable?.value, t).toBe(false);
    }
  });
  it('"X: yes" and plain positives stay true', () => {
    for (const t of ['Stackable: yes', 'Stackable - Y', 'Cartons can be stacked, max 2 high.', 'Pallets are stackable.', 'Not DG. Pallets are stackable.']) {
      expect(readCargoFacts(t).stackable?.value, t).toBe(true);
    }
  });
  it('a stacking word with a negation the rules cannot place is not shown', () => {
    for (const t of ['It is not DG and stackable.', 'Never stack-able in practice.', 'No idea if stacking works.']) {
      expect(readCargoFacts(t).stackable, t).toBeUndefined();
    }
  });
  it('a negated reefer, frozen, chilled or controlled word is not a temperature', () => {
    for (const t of ['No reefer needed.', 'not temperature controlled', 'Reefer: no', 'No temperature control required.', 'The goods are not frozen.', 'No refrigeration needed.', 'without cold chain', 'Temperature: ambient.', 'Reefer not required.', 'بدون تبريد']) {
      expect(readCargoFacts(t).temperature, t).toBeUndefined();
    }
  });
  it('a negated mode word makes every bare mode word of the mail unsure, but a stated figure is still read', () => {
    expect(readCargoFacts('Not frozen. Chilled transport please.').temperature).toBeUndefined();
    expect(readCargoFacts('No reefer needed for the boxes. Keep at +2 to +8 °C.').temperature?.value).toMatchObject({ min: 2, max: 8, mode: 'range' });
    expect(readCargoFacts('Chilled vegetables.').temperature?.value.mode).toBe('chilled');
    expect(readCargoFacts('Reefer: yes').temperature?.value.mode).toBe('chilled');
  });
  it('negated dangerous goods say nothing', () => {
    for (const t of ['Not DG.', 'non DG cargo', 'DG: no', 'Hazardous: No', 'Dangerous goods: none', 'No hazmat.', 'Nothing hazardous.', 'It is not dangerous.', 'The cargo is not a DG shipment.']) {
      expect(readCargoFacts(t).dangerous_goods, t).toBeUndefined();
    }
  });
  it('dangerous goods positives stay', () => {
    expect(readCargoFacts('Pallets carry flammable liquid, IMO class 3, UN1993.').dangerous_goods?.value).toEqual({ un: ['1993'], classes: ['3'] });
    expect(readCargoFacts('DG: yes, UN 1950 class 2.1').dangerous_goods?.value.un).toEqual(['1950']);
  });
  it('a negation in the same sentence as a UN number is unsure: no dangerous-goods fact', () => {
    expect(readCargoFacts('Not hazardous, UN1263 paint.').dangerous_goods).toBeUndefined();
  });
  it('a negation binds to its own fact only (W3 review, round 3.0)', () => {
    const a = readCargoFacts('Frozen fish not stackable.');
    expect(a.temperature?.value.mode).toBe('frozen');
    expect(a.stackable?.value).toBe(false);
    const b = readCargoFacts('Chilled goods no DG.');
    expect(b.temperature?.value.mode).toBe('chilled');
    expect(b.dangerous_goods).toBeUndefined();
    const c = readCargoFacts('Hazardous material not to be stacked.');
    expect(c.dangerous_goods?.value).toEqual({ un: [], classes: [] });
    expect(c.stackable?.value).toBe(false);
  });
  it('a negation further away in the clause is never read as stackable = true', () => {
    for (const t of ['None of the pallets can be stacked.', 'We do not think the cargo is stackable.']) {
      expect(readCargoFacts(t).stackable?.value, t).not.toBe(true);
    }
  });
});
