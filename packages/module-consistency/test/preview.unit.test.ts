import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fieldTypeOf, normaliseValue, type DocType, type Rule } from '@marsa/kernel';
import { evaluate, type Snapshot, type SnapshotField } from '../src/reconcile/engine.ts';
import { loadRules } from '../src/reconcile/rules-loader.ts';
import {
  afterReplacement, agreementCount, diffVersions, dryRunReplacement, isSensitiveChange, isSensitivePath, resolvePartyName, stillLine, type OpenFinding, type VersionValue,
} from '../src/versions/preview.ts';

const rules = loadRules(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../rules'));

// ───────────────────────── synthetic MRS-4448 ─────────────────────────

let seq = 0;
const norm = (p: string, raw: string) => {
  const r = normaliseValue(fieldTypeOf(p) ?? 'text', raw, { dateOrder: 'DMY' });
  return r.ok ? r.value : null;
};
const v = (p: string, raw: string): VersionValue => ({ path: p, raw, norm: norm(p, raw) });
function field(docType: DocType, p: string, raw: string, documentId = `doc-${docType}`): SnapshotField {
  return { id: `f${++seq}`, documentId, docType, path: p, raw, norm: norm(p, raw), confidence: 0.99, page: 1, bbox: null, verifications: {}, verificationDetail: {} };
}

/** The packing list now in the slot: 27,240.00 kg against 27,800.00 kg everywhere else. */
const OLD_PL: Record<string, string> = {
  'refs.document_no': 'PL-4448',
  'parties.consignee_name': 'ARGUS MIDDLE EAST W.L.L',
  'routing.place_of_delivery': 'DOHA, QATAR',
  'cargo.package_count': '460 CARTONS',
  'cargo.package_type': 'CARTONS',
  'cargo.gross_weight_kg': '27,240.00 KGS',
  'cargo.net_weight_kg': '25,900.00 KGS',
  'cargo.volume_cbm': '58.200 CBM',
  'cargo.hs_codes[0]': '7318.15',
  'cargo.hs_codes[1]': '7318.16',
};
const OTHERS: DocType[] = ['booking_confirmation', 'commercial_invoice', 'shipping_instruction', 'cfs_cargo_receipt', 'final_bill_of_lading', 'certificate_of_origin'];
const values = (rec: Record<string, string>) => Object.entries(rec).map(([p, raw]) => v(p, raw));
const plFields = (rec: Record<string, string>, documentId: string) => Object.entries(rec).map(([p, raw]) => field('packing_list', p, raw, documentId));

function shipment(): Snapshot {
  const fields = [
    ...OTHERS.flatMap((t) => [
      field(t, 'cargo.gross_weight_kg', '27,800.00 KGS'),
      field(t, 'cargo.package_count', '460 CARTONS'),
      field(t, 'parties.consignee_name', 'ARGUS MIDDLE EAST W.L.L'),
    ]),
    ...plFields(OLD_PL, 'doc-pl-old'),
  ];
  return {
    shipmentId: 's-4448',
    documents: [...OTHERS.map((t) => ({ id: `doc-${t}`, docType: t, versionId: `v-${t}` })), { id: 'doc-pl-old', docType: 'packing_list', versionId: 'v-pl-old' }],
    fields, deadlines: {}, requirements: [], disabledRules: new Set(), now: new Date('2026-11-16T08:00:00Z'),
  };
}

/** The open problem reconcile stored for the old packing list. */
function openWeightFinding(): OpenFinding {
  const o = evaluate(rules, shipment()).find((x) => x.ruleId === 'R6.gross_weight' && x.subjectKey === 'packing_list');
  expect(o?.status).toBe('finding');
  return { id: 'fd-weight', ruleId: 'R6.gross_weight', subjectKey: 'packing_list', subjectDocumentId: 'doc-pl-old', fieldPath: 'cargo.gross_weight_kg', title: 'Gross weight on the Packing list does not match' };
}

function preview(corrected: Record<string, string>) {
  const changes = diffVersions(values(OLD_PL), values(corrected));
  const dry = dryRunReplacement({
    snapshot: shipment(), rules, docType: 'packing_list', targetDocumentId: 'doc-pl-old',
    newFields: plFields(corrected, 'doc-pl-new'), openFindings: [openWeightFinding()],
  });
  return { changes, sensitive: isSensitiveChange(changes), ...dry };
}

// ───────────────────────── the cases in CORR1 ─────────────────────────

describe('previewReplacement: changed values, sensitive flag and dry run', () => {
  it('1 change: the gross weight is fixed and the problem would close', () => {
    const p = preview({ ...OLD_PL, 'cargo.gross_weight_kg': '27,800.00 KGS' });
    expect(p.changes).toEqual([{ path: 'cargo.gross_weight_kg', label: 'Gross weight', before: '27,240.00', after: '27,800.00', unit: 'kg' }]);
    expect(p.sensitive).toBe(false);
    expect(p.resolves).toEqual(['fd-weight']);
    expect(p.stillOpen).toEqual([]);
  });

  it('2 changes: gross weight and package count, both named', () => {
    const p = preview({ ...OLD_PL, 'cargo.gross_weight_kg': '27,800.00 KGS', 'cargo.package_count': '462 CARTONS' });
    expect(p.changes.map((c) => [c.label, c.before, c.after])).toEqual([
      ['Packages', '460', '462'],
      ['Gross weight', '27,240.00', '27,800.00'],
    ]);
    expect(p.sensitive).toBe(false);
    expect(p.resolves).toEqual(['fd-weight']);
  });

  it('5 changes: counted one by one, a reordered list is not a change, a new list item is', () => {
    const p = preview({
      ...OLD_PL,
      'refs.document_no': 'PL-4448-R1',
      'cargo.gross_weight_kg': '27,800.00 KGS',
      'cargo.net_weight_kg': '26,100.00 KGS',
      'cargo.volume_cbm': '58.900 CBM',
      'cargo.hs_codes[0]': '7318.16', 'cargo.hs_codes[1]': '7318.15', 'cargo.hs_codes[2]': '7318.22',
    });
    expect(p.changes).toHaveLength(5);
    expect(p.changes.map((c) => c.path).sort()).toEqual(['cargo.gross_weight_kg', 'cargo.hs_codes', 'cargo.net_weight_kg', 'cargo.volume_cbm', 'refs.document_no']);
    expect(p.changes.find((c) => c.path === 'cargo.volume_cbm')).toMatchObject({ before: '58.200', after: '58.900', unit: 'cbm' });
    expect(p.sensitive).toBe(false);
    expect(p.resolves).toEqual(['fd-weight']);
  });

  it('a reprint with the same values printed differently has no changes', () => {
    const p = preview({ ...OLD_PL, 'cargo.gross_weight_kg': '27240 KG', 'parties.consignee_name': 'Argus Middle East WLL' });
    expect(p.changes).toEqual([]);
    expect(p.resolves).toEqual([]);
  });

  it('a consignee change is sensitive, even as the only change, and the dry run sees the new mismatch', () => {
    const p = preview({ ...OLD_PL, 'cargo.gross_weight_kg': '27,800.00 KGS', 'parties.consignee_name': 'GULF STAR TRADING LLC' });
    expect(p.changes.map((c) => c.path)).toEqual(['parties.consignee_name', 'cargo.gross_weight_kg']);
    expect(p.sensitive).toBe(true);
    const only = diffVersions(values(OLD_PL), values({ ...OLD_PL, 'parties.consignee_name': 'GULF STAR TRADING LLC' }));
    expect(only).toHaveLength(1);
    expect(isSensitiveChange(only)).toBe(true);
    const after = evaluate(rules, { ...shipment(), fields: [...shipment().fields.filter((f) => f.docType !== 'packing_list'), ...plFields({ ...OLD_PL, 'parties.consignee_name': 'GULF STAR TRADING LLC' }, 'doc-pl-old')] });
    expect(after.find((o) => o.ruleId === 'R1.consignee_name' && o.subjectKey === 'packing_list')?.status).toBe('finding');
  });

  it('a correction that is still wrong: nothing resolves, one line with the new and the agreed value', () => {
    const p = preview({ ...OLD_PL, 'cargo.gross_weight_kg': '27,340.00 KGS' });
    expect(p.changes).toHaveLength(1);
    expect(p.resolves).toEqual([]);
    expect(p.stillOpen).toEqual([{ findingId: 'fd-weight', line: 'still 27,340.00 kg against 27,800.00 kg', fieldPath: 'cargo.gross_weight_kg', value: '27,340.00 kg', agreed: '27,800.00 kg', others: 6 }]);
    expect(p.unchecked).toEqual([]);
  });

  it('a value appearing or disappearing counts as a change', () => {
    const { 'cargo.net_weight_kg': _, ...withoutNet } = OLD_PL;
    const gone = diffVersions(values(OLD_PL), values(withoutNet));
    expect(gone).toEqual([{ path: 'cargo.net_weight_kg', label: 'Net weight', before: '25,900.00', after: null, unit: 'kg' }]);
    const added = diffVersions(values(withoutNet), values(OLD_PL));
    expect(added).toEqual([{ path: 'cargo.net_weight_kg', label: 'Net weight', before: null, after: '25,900.00', unit: 'kg' }]);
  });

  it('a finding on another document is neither resolved nor listed as still open by this correction', () => {
    const other: OpenFinding = { id: 'fd-other', ruleId: 'R9.hs_code_format', subjectKey: 'commercial_invoice', subjectDocumentId: 'doc-commercial_invoice', fieldPath: 'cargo.hs_codes', title: 'HS code 7318 on Commercial invoice is not valid' };
    const dry = dryRunReplacement({
      snapshot: shipment(), rules, docType: 'packing_list', targetDocumentId: 'doc-pl-old',
      newFields: plFields({ ...OLD_PL, 'cargo.gross_weight_kg': '27,340.00 KGS' }, 'doc-pl-new'), openFindings: [other],
    });
    expect(dry).toEqual({ resolves: [], stillOpen: [], unchecked: [] });
  });
});

// ───────────────────────── lead's additions: addresses, bank, money ─────────────────────────

describe('sensitive: party names, addresses and bank details', () => {
  it('flags party names, party and delivery addresses, and bank paths', () => {
    for (const p of [
      'parties.shipper_name', 'parties.consignee_name', 'parties.notify_name', 'parties.consignee_cr_no',
      'parties.shipper_address', 'parties.consignee_address', 'parties.notify_address', 'routing.delivery_address', 'routing.place_of_delivery',
      'finance.iban', 'finance.swift', 'finance.bic', 'finance.account_no', 'finance.beneficiary_bank', 'finance.bank_name',
    ]) expect(isSensitivePath(p), p).toBe(true);
  });
  it('does not flag cargo, references or dates', () => {
    for (const p of ['cargo.gross_weight_kg', 'cargo.package_count', 'cargo.volume_cbm', 'cargo.hs_codes', 'refs.document_no', 'dates.issue_date', 'routing.pol', 'cargo.containers'])
      expect(isSensitivePath(p), p).toBe(false);
  });
  it('a redirected place of delivery is sensitive', () => {
    const c = diffVersions(values(OLD_PL), values({ ...OLD_PL, 'routing.place_of_delivery': 'JEBEL ALI, UAE' }));
    expect(c.map((x) => x.path)).toEqual(['routing.place_of_delivery']);
    expect(isSensitiveChange(c)).toBe(true);
  });
  it('a changed IBAN is sensitive', () => {
    const before = [v('finance.iban', 'QA58 DOHB 0000 1234 5678 90AB CDEF G'), v('refs.document_no', 'FI-77')];
    const after = [v('finance.iban', 'QA12 QNBA 0000 9999 8888 7777 6666 5'), v('refs.document_no', 'FI-77')];
    const c = diffVersions(before, after);
    expect(c.map((x) => x.path)).toEqual(['finance.iban']);
    expect(isSensitiveChange(c)).toBe(true);
  });
  it('a changed bank account or delivery address in the other details is a sensitive change; other details are not compared', () => {
    const c = diffVersions(values(OLD_PL), values(OLD_PL),
      [{ label: 'Beneficiary bank account', value: '0011 2233' }, { label: 'Delivery address', value: 'Street 12, Doha' }, { label: 'Marks', value: 'ARGUS' }],
      [{ label: 'Beneficiary Bank Account', value: '9988 7766' }, { label: 'Delivery address', value: 'Street 12, Doha' }, { label: 'Marks', value: 'ARGUS 1-460' }]);
    expect(c).toEqual([{ path: 'other_details.Beneficiary Bank Account', label: 'Beneficiary Bank Account', before: '0011 2233', after: '9988 7766', unit: null }]);
    expect(isSensitiveChange(c)).toBe(true);
  });
});

describe('still-open lines never show a money amount (rule 6)', () => {
  // No shipped rule compares money today; a test rule on the invoice total proves the line stays amount-free if one ever does.
  const r6 = rules.find((r) => r.id === 'R6.gross_weight')!;
  const totalRule = { ...r6, id: 'T.invoice_total', compare: { field: 'commercial.total_amount', documents: ['commercial_invoice', 'customs_declaration', 'quotation'], reference_priority: ['customs_declaration'] } } as unknown as Rule;

  it('names the field and the documents, never the amount', () => {
    const snap: Snapshot = {
      shipmentId: 's', fields: [
        field('commercial_invoice', 'commercial.total_amount', '48,250.00', 'doc-ci'),
        field('customs_declaration', 'commercial.total_amount', '45,100.00'),
        field('quotation', 'commercial.total_amount', '45,100.00'),
      ],
      documents: (['commercial_invoice', 'customs_declaration', 'quotation'] as DocType[]).map((t) => ({ id: t === 'commercial_invoice' ? 'doc-ci' : `doc-${t}`, docType: t, versionId: `v-${t}` })),
      deadlines: {}, requirements: [], disabledRules: new Set(), now: new Date('2026-11-16T08:00:00Z'),
    };
    const open: OpenFinding = { id: 'fd-total', ruleId: 'T.invoice_total', subjectKey: 'commercial_invoice', subjectDocumentId: 'doc-ci', fieldPath: 'commercial.total_amount', title: 'Invoice total on the Commercial invoice does not match' };
    const dry = dryRunReplacement({
      snapshot: snap, rules: [totalRule], docType: 'commercial_invoice', targetDocumentId: 'doc-ci',
      newFields: [field('commercial_invoice', 'commercial.total_amount', '47,900.00', 'doc-ci-new')], openFindings: [open],
    });
    expect(dry.resolves).toEqual([]);
    expect(dry.stillOpen).toEqual([{ findingId: 'fd-total', line: 'invoice total still differs from the other 2 documents', fieldPath: 'commercial.total_amount', value: null, agreed: null, others: 2 }]);
    expect(dry.stillOpen[0]!.line).not.toMatch(/\d[\d,.]{2,}/);
  });

  it('weights still show their values', () => {
    const line = stillLine({
      fieldPath: 'cargo.gross_weight_kg', title: 't',
      evidence: [
        { role: 'subject', fieldId: 'a', documentId: 'd1', docType: 'packing_list', path: 'cargo.gross_weight_kg', raw: '27,240.00 KGS', confidence: 1, page: 1, bbox: null },
        { role: 'reference', fieldId: 'b', documentId: 'd2', docType: 'final_bill_of_lading', path: 'cargo.gross_weight_kg', raw: '27,800.00 KGS', confidence: 1, page: 1, bbox: null },
      ],
    }, new Map());
    expect(line).toBe('still 27,240.00 kg against 27,800.00 kg');
  });
});

// ───────────────────────── what the dry run can and cannot judge ─────────────────────────

describe('unchecked: open problems the dry run does not judge', () => {
  const corrected = { ...OLD_PL, 'cargo.gross_weight_kg': '27,800.00 KGS' };
  const manual: OpenFinding = { id: 'fd-manual', ruleId: 'MANUAL.wrong_on_document', subjectKey: 'packing_list', subjectDocumentId: 'doc-pl-old', fieldPath: 'cargo.net_weight_kg', title: 'Net weight on the Packing list is wrong' };

  it('a person\'s "wrong value" mark on the document is unchecked, not resolved and not still open', () => {
    const dry = dryRunReplacement({
      snapshot: shipment(), rules, docType: 'packing_list', targetDocumentId: 'doc-pl-old',
      newFields: plFields(corrected, 'doc-pl-new'), openFindings: [openWeightFinding(), manual],
    });
    expect(dry).toEqual({ resolves: ['fd-weight'], stillOpen: [], unchecked: ['fd-manual'] });
  });

  // Packing list lines that add up to 27,800 kg against a printed total of 27,240 kg: the v2 "lines add up" check.
  const num = (docType: DocType, p: string, n: number, documentId: string): SnapshotField =>
    ({ ...field(docType, p, String(n), documentId), norm: { t: 'number', v: n } });
  const lines = (documentId: string) => [
    num('packing_list', 'packing.lines[0].gross_weight_kg', 13_900, documentId),
    num('packing_list', 'packing.lines[1].gross_weight_kg', 13_900, documentId),
  ];
  const v2Finding: OpenFinding = { id: 'fd-v2', ruleId: 'V2.totals.weight', subjectKey: 'packing_list:lines_gross_weight', subjectDocumentId: 'doc-pl-old', fieldPath: 'cargo.gross_weight_kg', title: 'Line weights do not add up to the total on the packing list' };
  const withLines = (): Snapshot => {
    const s = shipment();
    return { ...s, fields: [...s.fields, ...lines('doc-pl-old')] };
  };

  it('a v2 finding is judged when the company runs the v2 checks: the corrected total closes it', () => {
    const dry = dryRunReplacement({
      snapshot: withLines(), rules, docType: 'packing_list', targetDocumentId: 'doc-pl-old',
      newFields: [...plFields(corrected, 'doc-pl-new'), ...lines('doc-pl-new')], openFindings: [openWeightFinding(), v2Finding],
      v2: { decisions: {} },
    });
    expect(dry).toEqual({ resolves: ['fd-weight', 'fd-v2'], stillOpen: [], unchecked: [] });
  });

  it('a v2 finding still failing is still open, with its line', () => {
    const dry = dryRunReplacement({
      snapshot: withLines(), rules, docType: 'packing_list', targetDocumentId: 'doc-pl-old',
      newFields: [...plFields({ ...OLD_PL, 'cargo.package_count': '462 CARTONS' }, 'doc-pl-new'), ...lines('doc-pl-new')], openFindings: [v2Finding],
      v2: { decisions: {} },
    });
    expect(dry.resolves).toEqual([]);
    expect(dry.stillOpen.map((x) => x.findingId)).toEqual(['fd-v2']);
  });

  it('without the v2 checks the same finding is unchecked, never counted as closed', () => {
    const dry = dryRunReplacement({
      snapshot: withLines(), rules, docType: 'packing_list', targetDocumentId: 'doc-pl-old',
      newFields: [...plFields(corrected, 'doc-pl-new'), ...lines('doc-pl-new')], openFindings: [openWeightFinding(), v2Finding],
    });
    expect(dry).toEqual({ resolves: ['fd-weight'], stillOpen: [], unchecked: ['fd-v2'] });
  });
});

// ───────────────────────── FIX-CORR2: the sender's company, never a contact ─────────────────────────

describe('resolvePartyName: the company the other documents print', () => {
  const name = (docType: DocType, raw: string, confidence = 0.99, documentId = `doc-${docType}`) =>
    ({ ...field(docType, 'parties.shipper_name', raw, documentId), confidence });
  const docs = [
    name('booking_confirmation', 'NINGBO HARDWARE CO., LTD'),
    name('final_bill_of_lading', 'Ningbo Hardware Co Ltd'),
    name('commercial_invoice', 'NINGBO HARDWARE CO. LTD.'),
  ];

  it('the name most documents agree on, spelled as the B/L prints it', () => {
    expect(resolvePartyName(docs, 'shipper', [])).toBe('Ningbo Hardware Co Ltd');
  });
  it('a confirmed alias gives the canonical company name', () => {
    expect(resolvePartyName(docs, 'shipper', [], (p) => (p === 'Ningbo Hardware Co Ltd' ? 'Ningbo Hardware' : null))).toBe('Ningbo Hardware');
  });
  it('the majority wins over one odd document, even a B/L', () => {
    const odd = [name('booking_confirmation', 'NINGBO HARDWARE'), name('commercial_invoice', 'Ningbo Hardware'), name('final_bill_of_lading', 'GULF STAR TRADING LLC')];
    expect(resolvePartyName(odd, 'shipper', [])).toBe('NINGBO HARDWARE');
  });
  it('the incoming correction never names its own sender', () => {
    const fields = [name('packing_list', 'GULF STAR TRADING LLC', 0.99, 'doc-incoming'), name('packing_list', 'GULF STAR TRADING LLC', 0.99, 'doc-incoming')];
    expect(resolvePartyName(fields, 'shipper', ['doc-incoming'])).toBeNull();
    expect(resolvePartyName([...docs, ...fields], 'shipper', ['doc-incoming'])).toBe('Ningbo Hardware Co Ltd');
  });
  it('low-confidence readings do not vote', () => {
    expect(resolvePartyName([name('booking_confirmation', 'NINGBO HARDWARE', 0.6)], 'shipper', [])).toBeNull();
  });
  it('no document prints the name, or the role has no printed name: no name at all', () => {
    expect(resolvePartyName(shipment().fields, 'shipper', [])).toBeNull();
    expect(resolvePartyName(docs, 'cfs_operator', [])).toBeNull();
    expect(resolvePartyName(docs, 'carrier', [])).toBeNull();
  });
});

// ───────────────────────── FIX-CORR7: how many other documents the new value matches ─────────────────────────

describe('agreementCount: judged by the field\'s own rule, one document at a time', () => {
  const after = (corrected: Record<string, string>) => afterReplacement(shipment(), 'packing_list', 'doc-pl-old', plFields(corrected, 'doc-pl-new'));
  // the fixture's real count: the other documents that carry a gross weight
  const carryingWeight = new Set(shipment().fields.filter((f) => f.path === 'cargo.gross_weight_kg' && f.docType !== 'packing_list').map((f) => f.documentId)).size;

  it('the corrected weight matches every other document that carries it', () => {
    expect(agreementCount(after({ ...OLD_PL, 'cargo.gross_weight_kg': '27,800.00 KGS' }), rules, 'packing_list', 'doc-pl-old', 'cargo.gross_weight_kg'))
      .toEqual({ agreeing: carryingWeight, carrying: carryingWeight });
  });
  it('within the rule\'s tolerance counts as agreeing, as reconcile would', () => {
    expect(agreementCount(after({ ...OLD_PL, 'cargo.gross_weight_kg': '27,850.00 KGS' }), rules, 'packing_list', 'doc-pl-old', 'cargo.gross_weight_kg')!.agreeing).toBe(carryingWeight);
  });
  it('a correction that is still wrong matches none', () => {
    expect(agreementCount(after({ ...OLD_PL, 'cargo.gross_weight_kg': '27,340.00 KGS' }), rules, 'packing_list', 'doc-pl-old', 'cargo.gross_weight_kg'))
      .toEqual({ agreeing: 0, carrying: carryingWeight });
  });
  it('a field no compare rule covers has no count', () => {
    expect(agreementCount(after({ ...OLD_PL, 'refs.document_no': 'PL-4448-R1' }), rules, 'packing_list', 'doc-pl-old', 'refs.document_no')).toBeNull();
  });
});
