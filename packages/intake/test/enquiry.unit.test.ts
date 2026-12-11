import { PortResolver } from '@spot/kernel';
import { describe, expect, it } from 'vitest';
import { enquiryFlags, readEnquiry, readEnquiryRules, readPieces, looksLikeEnquiry, type EnquiryRead } from '../src/index.ts';
import { FakeReader, TODAY, ctx, modelAnswer, resolver, ROWS } from './fixtures/ports.ts';
import { groundModel } from '../src/read/enquiry.ts';

const m = (subject: string, body: string) => ({ from: 'buyer@argus.example', fromName: 'Buyer', subject, body });
const rules = (subject: string, body: string, c = ctx()): EnquiryRead => readEnquiryRules(m(subject, body), c)!;

describe('each of the five modes read alone, English', () => {
  it('FCL: container type and count, places by sea', () => {
    const e = rules('Rate request', 'Please quote 2 x 40HC from Busan to Hamad port. Cargo: auto parts. Incoterm FOB. Ready 20 Nov 2026.');
    expect(e.mode).toBe('FCL');
    expect(e.equipment).toEqual({ container_type: '40HC', count: 2 });
    expect(e.origin).toMatchObject({ status: 'known', code: 'KRPUS', text: 'Busan' });
    expect(e.cargo).toMatchObject({ goods: 'auto parts', incoterm: 'FOB', readyDate: '2026-11-20' });
    expect(e.missing.some((x) => x.blocking)).toBe(false);
  });
  it('keeps the locality with its country code, even when the model returns only the country', async () => {
    const ports = new PortResolver([...ROWS, { code: 'CNNBO', country: 'CN', name: 'Ningbo', functions: '1-------' }]);
    const context = ctx({ resolver: ports });
    const enquiry = rules('Rate request', 'Please quote 2 x 40HC from Busan to CN, Ningbo.', context);
    expect(enquiry.dest).toMatchObject({ status: 'known', code: 'CNNBO', text: 'CN, Ningbo' });
    const other = rules('Rate request', 'Please quote 2 x 40HC from CN, Shanghai to Busan.', context);
    expect(other.origin).toMatchObject({ status: 'known', code: 'CNSGH', text: 'CN, Shanghai' });

    const labelled = m('RFQ', 'Please send us your best rate for this shipment:\nRoute: Ningbo, CN → Hamad, QA\nLoad: FCL, 2 × 40HC\nWeight / volume: 52,000 kg · 112 cbm');
    const reader = new FakeReader(modelAnswer({ origin: 'CN', destination: 'Hamad' }));
    const result = await readEnquiry(labelled, { ...context, reader });
    expect(reader.calls).toHaveLength(1);
    expect(result).toMatchObject({ status: 'read', read: {
      origin: { status: 'known', code: 'CNNBO', text: 'Ningbo, CN' },
      dest: { status: 'known', code: 'QAHMD', text: 'Hamad, QA' },
      cargo: { weightKg: 52000, volumeCbm: 112 },
    } });

  });

  it('LCL: cbm and kg', () => {
    const e = rules('LCL quote', 'LCL from Shanghai to Jebel Ali, 4.5 cbm, 1,200 kg. Goods: tiles.');
    expect(e.mode).toBe('LCL');
    expect(e.equipment).toEqual({ cbm: 4.5, kg: 1200 });
    expect(e.dest).toMatchObject({ status: 'known', code: 'AEJEA' });
    expect(e.origin).toMatchObject({ code: 'CNSGH' });
  });
  it('AIR: pieces and chargeable weight, places by air', () => {
    const e = rules('Urgent air freight quote', 'Please quote air freight from Incheon Airport to Doha, URGENT.\n3 pallets 120x80x100 cm, 150 kg each\n2 cartons 60x50x40 cm, 25 kg each\nCargo: spare parts. Incoterm FOB. Cargo ready 20th Nov.');
    expect(e.mode).toBe('AIR');
    expect(e.origin).toMatchObject({ status: 'known', code: 'KRICN' }); // the airport row, not the seaport
    expect(e.dest).toMatchObject({ status: 'known', code: 'QADOH' });
    expect(e.cargo).toMatchObject({ urgency: 'urgent', incoterm: 'FOB', readyDate: '2026-11-20', goods: 'spare parts', weightKg: 500 });
    expect(e.cargo.pieces).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }, { qty: 2, length_cm: 60, width_cm: 50, height_cm: 40, weight_kg: 25 }]);
    expect(e.equipment.pieces).toBe(5);
    expect(e.equipment.chargeable_kg).toBe(Math.max(500, Math.round(e.cargo.volumeCbm! * (1_000_000 / 6000) * 1000) / 1000));
    expect(e.assumptions.some((a) => a.field === 'chargeable_kg')).toBe(true);
  });
  it('FTL: trucks and type, places by road', () => {
    const e = rules('Truck quote Dammam to Doha', 'Need 2 full trucks (tautliner) from Dammam to Doha by road. Cargo: building materials, 40 tons.');
    expect(e.mode).toBe('FTL');
    expect(e.equipment).toEqual({ trucks: 2, truck_type: 'TAUTLINER' });
    expect(e.origin).toMatchObject({ status: 'known', code: 'SADMM' });
    expect(e.cargo.weightKg).toBe(40000);
  });
  it('LTL: pallets, kg', () => {
    const e = rules('LTL Dammam to Doha', 'Please quote a part load by truck from Dammam to Doha: 6 pallets, 2,400 kg.');
    expect(e.mode).toBe('LTL');
    expect(e.equipment).toEqual({ pallets: 6, kg: 2400 });
  });
  it('a road mail that says neither full truck nor part load leaves the mode blank: it is asked, not guessed', () => {
    const e = readEnquiryRules(m('Road freight', 'Quote for road freight Dammam to Doha, 3,000 kg of tiles.'), ctx());
    expect(e?.mode ?? null).toBeNull();
    expect(e?.missing.find((x) => x.field === 'mode')?.blocking).toBe(true);
  });
});

