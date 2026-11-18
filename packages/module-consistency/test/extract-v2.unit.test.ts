import { describe, expect, it } from 'vitest';
import { CATALOGUE, GROUPS_V2, OTHER_DETAILS_KEY, missingExpected, presenceOf } from '@marsa/kernel';
import { postprocessWith } from '../src/extract/postprocess.ts';
import { extractionJsonSchemaV2, extractionValidatorV2, fieldGuideV2, v2Spec } from '../src/extract-v2/spec.ts';
import { containersOf, legsOf, linesOf, parseNumber } from '../src/extract-v2/model.ts';
import { matchContainers, matchLegs, matchLines, samePlace, sameName, sumOf } from '../src/extract-v2/match.ts';
import { evaluateV2 } from '../src/extract-v2/checks.ts';
import { ALL_STUBS, C1, C2, C3, C3_BAD, arrival, arrivalWrong, bill, billWrongVoyage, booking, invoice, layoutAndOutput, packing, packingBad, packingReordered, snapshotOf, type DocStub } from './v2/synthetic.ts';

const rowsOf = (stub: Parameters<typeof snapshotOf>[0][number]) => snapshotOf([stub]).fields.map((f) => ({ id: f.id, path: f.path, raw: f.raw, norm: f.norm as never }));
const findings = (r: ReturnType<typeof evaluateV2>) => r.outcomes.filter((o) => o.status === 'finding').map((o) => (o as { candidate: { ruleId: string; subjectKey: string; title: string; detail: string } }).candidate);

describe('catalogue filtering: a document is only asked for what it can carry', () => {
  it('the model schema has exactly the catalogue fields of that document type', () => {
    for (const t of ['commercial_invoice', 'packing_list', 'final_bill_of_lading', 'arrival_notice', 'delivery_order', 'certificate_of_origin', 'booking_confirmation'] as const) {
      const props = Object.keys((extractionJsonSchemaV2(t) as { properties: object }).properties);
      // plus the catch-all list every extraction returns, which is never a field
      expect(props.filter((p) => p !== OTHER_DETAILS_KEY).sort()).toEqual([...CATALOGUE[t].expected, ...CATALOGUE[t].optional].sort());
      expect(props).toContain(OTHER_DETAILS_KEY);
    }
  });
  it('a field of another document type never reaches the schema, the guide or the validator', () => {
    expect(Object.keys((extractionJsonSchemaV2('arrival_notice') as { properties: object }).properties)).not.toContain('refs.invoice_no');
    expect(fieldGuideV2('arrival_notice')).not.toContain('refs.invoice_no');
    const { output } = layoutAndOutput(arrival);
    expect(extractionValidatorV2('arrival_notice').safeParse(JSON.parse(JSON.stringify({ ...output, 'refs.invoice_no': { value: 'X', block_ids: [], confidence: 'certain' } }))).success).toBe(false);
    expect(Object.keys(output).every((p) => presenceOf('arrival_notice', p) !== 'not_on_document')).toBe(true);
  });
  it('every hand-written model response validates against its own document type', () => {
    for (const stub of ALL_STUBS) {
      const { output } = layoutAndOutput(stub);
      const r = extractionValidatorV2(stub.docType).safeParse(JSON.parse(JSON.stringify(output)));
      expect(r.success, `${stub.name}: ${r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))}`).toBe(true);
    }
  });
  it('master and house B/L ask for different B/L numbers', () => {
    expect(Object.keys((extractionJsonSchemaV2('final_bill_of_lading', 'master') as { properties: object }).properties)).toContain('refs.house_bl_no');
    expect(Object.keys((extractionJsonSchemaV2('final_bill_of_lading', 'house') as { properties: object }).properties)).not.toContain('refs.house_bl_no');
  });
  it('the Review list: an expected field with no value is reported, an optional one is not', () => {
    const found = rowsOf(packingReordered).map((r) => r.path);
    expect(missingExpected('packing_list', found)).toEqual(['refs.invoice_no']);
    expect(missingExpected('packing_list', rowsOf(packing).map((r) => r.path))).toEqual([]);
  });
});

