import { describe, expect, it } from 'vitest';
import type { CardImage } from '@marsa/channels';
import type { HeldTriage } from '@marsa/module-consistency';
import { docCarriesMoney, pictureAllowed, pictureKey, readingCards } from '../src/build.ts';
import { validateCard } from '../src/cards.ts';

const now = new Date('2026-11-16T08:00:00Z');
type Held = HeldTriage['check'][number];
const held = (docType: string, path: string, raw: string, over: Partial<Held> = {}): Held => ({
  documentId: `doc-${docType}`, docType, taskId: `task-${path}`, path, fieldId: `fld-${path}`, raw,
  reasons: ['second read disagrees: 27,840.00 KGS'], why: 'disagrees', ruleId: 'R6.gross_weight', detail: { agreed: '27,800.00 KGS' }, ...over,
});
const img = (k: string): CardImage => ({ objectKey: `tenants/t/card-images/${k}.png`, mimeType: 'image/png' });

/** eval's reading-check case: a weight with a bbox (picture), a volume with none, an invoice total and an IBAN (rule 6). */
const CASE = [
  held('packing_list', 'cargo.gross_weight_kg', '27,240.00 KGS'),
  held('packing_list', 'cargo.volume_cbm', '54.200 CBM', { reasons: ['model: likely'], why: 'only_document', detail: null }),
  held('commercial_invoice', 'commercial.total_amount', '48,600.00', { reasons: ['model: likely'], why: 'only_document', detail: null }),
  held('commercial_invoice', 'finance.iban', 'QA00 SAMP 0000 0000 0000 0000 0000 0', { reasons: ['model: likely'], why: 'only_document', detail: null }),
];

describe('reading cards carry a picture only where rule 6 allows', () => {
  // The crop port is asked only for allowed values with a bbox; a map with an entry for every card proves the builder still refuses.
  const pictures = new Map(CASE.map((h) => [pictureKey(h.documentId, h.path), img(h.path)]));
  pictures.delete(pictureKey('doc-packing_list', 'cargo.volume_cbm')); // no bbox: the port returned nothing

  const cards = readingCards({ reference: 'MRS-4448', check: CASE, now, pictures });
  const bySubject = new Map(cards.map((c) => [c.subjectKey, c]));

  it('the gross weight on the packing list has its picture', () => {
    expect(bySubject.get('read:doc-packing_list:cargo.gross_weight_kg')!.evidence.image).toEqual(img('cargo.gross_weight_kg'));
  });
  it('a field with no bbox has none', () => {
    expect(bySubject.get('read:doc-packing_list:cargo.volume_cbm')!.evidence.image).toBeUndefined();
  });
  it('a money field has none, even when a crop exists', () => {
    expect(bySubject.get('read:doc-commercial_invoice:commercial.total_amount')!.evidence.image).toBeUndefined();
  });
  it('a bank field has none, even when a crop exists', () => {
    expect(bySubject.get('read:doc-commercial_invoice:finance.iban')!.evidence.image).toBeUndefined();
  });
  it('every card still passes validateCard, and carries its document type', () => {
    for (const c of cards) {
      expect(validateCard(c), c.subjectKey).toEqual([]);
      expect(c.evidence.doc_type).toBeTruthy();
    }
  });
  it('without the port the cards are as before, with no picture', () => {
    for (const c of readingCards({ reference: 'MRS-4448', check: CASE, now })) expect(c.evidence.image).toBeUndefined();
  });
});

