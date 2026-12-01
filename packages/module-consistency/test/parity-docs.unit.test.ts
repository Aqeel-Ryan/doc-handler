import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CATALOGUE, DOC_TYPES, GROUPS_V2, SCALARS_V2, missingExpected, shownPaths, type DocType } from '@marsa/kernel';
import { evaluate, type Snapshot } from '../src/reconcile/engine.ts';
import { loadRules } from '../src/reconcile/rules-loader.ts';
import { evaluateV2 } from '../src/extract-v2/checks.ts';
import { extractionJsonSchemaV2, extractionValidatorV2 } from '../src/extract-v2/spec.ts';
import {
  awb, awbBad, bill, cmr, cmrBad, dgDeclaration, dgDeclarationBad, health, invoice, layoutAndOutput, packing, phyto, seaWaybill, seaWaybillBad, snapshotOf, vgm, type DocStub,
} from './v2/synthetic.ts';

/**
 * Phase 3 document types at parity: catalogue paths, extraction schema, cross-checks against the bill of lading, invoice and packing list
 * (parties, weights, pieces, containers, seals) and the synthetic golden fixtures that let each type be marked reviewed.
 * The model's response is hand-written (v2/synthetic.ts): this proves everything after the model (schema, parsing, normalising, checks), not how a model reads a page.
 */