describe('parsing the stubs through the real post-processing', () => {
  it('groups become indexed, grounded, normalised values', () => {
    const { layout, output } = layoutAndOutput(booking);
    const c = postprocessWith(v2Spec('booking_confirmation'), layout, output);
    const byPath = new Map(c.map((x) => [x.path, x]));
    expect(byPath.get('routing.legs[1].vessel')?.raw).toBe('MSC AURORA');
    expect(byPath.get('routing.legs[1].departure')?.norm).toEqual({ t: 'date', v: '2026-09-27' });
    expect(byPath.get('routing.legs[1].imo')?.type).toBe('imo');
    expect(c.every((x) => x.confidence > 0)).toBe(true);
    expect(byPath.has('routing.legs[0].imo')).toBe(false); // a value the leg does not print is not stored
  });
  it('a value that is not in the cited text is zeroed (grounding still applies)', () => {
    const { layout, output } = layoutAndOutput(invoice);
    layout.pages[0]!.blocks[0]!.text = 'something else';
    const c = postprocessWith(v2Spec('commercial_invoice'), layout, output);
    expect(c.find((x) => x.path === 'refs.invoice_no')?.confidence).toBe(0);
  });
  it('numbers: thousands and decimals', () => {
    expect(parseNumber('15,400.00')).toBe(15400);
    expect(parseNumber('1.234,50')).toBe(1234.5);
    expect(parseNumber('171.000 KGS')).toBe(171);
    expect(parseNumber('10 CARTONS')).toBe(10);
  });
});

describe('matching lines (invoice to packing list)', () => {
  const inv = linesOf(rowsOf(invoice), 'commercial.lines');
  it('pairs by line number when the lines agree', () => {
    const m = matchLines(inv, linesOf(rowsOf(packing), 'packing.lines'));
    expect(m.pairs.map((p) => [p.inv.lineNo, p.pl.lineNo, p.by])).toEqual([[1, 1, 'line_no'], [2, 2, 'line_no'], [3, 3, 'line_no']]);
    expect(m.questions).toEqual([]);
  });
  it('pairs by HS code and description when the packing list has no line numbers or another order', () => {
    const m = matchLines(inv, linesOf(rowsOf(packingReordered), 'packing.lines'));
    expect(m.pairs.map((p) => [p.inv.index, p.pl.index, p.by])).toEqual([[0, 1, 'hs_description'], [1, 2, 'hs_description'], [2, 0, 'hs_description']]);
  });
  it('a line number that points at a different product is not trusted', () => {
    const pl = linesOf(rowsOf(packing), 'packing.lines');
    pl[0]!.lineNo = 3; pl[2]!.lineNo = 1; // swapped numbering
    const m = matchLines(inv, pl);
    expect(m.pairs.find((p) => p.inv.description === 'BRAKE PAD SET')?.pl.description).toBe('BRAKE PAD SET');
  });
  it('falls back to quantity when there is no HS code', () => {
    const a = linesOf(rowsOf(invoice), 'commercial.lines').map((l) => ({ ...l, hs: null, lineNo: null }));
    const b = linesOf(rowsOf(packingReordered), 'packing.lines').map((l) => ({ ...l, hs: null, description: null }));
    const m = matchLines(a, b);
    expect(m.pairs.map((p) => p.by)).toEqual(['quantity', 'quantity', 'quantity']);
  });
  it('two equally good candidates become a question for a person, not a guess', () => {
    const a = [{ ...inv[0]!, lineNo: null }];
    const pl = linesOf(rowsOf(packing), 'packing.lines').slice(0, 1);
    const twin = { ...pl[0]!, index: 5, lineNo: null }; pl[0] = { ...pl[0]!, lineNo: null };
    const m = matchLines(a, [pl[0]!, twin]);
    expect(m.pairs).toEqual([]);
    expect(m.questions).toMatchObject([{ invoiceLine: 0, why: 'ambiguous', candidates: [0, 5] }]);
  });
  it('a line with no partner while the packing list has unpaired lines is a question; the answer is used next time', () => {
    const a = linesOf(rowsOf(invoice), 'commercial.lines');
    const b = linesOf(rowsOf(packing), 'packing.lines').map((l, i) => (i === 1 ? { ...l, lineNo: 9, description: 'GASKET KIT', hs: '8484.10', qty: 7 } : l));
    const first = matchLines(a, b);
    expect(first.questions.map((q) => q.invoiceLine)).toEqual([1]);
    const decided = matchLines(a, b, { 1: 1 });
    expect(decided.questions).toEqual([]);
    expect(decided.pairs.find((p) => p.inv.index === 1)?.by).toBe('decision');
    expect(matchLines(a, b, { 1: null }).pairs.some((p) => p.inv.index === 1)).toBe(false);
  });
});