describe('pictureAllowed: an allowlist, failing closed', () => {
  it('weights, volumes, counts, dates, references, places, containers and descriptions on a document without money', () => {
    for (const p of ['cargo.gross_weight_kg', 'cargo.volume_cbm', 'cargo.package_count', 'dates.issue_date', 'refs.bl_no', 'routing.pol', 'routing.place_of_delivery',
      'cargo.containers[0].number', 'cargo.containers[0].seal', 'cargo.goods_description', 'cargo.hs_codes[1]', 'routing.etd']) {
      expect(pictureAllowed('final_bill_of_lading', p), p).toBe(true);
    }
  });
  it('names, amounts, currencies, bank details and unknown paths get none', () => {
    for (const p of ['parties.consignee_name', 'parties.shipper_name', 'commercial.total_amount', 'commercial.currency', 'finance.iban', 'finance.swift',
      'charges.lines[0].amount', 'freight.amount', 'thc', 'packing.lines[0].gross_weight_kg']) {
      expect(pictureAllowed('final_bill_of_lading', p), p).toBe(false);
    }
  });
  it('no picture at all from a document that carries money: even its weight', () => {
    for (const t of ['commercial_invoice', 'forwarder_invoice', 'quotation', 'arrival_notice', 'customs_declaration']) {
      expect(docCarriesMoney(t), t).toBe(true);
      expect(pictureAllowed(t, 'cargo.gross_weight_kg'), t).toBe(false);
    }
    expect(pictureAllowed(null, 'cargo.gross_weight_kg')).toBe(false);
    expect(pictureAllowed('something_new', 'cargo.gross_weight_kg')).toBe(false);
  });
  it('documents without money keep their pictures', () => {
    for (const t of ['packing_list', 'final_bill_of_lading', 'draft_bill_of_lading', 'booking_confirmation', 'certificate_of_origin', 'cfs_cargo_receipt', 'vgm_declaration', 'delivery_order', 'proof_of_delivery']) {
      expect(docCarriesMoney(t), t).toBe(false);
    }
  });
});

describe('FIX-CORR7 (rule 6): a reading-check card never carries a value the picture may not show', () => {
  const moneyPaths = ['commercial.total_amount', 'charges.total_amount', 'commercial.lines[0].unit_price', 'commercial.lines[0].amount', 'charges.lines[0].amount', 'commercial.currency', 'charges.currency', 'finance.iban'];
  const values: Record<string, string> = {
    'commercial.total_amount': '48,600.00', 'charges.total_amount': '3,250.00', 'commercial.lines[0].unit_price': '12.75', 'commercial.lines[0].amount': '15,300.00',
    'charges.lines[0].amount': '1,100.00', 'commercial.currency': 'USD', 'charges.currency': 'QAR', 'finance.iban': 'QA00 SAMP 0000 0000 0000 0000 0000 0',
  };
  const docs = ['commercial_invoice', 'forwarder_invoice', 'quotation', 'arrival_notice', 'customs_declaration', 'packing_list', 'final_bill_of_lading'];

  it('every money, currency and bank path, on every document type: no value, no confirm, sent to the web', () => {
    for (const docType of docs) {
      for (const path of moneyPaths) {
        const [c] = readingCards({ reference: 'MRS-4453', now, check: [held(docType, path, values[path]!, { detail: { agreed: values[path] } })] });
        expect(c!.question, `${docType} ${path}`).not.toContain(values[path]!);
        expect(c!.question.replace('MRS-4453', '')).not.toMatch(/\d/);
        expect(c!.question).not.toMatch(/QA\d\d|USD|QAR/);
        expect(c!.question).toMatch(/^MRS-4453 · The .+ needs a check on the web\.$/);
        expect(c!.options.some((o) => o.kind === 'confirm')).toBe(false);
        expect(c!.options.map((o) => o.label)).toEqual(['Open document', 'Not now']);
        expect(c!.evidence.image).toBeUndefined();
        expect(validateCard(c!)).toEqual([]);
      }
    }
  });

  it('even a weight on a document that carries money: no value (the same allowlist as the picture)', () => {
    const [c] = readingCards({ reference: 'MRS-4453', now, check: [held('commercial_invoice', 'cargo.gross_weight_kg', '27,240.00 KGS')] });
    expect(c!.question).toBe('MRS-4453 · The gross weight on the commercial invoice needs a check on the web.');
  });

  it('the spec\'s example field, the invoice total', () => {
    const [c] = readingCards({ reference: 'MRS-4453', now, check: [held('commercial_invoice', 'commercial.total_amount', '48,600.00')] });
    expect(c!.question).toBe('MRS-4453 · The invoice total on the commercial invoice needs a check on the web.');
  });

  it('an allowed field keeps its value and its buttons', () => {
    const [c] = readingCards({ reference: 'MRS-4448', now, check: [held('packing_list', 'cargo.gross_weight_kg', '27,240.00 KGS')] });
    expect(c!.question).toContain('“27,240.00 KGS”');
    expect(c!.options.map((o) => o.label)).toEqual(['Reading is right', 'Not on document', 'Open document']);
  });
});