describe('each of the five modes read alone, Arabic', () => {
  it('FCL', () => {
    const e = rules('عرض سعر', 'نريد عرض سعر لشحن بحري حاوية كاملة، ٢ × 40HC من بوسان إلى الدوحة. البضاعة: قطع غيار');
    expect(e).toMatchObject({ mode: 'FCL', equipment: { container_type: '40HC', count: 2 } });
    expect(e.origin).toMatchObject({ status: 'known', code: 'KRPUS' });
    expect(e.dest).toMatchObject({ status: 'known', code: 'QADOH' });
    expect(e.cargo.goods).toBe('قطع غيار');
  });
  it('LCL', () => {
    const e = rules('عرض سعر', 'نريد عرض سعر شحن بحري مجمع من شنغهاي إلى جبل علي، الحجم ٥ متر مكعب، الوزن ١٢٠٠ كجم');
    expect(e).toMatchObject({ mode: 'LCL', equipment: { cbm: 5, kg: 1200 } });
    expect(e.dest).toMatchObject({ code: 'AEJEA' });
  });
  it('AIR', () => {
    const e = rules('عرض سعر شحن جوي', 'نريد عرض سعر لشحن جوي من انشون إلى الدوحة، عاجل. ٣ منصات بأبعاد ١٢٠×٨٠×١٠٠ سم، الوزن ١٢٠٠ كجم. البضاعة: قطع غيار.');
    expect(e).toMatchObject({ mode: 'AIR', cargo: { weightKg: 1200, urgency: 'urgent' } });
    expect(e.origin).toMatchObject({ status: 'known', code: 'KRICN' });
    expect(e.dest).toMatchObject({ code: 'QADOH' });
    expect(e.cargo.pieces).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: null }]);
  });
  it('FTL', () => {
    const e = rules('عرض سعر شاحنة', 'نحتاج عرض سعر لنقل بري بشاحنة كاملة من الدمام إلى الدوحة، الوزن ٢٠ طن');
    expect(e).toMatchObject({ mode: 'FTL', cargo: { weightKg: 20000 } });
    expect(e.origin).toMatchObject({ code: 'SADMM' });
  });
  it('LTL', () => {
    const e = rules('عرض سعر', 'نحتاج نقل بري شحنة جزئية من الدمام إلى الدوحة، ٦ منصات، الوزن ٢٤٠٠ كجم');
    expect(e).toMatchObject({ mode: 'LTL', equipment: { pallets: 6, kg: 2400 } });
  });
});

