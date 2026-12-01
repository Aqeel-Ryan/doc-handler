import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { normaliseValue, type DocType, type FieldType, type Requirement } from '@marsa/kernel';
import { evaluate, type Snapshot, type SnapshotField } from '../src/reconcile/engine.ts';
import { loadRules } from '../src/reconcile/rules-loader.ts';

const rules = loadRules(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../rules'));
const rule = (id: string) => rules.filter((r) => r.id === id);

let seq = 0;
function f(docType: DocType, p: string, type: FieldType, raw: string, confidence = 0.99, verifications: SnapshotField['verifications'] = {}): SnapshotField {
  const parsed = normaliseValue(type, raw, { dateOrder: 'DMY' });
  if (!parsed.ok) throw new Error(parsed.error);
  return { id: `f${++seq}`, documentId: `doc-${docType}`, docType, path: p, raw, norm: parsed.value, confidence, page: 1, bbox: null, verifications, verificationDetail: {} };
}
function snap(fields: SnapshotField[], extra: Partial<Snapshot> = {}): Snapshot {
  const types = [...new Set(fields.map((x) => x.docType))];
  return {
    shipmentId: 's1', documents: types.map((t) => ({ id: `doc-${t}`, docType: t, versionId: `v-${t}` })),
    fields, deadlines: { si_cutoff: { dueAt: new Date('2026-01-15T03:00:00Z'), timezone: 'Asia/Seoul' } },
    requirements: [], disabledRules: new Set(), now: new Date('2026-01-10T00:00:00Z'), ...extra,
  };
}
const findings = (o: ReturnType<typeof evaluate>) => o.filter((x) => x.status === 'finding');

describe('rule files', () => {
  it('load and validate: R1–R10 plus P1', () => {
    expect(rules.map((r) => r.id)).toEqual([
      'P1.required_documents', 'R1.consignee_name', 'R10.seal_numbers', 'R2.package_count', 'R3.shipper_name', 'R4.hs_code',
      'R5.container_numbers', 'R6.gross_weight', 'R7.container_check_digit', 'R8.volume_cbm', 'R9.hs_code_format',
    ]);
  });
});

describe('R1 consignee — the Phase 1 trap', () => {
  it('W.L.L vs WLL on the certificate of origin is NOT a finding', () => {
    const o = evaluate(rule('R1.consignee_name'), snap([
      f('final_bill_of_lading', 'parties.consignee_name', 'party_name', 'ARGUS MIDDLE EAST W.L.L'),
      f('commercial_invoice', 'parties.consignee_name', 'party_name', 'ARGUS MIDDLE EAST W.L.L'),
      f('certificate_of_origin', 'parties.consignee_name', 'party_name', 'ARGUS MIDDLE EAST WLL'),
    ]));
    expect(findings(o)).toHaveLength(0);
    expect(o.filter((x) => x.status === 'satisfied')).toHaveLength(3);
  });
  it('a genuinely different consignee IS a finding, owned by the issuer of the odd document', () => {
    const o = evaluate(rule('R1.consignee_name'), snap([
      f('final_bill_of_lading', 'parties.consignee_name', 'party_name', 'ARGUS MIDDLE EAST W.L.L'),
      f('commercial_invoice', 'parties.consignee_name', 'party_name', 'ARGUS MIDDLE EAST W.L.L'),
      f('certificate_of_origin', 'parties.consignee_name', 'party_name', 'ARGUS TRADING WLL'),
    ]));
    const [x] = findings(o);
    expect(x?.status === 'finding' && x.candidate.subjectKey).toBe('certificate_of_origin');
    expect(x?.status === 'finding' && x.candidate.ownerPartyRole).toBe('shipper');
  });
});

describe('R6 gross weight — tolerance and confidence', () => {
  const base = () => [
    f('final_bill_of_lading', 'cargo.gross_weight_kg', 'weight_kg', '171.000 KGS'),
    f('cfs_cargo_receipt', 'cargo.gross_weight_kg', 'weight_kg', '171.000 KGS'),
    f('commercial_invoice', 'cargo.gross_weight_kg', 'weight_kg', '171.000 KGS'),
  ];
  it('flags the packing list at 3.2% outside 0.5%, deadline 6h before SI cut-off', () => {
    const o = evaluate(rule('R6.gross_weight'), snap([...base(), f('packing_list', 'cargo.gross_weight_kg', 'weight_kg', 'GROSS 176.500 KGS')]));
    const fs = findings(o);
    expect(fs).toHaveLength(1);
    const c = fs[0]!.status === 'finding' ? fs[0]!.candidate : null;
    expect(c?.subjectKey).toBe('packing_list');
    expect(c?.fieldPath).toBe('cargo.gross_weight_kg');
    expect(c?.detail).toMatch(/176\.500 KGS against 171\.000 KGS.*3\.2%/);
    expect(c?.deadlineAt?.toISOString()).toBe('2026-01-14T21:00:00.000Z');
  });
  it('within 0.5% is satisfied', () => {
    const o = evaluate(rule('R6.gross_weight'), snap([...base(), f('packing_list', 'cargo.gross_weight_kg', 'weight_kg', '171.800 KGS')]));
    expect(findings(o)).toHaveLength(0);
  });
  it('a low-confidence outlier is suppressed entirely, never hedged (C4)', () => {
    const o = evaluate(rule('R6.gross_weight'), snap([...base(), f('packing_list', 'cargo.gross_weight_kg', 'weight_kg', '176.500 KGS', 0.85)]));
    expect(findings(o)).toHaveLength(0);
    expect(o.find((x) => x.status === 'suppressed')).toMatchObject({ subjectKey: 'packing_list', reason: 'below confidence threshold' });
  });
  it('missing data is not a finding', () => {
    const o = evaluate(rule('R6.gross_weight'), snap([f('packing_list', 'cargo.gross_weight_kg', 'weight_kg', '176.500 KGS')]));
    expect(o.every((x) => x.status === 'skipped')).toBe(true);
  });
  it('the majority wins over a single wrong reference document', () => {
    const o = evaluate(rule('R6.gross_weight'), snap([
      f('final_bill_of_lading', 'cargo.gross_weight_kg', 'weight_kg', '117.000 KGS'),
      f('cfs_cargo_receipt', 'cargo.gross_weight_kg', 'weight_kg', '171.000 KGS'),
      f('commercial_invoice', 'cargo.gross_weight_kg', 'weight_kg', '171.000 KGS'),
      f('packing_list', 'cargo.gross_weight_kg', 'weight_kg', '171.000 KGS'),
    ]));
    const fs = findings(o);
    expect(fs).toHaveLength(1);
    expect(fs[0]!.subjectKey).toBe('final_bill_of_lading');
  });
});

describe('R4 HS codes — consistency only', () => {
  it('flags the invoice set {8708.29} against {8708.99}', () => {
    const o = evaluate(rule('R4.hs_code'), snap([
      f('customs_declaration', 'cargo.hs_codes[0]', 'hs_code', '8708.99'),
      f('final_bill_of_lading', 'cargo.hs_codes[0]', 'hs_code', '8708.99'),
      f('commercial_invoice', 'cargo.hs_codes[0]', 'hs_code', '8708.29'),
    ]));
    expect(findings(o).map((x) => x.subjectKey)).toEqual(['commercial_invoice']);
  });
  it('compares at 6 digits: a national 8-digit extension is not a mismatch', () => {
    const o = evaluate(rule('R4.hs_code'), snap([
      f('customs_declaration', 'cargo.hs_codes[0]', 'hs_code', '87089900'),
      f('final_bill_of_lading', 'cargo.hs_codes[0]', 'hs_code', '8708.99'),
    ]));
    expect(findings(o)).toHaveLength(0);
  });
});

describe('R5 + R7 — one root cause, one finding', () => {
  const docs = () => [
    f('final_bill_of_lading', 'cargo.containers[0].number', 'container_no', 'KOCU4905694', 0.99, { iso6346: 'verified' }),
    f('cfs_cargo_receipt', 'cargo.containers[0].number', 'container_no', 'KOCU4905694', 0.99, { iso6346: 'verified' }),
    f('arrival_notice', 'cargo.containers[0].number', 'container_no', 'KOCU4905697', 0.99, { iso6346: 'failed' }),
  ];
  it('R7 flags the invalid check digit; R5 leaves that value to R7', () => {
    const o = evaluate([...rule('R5.container_numbers'), ...rule('R7.container_check_digit')], snap(docs()));
    const fs = findings(o);
    expect(fs).toHaveLength(1);
    expect(fs[0]!.ruleId).toBe('R7.container_check_digit');
    expect(fs[0]!.subjectKey).toBe('slot:cargo.containers[0].number');
    expect(fs[0]!.status === 'finding' && fs[0]!.candidate.evidence.map((e) => e.docType)).toEqual(['arrival_notice']);
  });
  it('one bad number on several documents is one finding: on the first issuer, with every document as evidence', () => {
    const bad = (dt: DocType) => f(dt, 'cargo.containers[0].number', 'container_no', 'ONEU4459013', 0.99, { iso6346: 'failed' });
    const o = evaluate(rule('R7.container_check_digit'), snap([bad('draft_bill_of_lading'), bad('packing_list'), bad('arrival_notice')]));
    const fs = findings(o);
    expect(fs).toHaveLength(1);
    const c = fs[0]!.status === 'finding' ? fs[0]!.candidate : null;
    expect(c!.evidence.map((e) => e.docType)).toEqual(['packing_list', 'draft_bill_of_lading', 'arrival_notice']);
    expect(c!.ownerPartyRole).toBe('shipper'); // the packing list's issuer: the first document in issuing order
    expect(c!.title).toMatch(/ONEU4459013 is invalid on 3 documents/);
  });
  it('the slot is satisfied (and its finding resolves) once every document carries a valid number', () => {
    const good = (dt: DocType) => f(dt, 'cargo.containers[0].number', 'container_no', 'ONEU4459015', 0.99, { iso6346: 'verified' });
    const o = evaluate(rule('R7.container_check_digit'), snap([good('draft_bill_of_lading'), good('packing_list')]));
    expect(findings(o)).toHaveLength(0);
    expect(o.some((x) => x.status === 'satisfied' && x.subjectKey === 'slot:cargo.containers[0].number')).toBe(true);
  });
  it('R5 still catches a valid-but-different container', () => {
    const o = evaluate(rule('R5.container_numbers'), snap([
      ...docs().slice(0, 2),
      f('delivery_order', 'cargo.containers[0].number', 'container_no', 'CSQU3054383', 0.99, { iso6346: 'verified' }),
    ]));
    expect(findings(o).map((x) => x.subjectKey)).toEqual(['delivery_order']);
  });
});

describe('P1 presence', () => {
  const req: Requirement[] = [{ key: 'packing_list', label: 'Packing list', satisfiedBy: ['packing_list'], basis: 'test', source: 'module-requirements' }];
  const fields = [f('commercial_invoice', 'cargo.gross_weight_kg', 'weight_kg', '1 KGS')];
  it('not raised before it is due', () => {
    const o = evaluate(rule('P1.required_documents'), snap(fields, { requirements: req, now: new Date('2026-01-10T00:00:00Z') }));
    expect(o[0]).toMatchObject({ status: 'skipped', reason: 'not yet due' });
  });
  it('raised within 24h of the SI cut-off', () => {
    const o = evaluate(rule('P1.required_documents'), snap(fields, { requirements: req, now: new Date('2026-01-14T12:00:00Z') }));
    expect(o[0]!.status).toBe('finding');
  });
  it('satisfied once received', () => {
    const o = evaluate(rule('P1.required_documents'), snap([...fields, f('packing_list', 'cargo.gross_weight_kg', 'weight_kg', '1 KGS')], { requirements: req, now: new Date('2026-01-14T12:00:00Z') }));
    expect(o[0]!.status).toBe('satisfied');
  });
});

describe('disabled rules', () => {
  it('a rule auto-disabled for the tenant does not run', () => {
    const o = evaluate(rule('R6.gross_weight'), snap([
      f('final_bill_of_lading', 'cargo.gross_weight_kg', 'weight_kg', '171 KGS'),
      f('packing_list', 'cargo.gross_weight_kg', 'weight_kg', '200 KGS'),
    ], { disabledRules: new Set(['R6.gross_weight']) }));
    expect(o).toHaveLength(0);
  });
});