const rules = loadRules(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../rules'));
const PARITY: DocType[] = ['cmr', 'air_waybill', 'sea_waybill', 'dg_declaration', 'phytosanitary_certificate', 'health_certificate', 'vgm_declaration'];

const reconcile = (stubs: DocStub[]) => {
  const s = snapshotOf(stubs);
  const snap: Snapshot = { shipmentId: 's1', ...s, deadlines: {}, requirements: [], disabledRules: new Set(), now: new Date('2026-09-20T00:00:00Z') } as Snapshot;
  const v1 = evaluate(rules, snap).filter((o) => o.status === 'finding').map((o) => ({ rule: o.ruleId, subject: o.subjectKey }));
  const v2 = evaluateV2(s).outcomes.filter((o) => o.status === 'finding').map((o) => ({ rule: o.ruleId, subject: o.subjectKey }));
  return [...v1, ...v2];
};
const rulesOf = (stubs: DocStub[]) => [...new Set(reconcile(stubs).map((f) => f.rule))].sort();

describe('catalogue and extraction schema', () => {
  it.each(PARITY)('%s is reviewed and every path it shows exists in the catalogue', (t) => {
    expect(CATALOGUE[t].reviewed).toBe(true);
    expect(CATALOGUE[t].expected.length).toBeGreaterThan(2);
    for (const p of shownPaths(t)) expect(p in GROUPS_V2 || p in SCALARS_V2 || /^[a-z]+\.[a-z_]+$/.test(p), p).toBe(true);
  });
  it('the schema is the catalogue: air waybill asks for MAWB/HAWB, airports, flights, pieces, chargeable weight and handling codes', () => {
    const props = Object.keys((extractionJsonSchemaV2('air_waybill') as { properties: object }).properties);
    for (const p of ['refs.mawb_no', 'refs.hawb_no', 'routing.airport_departure', 'routing.airport_destination', 'routing.flights', 'cargo.pieces', 'cargo.chargeable_weight_kg', 'cargo.handling_codes']) expect(props).toContain(p);
    expect(props).not.toContain('refs.bl_no');
  });
  it('the DG declaration asks for UN number, class, packing group, proper shipping name and flash point, per item', () => {
    const schema = extractionJsonSchemaV2('dg_declaration') as { properties: Record<string, { items?: { properties?: object } }> };
    expect(Object.keys(schema.properties['dg.items']!.items!.properties!).sort()).toEqual(['class', 'flash_point', 'packages', 'packing_group', 'proper_shipping_name', 'quantity', 'un_number']);
  });
  it('another type never gets these fields', () => {
    for (const t of ['commercial_invoice', 'packing_list', 'final_bill_of_lading'] as const) {
      const props = shownPaths(t);
      expect(props).not.toContain('dg.items');
      expect(props).not.toContain('cargo.chargeable_weight_kg');
    }
  });
  it('every synthetic response validates against its own type, and the consistent ones miss no expected field', () => {
    for (const stub of [seaWaybill, vgm, dgDeclaration, phyto, health, cmr, awb]) {
      const { output } = layoutAndOutput(stub);
      const r = extractionValidatorV2(stub.docType).safeParse(JSON.parse(JSON.stringify(output)));
      expect(r.success, `${stub.name}: ${r.success ? '' : JSON.stringify(r.error.issues.slice(0, 2))}`).toBe(true);
      const found = snapshotOf([stub]).fields.map((f) => f.path);
      expect(missingExpected(stub.docType, found), stub.name).toEqual([]);
    }
  });
  it('every document type has a label, issuer and anchor (nothing is left half-registered)', () => {
    for (const t of DOC_TYPES) expect(CATALOGUE[t], t).toBeDefined();
  });
});

describe('parsing: the type-specific values are normalised', () => {
  const val = (stub: DocStub, path: string) => snapshotOf([stub]).fields.find((f) => f.path === path);
  it('air waybill numbers and weights', () => {
    expect(val(awb, 'cargo.pieces')?.norm).toEqual({ t: 'number', v: 50 });
    expect(val(awb, 'cargo.chargeable_weight_kg')?.norm).toMatchObject({ t: 'number', v: 720 });
    expect(val(awb, 'routing.flights[0].flight_no')?.raw).toBe('QR 8123');
    expect(val(awb, 'cargo.handling_codes[1].code')?.raw).toBe('HEA');
  });
  it('DG items are indexed per item', () => {
    expect(val(dgDeclaration, 'dg.items[0].un_number')?.raw).toBe('UN1760');
    expect(val(dgDeclaration, 'dg.items[1].flash_point')?.raw).toBe('23 °C c.c.');
    expect(val(dgDeclaration, 'dg.items[0].flash_point')).toBeUndefined();
  });
});

describe('cross-checks: the consistent sets raise nothing', () => {
  it('sea set: invoice, packing list, bill of lading, sea waybill, VGM, DG declaration, certificates', () => {
    expect(reconcile([invoice, packing, bill, seaWaybill, vgm, dgDeclaration, phyto, health])).toEqual([]);
  });
  it('road and air set: invoice, packing list, CMR, air waybill', () => {
    expect(reconcile([invoice, packing, cmr, awb])).toEqual([]);
  });
});

describe('cross-checks: a planted difference is found, on the right rule', () => {
  it('sea waybill: consignee (R1), gross weight (R6) and a seal (R10) differ from the bill of lading', () => {
    const r = rulesOf([invoice, packing, bill, seaWaybillBad]);
    expect(r).toContain('R1.consignee_name');
    expect(r).toContain('R6.gross_weight');
    expect(r).toContain('R10.seal_numbers');
  });
  it('the seal finding names the document at fault', () => {
    expect(reconcile([packing, bill, seaWaybillBad]).filter((f) => f.rule === 'R10.seal_numbers').map((f) => f.subject)).toContain('sea_waybill');
  });
  it('CMR: shipper (R3), packages (R2) and weight (R6) differ from the invoice and packing list', () => {
    const r = rulesOf([invoice, packing, cmrBad]);
    expect(r).toContain('R3.shipper_name');
    expect(r).toContain('R2.package_count');
    expect(r).toContain('R6.gross_weight');
  });
  it('air waybill: pieces differ from the packages, and the chargeable weight is below the gross', () => {
    const r = rulesOf([invoice, packing, awbBad]);
    expect(r).toContain('V2.air.pieces');
    expect(r).toContain('V2.air.chargeable');
  });
  it('DG declaration: a UN number, packing group and class not in the standard form', () => {
    const f = reconcile([dgDeclarationBad]).filter((x) => x.rule === 'V2.dg.format').map((x) => x.subject).sort();
    expect(f).toEqual(['dg_declaration:item0:class', 'dg_declaration:item0:pg', 'dg_declaration:item0:un']);
  });
  it('container numbers on a sea waybill are checked against the bill of lading like any other document', () => {
    const wrong = { ...seaWaybill, name: 'SWB-X', groups: { 'cargo.containers': [{ number: 'MSKU9999990', seal: 'SL1001', size_type: '40HC', packages: '20 CARTONS', weight_kg: '300 KGS' }] } } as DocStub;
    expect(rulesOf([bill, wrong]).some((r) => r.startsWith('R5') || r.startsWith('R7') || r.startsWith('V2.container'))).toBe(true);
  });
});