describe('a place is never guessed', () => {
  it('a name that names several ports stays as written, uncertain, with a question carrying the choices', () => {
    const e = rules('Quote', 'Please quote LCL from Busan to Doha port, 4 cbm, goods: tiles.');
    expect(e.dest).toMatchObject({ status: 'uncertain', reason: 'ambiguous', text: 'Doha port' });
    expect(e.questions).toEqual([expect.objectContaining({ field: 'destination', said: 'Doha port', options: expect.arrayContaining([expect.objectContaining({ value: 'QADOH' }), expect.objectContaining({ value: 'QAHMD' })]) })]);
    expect(e.blocks).toBe(true);
  });
  it('a place the table does not hold stays as the text with status uncertain, never a code', () => {
    const e = rules('Quote', 'Please quote 1 x 40HC from Santos to Jebel Ali. Cargo: coffee.');
    expect(e.origin).toMatchObject({ status: 'uncertain', text: 'Santos' });
    expect(e.questions).toEqual([]); // not asked of the customer: a person confirms it
    expect(e.blocks).toBe(true);
  });
  it('a numeric date is read the company country\'s way and stated; US reads month first', () => {
    const body = 'Quote LCL from Busan to Hamad, ready 03/04/2026, 2 cbm.';
    const qa = rules('Quote', body);
    expect(qa.cargo.readyDate).toBe('2026-04-03');
    expect(qa.assumptions[0]).toMatchObject({ field: 'ready_date', taken: { value: '2026-04-03', label: '3 April 2026' }, alternatives: [{ value: '2026-03-04', label: '4 March 2026' }] });
    expect(qa.questions).toEqual([]);
    expect(rules('Quote', body, ctx({ companyCountry: 'US' })).cargo.readyDate).toBe('2026-03-04');
    expect(rules('Quote', 'Quote LCL from Busan to Hamad, ready 25/11/2026.').assumptions).toEqual([]);
  });
  it('"tons" is metric except in the US, and stated; tonnes, MT and metric tons need no assumption', () => {
    const e = rules('Quote', 'Quote LCL from Busan to Hamad, 5 tons.');
    expect(e.cargo.weightKg).toBe(5000);
    expect(e.assumptions[0]).toMatchObject({ field: 'weight_kg', alternatives: [{ value: '4536' }] });
    expect(rules('Quote', 'Quote LCL from Busan to Hamad, 5 tons.', ctx({ companyCountry: 'US' })).cargo.weightKg).toBe(4536);
    for (const u of ['tonnes', 'MT', 'metric tons']) { const x = rules('Quote', `Quote LCL from Busan to Hamad, 5 ${u}.`); expect(x.cargo.weightKg).toBe(5000); expect(x.assumptions).toEqual([]); }
  });
  it('a per-unit weight is multiplied by the units and stated', () => {
    const e = rules('Quote', 'Quote FCL 2 x 40HC from Shanghai to Jebel Ali, 18 tons per container.');
    expect(e.cargo.weightKg).toBe(36000);
    expect(e.assumptions.find((a) => a.field === 'weight_kg')?.note).toMatch(/per unit/);
  });
  it('a container size with no type is asked, not made GP', () => {
    const e = rules('Quote', 'Quote FCL 2 x 40 from Shanghai to Jebel Ali. Cargo: toys.');
    expect(e.equipment).toEqual({ count: 2 });
    expect(e.questions).toEqual([expect.objectContaining({ field: 'container_type', options: [expect.objectContaining({ value: '40GP' }), expect.objectContaining({ value: '40HC' })] })]);
  });
  it('LCL with containers is a contradiction: asked, mode left blank', () => {
    const e = rules('Quote', 'LCL 2 x 40HC from Busan to Hamad');
    expect(e.questions[0]).toMatchObject({ field: 'mode' });
    expect(e.mode).toBeNull();
  });
});