describe('matching legs and containers', () => {
  it('legs pair by sequence, and by port pair when the sequences differ', () => {
    const b = legsOf(rowsOf(booking));
    expect(b).toHaveLength(2);
    expect(matchLegs(b, b).map((m) => m.by)).toEqual(['sequence', 'sequence']);
    const shifted = b.map((l) => ({ ...l, sequence: l.sequence + 5 }));
    expect(matchLegs(b, shifted).map((m) => m.by)).toEqual(['ports', 'ports']);
  });
  it('a document with only single vessel and port values (the current extraction) gives one synthetic leg', () => {
    const rows = [{ path: 'routing.vessel', raw: 'MSC AURORA' }, { path: 'routing.voyage', raw: 'FA441W' }, { path: 'routing.pod', raw: 'HAMAD PORT' }];
    expect(legsOf(rows)).toMatchObject([{ sequence: 1, vessel: 'MSC AURORA', voyage: 'FA441W', dischargePort: 'HAMAD PORT', synthetic: true }]);
    expect(legsOf([])).toEqual([]);
  });
  it('places and vessel names compare loosely but not wrongly', () => {
    expect(samePlace('HAMAD PORT', 'Hamad Port, Qatar')).toBe(true);
    expect(samePlace('HAMAD PORT', 'JEBEL ALI')).toBe(false);
    expect(samePlace(null, 'JEBEL ALI')).toBeNull();
    expect(sameName('MSC AURORA', 'M/V MSC AURORA')).toBe(true);
    expect(sameName('MSC AURORA', 'NORTHERN SPIRIT')).toBe(false);
  });
  it('containers pair by number; one character off is reported as near, never paired', () => {
    const a = containersOf(rowsOf(bill)), b = containersOf(rowsOf(packingBad));
    expect(b.map((c) => c.number)).toEqual([C1, C2, C3_BAD]);
    const m = matchContainers(a, b);
    expect(m.both).toHaveLength(2);
    expect(m.near.map((n) => [n.a.number, n.b.number])).toEqual([[C3, C3_BAD]]);
    expect(m.onlyA).toEqual([]);
  });
  it('sums', () => {
    expect(sumOf([1, 2, null])).toEqual({ sum: 3, complete: false });
    expect(sumOf([])).toEqual({ sum: 0, complete: false });
  });
});

