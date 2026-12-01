import { describe, expect, it } from 'vitest';
import { bannerFor, compareToBaseline, scoreShipment, summarise, type EvalSummary, type Extracted } from '../src/eval/score.ts';

const e = (path: string, raw: string, v?: unknown): Extracted => ({ path, raw, norm: v === undefined ? null : { v } });

describe('scoreShipment', () => {
  const truth = { shipper_name: 'ABC Trading LLC', consignee_name: 'Shree Metals Private Limited', hs_code: '7604.21.00.00.00', package_count: 460, gross_weight_kg: 18240.0,
    container_numbers: ['MSKU4471880', 'TGHU6204415'], incoterm: 'FOB' };
  it('finds values regardless of case, punctuation and legal form', () => {
    const r = scoreShipment(truth, [
      e('parties.shipper_name', 'A.B.C. TRADING L.L.C.'), e('parties.consignee_name', 'SHREE METALS PVT LTD'),
      e('cargo.hs_codes[0]', '7604.21'), e('cargo.package_count', '460 CARTONS', 460), e('cargo.gross_weight_kg', '18,240.00 KGS'),
      e('cargo.containers[0].number', 'MSKU 4471880'), e('cargo.containers[1].number', 'TGHU6204415'), e('commercial.incoterm', 'FOB', 'FOB'),
    ]);
    expect(r).toEqual({ shipper_name: true, consignee_name: true, hs_code: true, package_count: true, gross_weight_kg: true, container_numbers: true, incoterm: true });
  });
  it('a wrong or missing value is a miss; a right value on any document is enough', () => {
    const r = scoreShipment(truth, [
      e('cargo.package_count', '480 CARTONS', 480), e('cargo.package_count', '460 CARTONS', 460), e('cargo.gross_weight_kg', '19,000 KGS'),
      e('cargo.containers[0].number', 'MSKU4471880'),
    ]);
    expect(r.package_count).toBe(true);
    expect(r.gross_weight_kg).toBe(false);
    expect(r.container_numbers).toBe(false); // one of two found
    expect(r.shipper_name).toBe(false);
  });
  it('weights compare as numbers with half a percent of slack', () => {
    expect(scoreShipment({ gross_weight_kg: 1000 }, [e('cargo.gross_weight_kg', '1004 KGS')]).gross_weight_kg).toBe(true);
    expect(scoreShipment({ gross_weight_kg: 1000 }, [e('cargo.gross_weight_kg', '1010 KGS')]).gross_weight_kg).toBe(false);
  });
  it('the HS code needs the first six digits', () => {
    expect(scoreShipment({ hs_code: '7604.21.00.00.00' }, [e('commercial.lines[0].hs_code', '7604.29')]).hs_code).toBe(false);
    expect(scoreShipment({ hs_code: '7604.21.00.00.00' }, [e('commercial.lines[2].hs_code', '760421')]).hs_code).toBe(true);
  });
  it('fields absent from the truth are not scored', () => expect(scoreShipment({ incoterm: null }, [])).toEqual({}));
});

describe('labels', () => {
  it('a synthetic report says so on its first line until real scans have been measured', () => {
    expect(bannerFor('synthetic', false)).toMatch(/^SYNTHETIC ONLY/);
    expect(bannerFor('synthetic', false)).toMatch(/No real scans have been measured yet/);
    expect(bannerFor('synthetic', true)).toMatch(/^SYNTHETIC ONLY.*reported separately/);
    expect(bannerFor('real', true)).toMatch(/^REAL SCANS/);
  });
  it('a real baseline is never compared with a synthetic run', () => {
    const syn: EvalSummary = { corpus: 'synthetic', overall: { hits: 1, total: 1 }, scanned: { hits: 0, total: 0 }, perField: {}, controlOpenFindings: null, unrecorded: [] };
    expect(compareToBaseline(syn, { ...syn, corpus: 'real' })[0]).toMatch(/different corpora/);
  });
});

describe('baseline comparison', () => {
  const base: EvalSummary = { corpus: 'synthetic', overall: { hits: 90, total: 100 }, scanned: { hits: 20, total: 24 }, perField: { gross_weight_kg: { hits: 9, total: 10 } }, controlOpenFindings: 0, unrecorded: [] };
  const same = () => structuredClone(base);
  it('passes when nothing got worse, or got better', () => {
    expect(compareToBaseline(same(), base)).toEqual([]);
    const better = same(); better.overall.hits = 95; better.scanned.hits = 24;
    expect(compareToBaseline(better, base)).toEqual([]);
  });
  it('allows one field of slack overall but none on scanned documents', () => {
    const a = same(); a.overall.hits = 89;
    expect(compareToBaseline(a, base)).toEqual([]);
    const b = same(); b.overall.hits = 88;
    expect(compareToBaseline(b, base)[0]).toMatch(/^overall/);
    const c = same(); c.scanned.hits = 19;
    expect(compareToBaseline(c, base)[0]).toMatch(/^scanned/);
  });
  it('flags a field that fell, a changed corpus, and a control shipment that now has problems', () => {
    const f = same(); f.perField.gross_weight_kg!.hits = 7;
    expect(compareToBaseline(f, base).join()).toMatch(/gross_weight_kg/);
    const c = same(); c.overall.total = 101;
    expect(compareToBaseline(c, base).join()).toMatch(/corpus changed/);
    const k = same(); k.controlOpenFindings = 2;
    expect(compareToBaseline(k, base).join()).toMatch(/control/);
  });
  it('a shipment with no recorded output is named, not counted, and more of them fails', () => {
    const s = summarise([{ dir: 'A', recorded: false, scanned: false, control: false, fields: { a: false } }, { dir: 'B', recorded: true, scanned: false, control: false, fields: { a: true } }]);
    expect(s.unrecorded).toEqual(['A']);
    expect(s.overall).toEqual({ hits: 1, total: 1 });
    expect(compareToBaseline({ ...same(), unrecorded: ['A', 'B'] }, { ...base, unrecorded: ['A'] }).join()).toMatch(/no recorded model output/);
  });
  it('summarise tallies by field and by scanned', () => {
    const s = summarise([
      { scanned: false, control: false, fields: { a: true, b: false } },
      { scanned: true, control: true, fields: { a: true }, openFindings: 1 },
    ]);
    expect(s.overall).toEqual({ hits: 2, total: 3 });
    expect(s.scanned).toEqual({ hits: 1, total: 1 });
    expect(s.perField.a).toEqual({ hits: 2, total: 2 });
    expect(s.controlOpenFindings).toBe(1);
  });
});