describe('transshipment words are a preference, never a lane', () => {
  it('direct only', () => {
    const e = rules('Quote', 'FCL 1 x 40HC from Shanghai to Hamad, direct only please.');
    expect(e.transshipment).toEqual({ pref: 'direct_only', viaHub: null });
  });
  it('via a named hub', () => {
    const e = rules('Quote', 'FCL 1 x 40HC from Shanghai to Hamad via Jebel Ali.');
    expect(e.transshipment.pref).toBe('via_hub');
    expect(e.transshipment.viaHub).toMatchObject({ status: 'known', code: 'AEJEA', text: 'Jebel Ali' });
  });
  it('default is acceptable', () => { expect(rules('Quote', 'FCL 1 x 40HC from Shanghai to Hamad.').transshipment).toEqual({ pref: 'acceptable', viaHub: null }); });
  it('Arabic: direct', () => { expect(rules('عرض سعر', 'حاوية كاملة 1 × 40HC من شنغهاي إلى حمد، شحن مباشر فقط').transshipment.pref).toBe('direct_only'); });
});

describe('a possible second leg is reported, not acted on', () => {
  it('two modes in the customer\'s own words', () => {
    const e = rules('Quote', 'Please quote 1 x 40HC from Shanghai by sea to Jebel Ali, then truck to Doha. Cargo: tiles.');
    expect(e.possibleSecondLeg).toEqual({ kind: 'two_modes', evidence: expect.stringContaining('then truck to Doha') });
    expect(e.mode).toBe('FCL');                              // the lane is the FIRST leg only
    expect(e.dest).toMatchObject({ status: 'known', code: 'AEJEA' });
    expect(e.questions.some((q) => /doha/i.test(q.said))).toBe(false);
  });
  it('an inland place beyond the port', () => {
    const e = rules('Quote', 'FCL 1 x 40HC Shanghai to Jebel Ali with door delivery to our warehouse in Al Ain.');
    expect(e.possibleSecondLeg).toMatchObject({ kind: 'inland_beyond_port', evidence: expect.stringMatching(/door delivery/i) });
  });
  it('none when the mail names one leg', () => { expect(rules('Quote', 'FCL 1 x 40HC Shanghai to Jebel Ali.').possibleSecondLeg).toBeNull(); });
  it('the evidence is the customer\'s own words (it appears in the mail)', () => {
    const body = 'Please quote 1 x 40HC from Shanghai by sea to Jebel Ali, then truck to Doha.';
    expect(body.replace(/\s+/g, ' ')).toContain(rules('Quote', body).possibleSecondLeg!.evidence);
  });
});