describe('checks (evaluateV2)', () => {
  it('a consistent set raises nothing', () => {
    const r = evaluateV2(snapshotOf([invoice, packing, bill, booking, arrival]));
    expect(findings(r)).toEqual([]);
    expect(r.outcomes.filter((o) => o.status === 'satisfied').length).toBeGreaterThan(8);
    expect(r.questions).toEqual([]);
  });
  it('lines that do not add up to the total, and lines that disagree with the invoice', () => {
    const f = findings(evaluateV2(snapshotOf([invoice, packingBad])));
    const by = Object.fromEntries(f.map((x) => [x.subjectKey, x]));
    expect(by['packing_list:lines_gross_weight']?.detail).toContain('add up to 610');
    expect(by['packing_list:lines_gross_weight']?.detail).toContain('is 650');
    expect(by['line:0:qty']?.detail).toBe('Invoice line 1 shows 100; the matching packing list line shows 90.');
    expect(by['line:2:weight']?.detail).toContain('400');
    expect(f.some((x) => x.ruleId === 'V2.totals.amount')).toBe(false);
  });
  it('an invoice whose lines do not add up to its total is reported on the invoice', () => {
    const bad = { ...invoice, scalars: { ...invoice.scalars, 'commercial.total_amount': '15,900.00' } };
    expect(findings(evaluateV2(snapshotOf([bad]))).map((x) => x.ruleId)).toEqual(['V2.totals.amount']);
  });
  it('per-container figures and a near-miss container number', () => {
    const f = findings(evaluateV2(snapshotOf([bill, packingBad])));
    expect(f.map((x) => x.ruleId).sort()).toEqual(['V2.container.near', 'V2.container.weight', 'V2.totals.weight']);
    expect(f.find((x) => x.ruleId === 'V2.container.weight')?.detail).toContain(C2);
  });
  it('the B/L vessel is checked against the booking legs, the arrival notice against the final leg', () => {
    expect(findings(evaluateV2(snapshotOf([booking, billWrongVoyage]))).map((x) => x.title)).toEqual(['Voyage on the bill of lading differs from the booking']);
    const f = findings(evaluateV2(snapshotOf([booking, bill, arrivalWrong])));
    // its containers also add up to 660 kg against its own printed 600 kg
    expect(f.map((x) => x.ruleId).sort()).toEqual(['V2.container.weight', 'V2.leg.arrival', 'V2.totals.container_weight']);
    expect(f.find((x) => x.ruleId === 'V2.leg.arrival')?.detail).toContain('NORTHERN SPIRIT');
  });
  it('lines in another order, with no numbering, are still compared like with like', () => {
    expect(findings(evaluateV2(snapshotOf([invoice, packingReordered])))).toEqual([]);
  });
  it('ambiguity produces a pairing question on the packing list', () => {
    const twin = { ...packing, groups: { ...packing.groups, 'packing.lines': [...packing.groups!['packing.lines']!, { ...packing.groups!['packing.lines']![0]!, line_no: '' }].map((l, i) => (i === 0 ? { ...l, line_no: '' } : l)) } };
    const r = evaluateV2(snapshotOf([invoice, twin]));
    expect(r.questions[0]?.docType).toBe('packing_list');
    expect(r.questions[0]?.items.length).toBeGreaterThan(0);
  });
  it('every finding names the document it is on and the party that must fix it', () => {
    const r = evaluateV2(snapshotOf([invoice, packingBad, bill]));
    for (const c of findings(r) as unknown as Array<{ ownerPartyRole: string; subjectDocumentId: string; evidence: unknown[] }>) {
      expect(c.ownerPartyRole).toBe('shipper');
      expect(c.subjectDocumentId).toMatch(/^doc-/);
      expect(c.evidence.length).toBeGreaterThan(0);
    }
  });
  it('data from the current extraction (no groups) is accepted and simply not compared on them', () => {
    const v1 = (docType: 'commercial_invoice' | 'final_bill_of_lading', id: string, paths: Record<string, string>) => ({
      docs: { id, docType, versionId: `v-${id}` },
      fields: Object.entries(paths).map(([path, raw], i) => ({ id: `${id}${i}`, documentId: id, docType, path, raw, norm: null, confidence: 0.99, page: 1, bbox: null, verifications: {}, verificationDetail: {} })),
    });
    const a = v1('commercial_invoice', 'a', { 'cargo.gross_weight_kg': '600 KGS', 'cargo.containers[0].number': C1 });
    const b = v1('final_bill_of_lading', 'b', { 'routing.vessel': 'MSC AURORA', 'cargo.containers[0].number': C1 });
    expect(() => evaluateV2({ documents: [a.docs, b.docs], fields: [...a.fields, ...b.fields] })).not.toThrow();
    expect(findings(evaluateV2({ documents: [a.docs, b.docs], fields: [...a.fields, ...b.fields] }))).toEqual([]);
  });
});

describe('several containers on one document', () => {
  // Shaped like bill_of_lading_alt_1: two containers, each with its own figures, and no printed total.
  const two: DocStub = {
    name: 'HBL-SYN-MULTI', docType: 'final_bill_of_lading',
    scalars: { 'refs.bl_no': 'HBL-SYN-MULTI', 'parties.shipper_name': 'NOVA GEAR TRADING CO LTD', 'routing.pol': 'BUSAN', 'routing.pod': 'HAMAD PORT' },
    groups: { 'cargo.containers': [
      { number: C1, seal: 'SL2001', packages: '20 PALLETS', weight_kg: '18,500 KGS', volume_cbm: '28.00 CBM', goods_description: 'FRESH APPLES', hs_code: '0808.10' },
      { number: C2, seal: 'SL2002', packages: '20 PALLETS', weight_kg: '19,200 KGS', volume_cbm: '28.00 CBM', goods_description: 'FRESH PEARS', hs_code: '0808.30' }] },
  };
  it('the schema asks for every container with its own figures, and says a document may list several', () => {
    const schema = extractionJsonSchemaV2('final_bill_of_lading') as { properties: Record<string, { description: string; items: { properties: object } }> };
    expect(Object.keys(schema.properties['cargo.containers']!.items.properties)).toEqual(expect.arrayContaining(['number', 'packages', 'weight_kg', 'volume_cbm', 'goods_description', 'hs_code']));
    expect(schema.properties['cargo.containers']!.description).toMatch(/several containers/);
    expect(schema.properties['cargo.containers']!.description).toMatch(/Never merge containers or add their figures/);
  });
  it('each container keeps its own packages, weight, measurement, goods and HS code', () => {
    const cs = containersOf(rowsOf(two));
    expect(cs.map((c) => [c.index, c.number, c.packages, c.weightKg, c.volumeCbm, c.goods, c.hs])).toEqual([
      [0, C1, 20, 18500, 28, 'FRESH APPLES', '080810'],
      [1, C2, 20, 19200, 28, 'FRESH PEARS', '080830'],
    ]);
  });
  it('no printed total: nothing is added up and nothing is reported', () => {
    const r = evaluateV2(snapshotOf([two]));
    expect(findings(r)).toEqual([]);
    expect(r.outcomes.some((o) => o.ruleId.startsWith('V2.totals.container'))).toBe(false);
  });
  it('a printed total the containers do not add up to is reported on that document', () => {
    const withTotal = { ...two, scalars: { ...two.scalars, 'cargo.gross_weight_kg': '37,000 KGS', 'cargo.package_count': '40 PALLETS', 'cargo.volume_cbm': '56.00 CBM' } };
    const f = findings(evaluateV2(snapshotOf([withTotal])));
    expect(f.map((x) => x.ruleId)).toEqual(['V2.totals.container_weight']);
    expect(f[0]!.detail).toBe('The 2 containers on the final b/l add up to 37700 kg; the total on the same document is 37000 kg.');
  });
  it('measurement per container is compared across the B/L and the packing list', () => {
    const pl: DocStub = { name: 'PL-SYN-MULTI', docType: 'packing_list', groups: { 'cargo.containers': [
      { number: C1, volume_cbm: '28.00 CBM' }, { number: C2, volume_cbm: '31.50 CBM' }] } };
    const f = findings(evaluateV2(snapshotOf([two, pl])));
    expect(f.map((x) => x.ruleId)).toEqual(['V2.container.volume']);
    expect(f[0]!.title).toBe(`Measurements in container ${C2} differ between the final b/l and the packing list`);
  });
});

describe('group definitions', () => {
  it('each group names a key that exists', () => {
    for (const g of Object.values(GROUPS_V2)) expect(Object.keys(g.fields)).toContain(g.key);
  });
});