describe('flags: what a person must look at', () => {
  it('out-of-gauge sets its cargo boolean; dangerous goods and reefer read by the rules ALONE are a check for the person (round 4.0), their booleans stay off', () => {
    const e = rules('Quote', 'FCL 1 x 40HC Shanghai to Jebel Ali. Cargo: UN 1950 aerosols, class 2.1, reefer at -18 C, out of gauge.');
    expect(e.flags.map((f) => f.kind).sort()).toEqual(['check_dangerous_goods', 'check_reefer', 'out_of_gauge']);
    expect(e.flags.find((f) => f.kind === 'check_dangerous_goods')!.text).toMatch(/^Only the rules found dangerous goods in this mail \(“UN 1950”\); there was no second reading/);
    expect(e.cargo).toMatchObject({ dangerousGoods: false, reefer: false, outOfGauge: true });
  });
  it('dangerous goods and reefer read by the rules AND the model: shown, and the booleans set (round 4.0)', async () => {
    const body = 'FCL 1 x 40HC Shanghai to Jebel Ali. Cargo: UN 1950 aerosols, class 2.1.\nReefer at -18 C please.';
    const r = new FakeReader(modelAnswer({
      dangerous_goods: { value: 'yes', un_numbers: ['1950'], classes: ['2.1'], sentence: 'FCL 1 x 40HC Shanghai to Jebel Ali. Cargo: UN 1950 aerosols, class 2.1.' },
      temperature: { mode: 'range', min: '-18', max: '-18', unit: 'C', sentence: 'Reefer at -18 C please.' },
    }));
    const out = await readEnquiry(m('Quote', body), ctx({ reader: r }));
    if (out.status !== 'read') throw new Error(out.status);
    expect(out.read.flags.map((f) => f.kind).sort()).toEqual(['dangerous_goods', 'reefer']);
    expect(out.read.cargo).toMatchObject({ dangerousGoods: true, reefer: true });
  });
  it('more than one container size, and more than one route', () => {
    expect(enquiryFlags('Quote 2 x 40HC and 1 x 20GP', resolver).map((f) => f.kind)).toEqual(['multiple_container_sizes']);
    expect(enquiryFlags('2 x 40HC and 2 x 40\' High Cube', resolver)).toEqual([]);
    const f = enquiryFlags('Rates please: Busan to Hamad, and also Shanghai to Jebel Ali.', resolver);
    expect(f.map((x) => x.kind)).toContain('multiple_routes');
    // one mail, one RFQ: the second route is a flag only, the lane is the first
    const e = rules('Quote', 'Please quote 1 x 40HC: Busan to Hamad, and also Shanghai to Jebel Ali.');
    expect(e.origin).toMatchObject({ code: 'KRPUS' });
    expect(e.flags.some((x) => x.kind === 'multiple_routes')).toBe(true);
  });
  it('no flags for a plain mail', () => { expect(rules('Quote', 'FCL 1 x 40HC Shanghai to Jebel Ali.').flags).toEqual([]); });
});

describe('pieces and the gate (ported)', () => {
  it('reads per-piece dimensions, in cm, m and mm, English and Arabic', () => {
    expect(readPieces('3 pallets 120x80x100 cm, 150 kg each')).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }]);
    expect(readPieces('2 x 60 x 50 x 40 cm and 1.2 x 0.8 x 1 m and 500x400x300 mm').map((p) => [p.qty, p.length_cm])).toEqual([[2, 60], [1, 120], [1, 50]]);
    expect(readPieces('٣ منصات بأبعاد ١٢٠×٨٠×١٠٠ سم، ١٥٠ كجم لكل')).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }]);
    expect(readPieces('2 boxes 40x30x20 cm, total 30 kg')[0]!.weight_kg).toBeNull();
    expect(readPieces('container 12000x2400x2600')).toEqual([]);
  });
  it('G1 (round 4.0): the plural and plain nouns of moving cargo pass the gate like the singular', () => {
    for (const body of ['We have IBC containers going to Santos.', 'Two shipments next month.', 'The cargo is ready on Monday.', 'One consignment of tiles.', 'Your quotes, please.']) {
      expect(looksLikeEnquiry({ from: 'a@b.example', subject: 'Hello', body }), body).toBe(true);
    }
  });
  it('G2 (round 4.0): a stated cargo fact passes the gate with no shipping word; a fact the rules are unsure of, or none, does not', () => {
    for (const body of [
      'We have crates for export, each crate is 120 cm long, 80 cm wide and 90 cm high.',
      'Fuel samples, UN1203 class 3, in drums.',
      'We need to move frozen beef from Buenos Aires to Rotterdam.',
      'Each pallet is 410 kg.',
    ]) expect(looksLikeEnquiry({ from: 'a@b.example', subject: 'Hello', body }), body).toBe(true);
    for (const body of ['Lunch on Friday at one?', 'The report is not hazardous to read.', 'Please find the minutes of the meeting attached.']) {
      expect(looksLikeEnquiry({ from: 'a@b.example', subject: 'Hello', body }), body).toBe(false);
    }
    // the exclusions still win over a stated fact
    expect(looksLikeEnquiry({ from: 'no-reply@b.example', subject: 'Hello', body: 'Each pallet is 410 kg.' })).toBe(false);
    expect(looksLikeEnquiry({ from: 'a@b.example', subject: 'Newsletter', body: 'unsubscribe. Each pallet is 410 kg.' })).toBe(false);
  });
  it('the cheap gate: shipping words in English and Arabic pass; no-reply and newsletters do not', () => {
    expect(looksLikeEnquiry({ from: 'a@b.example', subject: 'عرض سعر', body: 'نريد عرض سعر لشحن جوي' })).toBe(true);
    expect(looksLikeEnquiry({ from: 'no-reply@b.example', subject: 'rates', body: 'freight' })).toBe(false);
    expect(looksLikeEnquiry({ from: 'a@b.example', subject: 'Newsletter', body: 'unsubscribe freight news' })).toBe(false);
  });
});

describe('the model: rules first, every value checked against the mail', () => {
  const vague = 'Hi, we need rates for 2 containers from Santos to Dubai next month. Cargo is coffee beans. Thanks.';
  it('is asked also when the rules read the lane completely (round 4.0): for the cargo facts and the two flags only; the lane stays the rules\' own reading', async () => {
    const r = new FakeReader(modelAnswer({ mode: 'LCL', origin: 'Hamad', destination: 'Busan', is_enquiry: false, piece_weight: { value: 900, unit: 'kg', sentence: 'Each crate weighs 900 kg.' } }));
    const out = await readEnquiry(m('Quote', 'FCL 2 x 40HC from Busan to Hamad. Cargo: auto parts.\nEach crate weighs 900 kg.'), ctx({ reader: r }));
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]!.name).toBe('enquiry');
    if (out.status !== 'read') throw new Error(out.status);
    expect(out.read).toMatchObject({ readBy: 'rules', mode: 'FCL', origin: { code: 'KRPUS' }, equipment: { container_type: '40HC', count: 2 }, modelFailed: false });
    expect(out.read.cargoFacts.piece_weight).toMatchObject({ how: 'agreed', value: 900 });
  });
  it('a failed model call on a mail the rules read completely: the rules\' read stands, says so, and its cargo facts go to the person', async () => {
    const r = new FakeReader('fail');
    const out = await readEnquiry(m('Quote', 'FCL 2 x 40HC from Busan to Hamad. Cargo: auto parts.\nEach crate weighs 900 kg.'), ctx({ reader: r }));
    if (out.status !== 'read') throw new Error(out.status);
    expect(out.read).toMatchObject({ readBy: 'rules', modelFailed: true, cargoFacts: {} });
    expect(out.read.cargoChecks.piece_weight?.why).toBe('rules_only');
  });
  it('is asked for what the rules left open, and a value that IS in the mail is kept', async () => {
    const r = new FakeReader(modelAnswer({ mode: 'FCL', origin: 'Santos', destination: 'Dubai', goods: 'coffee beans', container_count: 2 }));
    const out = await readEnquiry(m('Quote', vague), ctx({ reader: r }));
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]!.name).toBe('enquiry');
    expect(out.status === 'read' && out.read).toMatchObject({ mode: 'FCL', cargo: { goods: 'coffee beans' }, equipment: { count: 2 }, readBy: expect.stringMatching(/model/) });
    if (out.status === 'read') { expect(out.read.origin).toMatchObject({ text: 'Santos', status: 'uncertain' }); expect(out.read.dest).toMatchObject({ code: 'AEDXB' }); }
  });
  it('every model value NOT in the mail is dropped', async () => {
    const r = new FakeReader(modelAnswer({
      mode: 'AIR', origin: 'Rotterdam', destination: 'Dubai', goods: 'electronics', container_count: 7, weight_kg: 9999, volume_cbm: 33, incoterm: 'DDP', ready_date: '2026-12-25',
      customer_name: 'Zeta Corp', container_type: '20GP', truck_type: 'tautliner', via_hub: 'Salalah', transshipment: 'via_hub', pallets: 9,
    }));
    const out = await readEnquiry(m('Quote', vague), ctx({ reader: r }));
    expect(out.status).toBe('read');
    if (out.status !== 'read') return;
    const e = out.read;
    expect(e.mode).toBeNull();                                  // no air words in the mail
    expect(e.origin).toMatchObject({ status: 'uncertain', text: 'Santos' }); // from the rules; "Rotterdam" is not in the mail
    expect(e.dest).toMatchObject({ code: 'AEDXB' });
    expect(e.cargo).toMatchObject({ goods: 'coffee beans', weightKg: null, volumeCbm: null, incoterm: null, readyDate: null });
    expect(e.equipment).toEqual({});
    expect(e.customerName).toBe('Buyer');                        // the sender's display name, not the model's "Zeta Corp"
    expect(e.transshipment).toEqual({ pref: 'acceptable', viaHub: null });
  });
  it('a model date or weight is kept only when the mail writes it (tons convert)', async () => {
    const r = new FakeReader(modelAnswer({ weight_kg: 5000, ready_date: '2026-11-25', incoterm: 'FOB' }));
    const out = await readEnquiry(m('Quote', 'Need rates please for 5 tons from Santos to Dubai, FOB, ready 25/11/2026.'), ctx({ reader: r }));
    expect(out.status === 'read' && out.read.cargo).toMatchObject({ weightKg: 5000, readyDate: '2026-11-25', incoterm: 'FOB' });
  });
  it('keeps cargo readiness and excludes a deadline to reply from the destination date', () => {
    const message = 'Please quote from Ningbo to Hamad.\nCargo ready: 12 Dec 2026\nWe would be grateful for your reply by 26 Nov 2026, 00:35 (Qatar time).';
    const model = modelAnswer({ ready_date: '2026-12-12', needed_by: '2026-11-26' });
    const grounded = groundModel(model, message, TODAY);
    expect(grounded.readyDate).toBe('2026-12-12');
    expect(grounded.neededBy).toBeUndefined();
    expect(rules('Quote', message + '\nDelivery needed by 22 Dec 2026.', ctx()).cargo.neededBy).toBe('2026-12-22');
  });
  it('a FAILED model call is not "not an enquiry": the mail goes to a person', async () => {
    const r = new FakeReader('fail');
    const out = await readEnquiry(m('Quote', vague.replace('Santos to Dubai', 'somewhere')), ctx({ reader: r }));
    expect(r.failures).toBe(1);
    expect(out.status).toBe('failed');
  });
  it('a failed call does not stop a rules read that stands, and says so', async () => {
    const r = new FakeReader('fail');
    const out = await readEnquiry(m('Quote', 'Please quote from Busan to Hamad, goods: tiles.'), ctx({ reader: r }));
    expect(out.status === 'read' && out.read.modelFailed).toBe(true);
  });
  it('G3 (round 4.0): a NEW mail that asks us outright and names the cargo is read although the model says "not an enquiry", with a check flag and confidence unsure', async () => {
    const r = new FakeReader(modelAnswer({ is_enquiry: false, mode: 'FCL', goods: 'aerosol cartons' }));
    const out = await readEnquiry(m('FW: aerosol shipment', 'Hi, can you handle this? See below.\n\nwe ship aerosol cartons, UN1950 class 2.1.'), ctx({ reader: r }));
    if (out.status !== 'read') throw new Error(out.status);
    expect(out.read.confidence).toBe('unsure');
    expect(out.read.flags.map((f) => f.kind)).toContain('check_enquiry');
    expect(out.read.cargo.goods).toBe('aerosol cartons');
  });
  it('G3 does not overrule the model on a reply, on the bare words "enquiry" or "RFQ", on a cargo description with no ask, or on an ask with no route and no cargo fact', async () => {
    for (const [subject, body] of [
      ['Re: Your questions on RFQ-2026-0042', 'Can you handle 40HC. FOB. Ready 15 Dec. Thanks.'],
      ['Re: Container rates', 'I am travelling and will respond to your shipping enquiry about containers when I return.'],
      ['Class A pallets', 'The pallets carry flammable liquid, IMO class 3, UN1993. Each pallet is 1.2m x 1m x 1.4m and 410 kg.'],
      ['Out of office', 'Your RFQ about the shipment of 2 x 40HC will be answered next week.'],
      ['Please quote the shipment', 'Container shipment, see the attached.'],   // an ask but no route and no stated cargo fact: the classifier's card, as before
    ] as const) {
      const out = await readEnquiry(m(subject, body), ctx({ reader: new FakeReader(modelAnswer({ is_enquiry: false })) }));
      expect(out.status, subject).toBe('not_enquiry');
    }
  });
  it('the model saying "not an enquiry" is believed when the rules found no route', async () => {
    const r = new FakeReader(modelAnswer({ is_enquiry: false }));
    const out = await readEnquiry(m('Rates', 'Our freight rates changed. Shipping update for November.'), ctx({ reader: r }));
    expect(out).toMatchObject({ status: 'not_enquiry', by: 'model' });
  });
  it('without a model, a mail that looks like an enquiry but cannot be read is "unread" (a person), not dropped', async () => {
    const out = await readEnquiry(m('Quote', 'Hi, can you quote for our shipment please? Regards'), ctx());
    expect(out.status).toBe('unread');
  });
  it('automatic mail is not an enquiry and never asks the model', async () => {
    const r = new FakeReader(modelAnswer());
    const out = await readEnquiry({ from: 'no-reply@x.example', subject: 'Freight rates newsletter', body: 'unsubscribe' }, ctx({ reader: r }));
    expect(out.status).toBe('not_enquiry');
    expect(r.calls).toHaveLength(0);
  });
  it('the model is shown the mail but the answer\'s schema carries no mail text back', async () => {
    const r = new FakeReader(modelAnswer());
    await readEnquiry(m('Quote', vague), ctx({ reader: r }));
    expect(Object.keys((r.calls[0]!.schema as { properties: object }).properties)).not.toContain('text');
    expect(TODAY.toISOString().slice(0, 10)).toBe('2026-11-12');
  });
});

describe('the chargeable weight assumption uses the company divisor', () => {
  const air = (c = ctx()) => rules('Urgent air freight quote', 'Please quote air freight from Incheon Airport to Doha.\n3 pallets 120x80x100 cm, 150 kg each\n2 cartons 60x50x40 cm, 25 kg each\nCargo: spare parts. Incoterm FOB.', c);
  it('states 6000 by default and 5000 when the company sets it', () => {
    const a = air().assumptions.find((x) => x.field === 'chargeable_kg')!;
    expect(a.text).toContain('6000 cm³ per kg');
    const b = air(ctx({ volumetricDivisor: 5000 })).assumptions.find((x) => x.field === 'chargeable_kg')!;
    expect(b.text).toContain('5000 cm³ per kg');
    expect(air(ctx({ volumetricDivisor: 5000 })).equipment.chargeable_kg).toBeGreaterThan(air().equipment.chargeable_kg as number);
  });
});
