import { describe, expect, it } from 'vitest';
import { DOC_FIELDS, DOC_TYPES, OTHER_DETAILS_KEY, type LayoutBlock, type LayoutDoc, type LlmStructuredOutput } from '@marsa/kernel';
import { OTHER_DETAILS_GUIDE, extractionJsonSchema, extractionValidator, fieldGuide } from '@marsa/platform';
import { MAX_OTHER_DETAILS, otherDetails, postprocess } from '../src/extract/postprocess.ts';
import { RULES_DIR } from '../src/factory.ts';
import { loadRules } from '../src/reconcile/rules-loader.ts';

/** A Logwin-style air quotation: cover letter on page 1, the quote on page 2. Every value is made up. */
const B = (id: string, page: number, line: number, text: string, conf?: number): LayoutBlock =>
  ({ id, page, line, text, dir: 'ltr', bbox: { x0: 0.1, y0: line / 50, x1: 0.4, y1: line / 50 + 0.01 }, ...(conf === undefined ? {} : { conf }) });
const layout: LayoutDoc = {
  source: 'text_layer', provider: 'test', pageCount: 2, needsOcr: false,
  pages: [
    { page: 1, width: 595, height: 842, blocks: [B('b1', 1, 0, 'QUOTE NO. QVSYN0001/A'), B('b2', 1, 1, 'DATE 30-Oct-26'), B('b3', 1, 2, 'Operations Rep. Jane Example')] },
    { page: 2, width: 595, height: 842, blocks: [
      B('b4', 2, 0, 'Chargeable'), B('b5', 2, 1, '128 KG'), B('b6', 2, 2, 'Rates Valid To'), B('b7', 2, 3, '31-Oct-26'),
      B('b8', 2, 4, 'Weight'), B('b9', 2, 5, '101.000 KG'), B('b10', 2, 6, 'Transit Time'), B('b11', 2, 7, '6 Days'),
      B('b12', 2, 8, 'QUOTE NO. QVSYN0001/A'),
    ] },
  ],
};
const field = (value: string, ids: string[]) => ({ value, block_ids: ids, confidence: 'certain' as const });

describe('every extraction also returns everything else printed on the document', () => {
  it('the v1 schema, validator and guide of every document type carry other_details', () => {
    for (const t of DOC_TYPES) {
      const schema = extractionJsonSchema(t) as { properties: Record<string, unknown>; required: string[] };
      expect(schema.properties[OTHER_DETAILS_KEY], t).toBeDefined();
      expect(schema.required).toContain(OTHER_DETAILS_KEY); // strict structured output: every property is required
      expect(fieldGuide(t)).toContain(OTHER_DETAILS_GUIDE);
    }
  });
  it('a response with or without the list validates; a detail with extra keys does not', () => {
    const v = extractionValidator('proof_of_delivery');
    const base = Object.fromEntries(DOC_FIELDS.proof_of_delivery.map((p) => [p, { value: null, block_ids: [], confidence: 'certain' }]));
    expect(v.safeParse(base).success).toBe(true);
    expect(v.safeParse({ ...base, [OTHER_DETAILS_KEY]: [{ label: 'Signed by', value: 'J. Example', block_ids: ['b1'] }] }).success).toBe(true);
    expect(v.safeParse({ ...base, [OTHER_DETAILS_KEY]: [{ label: 'x', value: 'y', block_ids: [], confidence: 'certain' }] }).success).toBe(false);
  });
});

describe('other details are grounded like fields', () => {
  const output: LlmStructuredOutput = {
    'refs.document_no': field('QVSYN0001/A', ['b1']),
    'cargo.gross_weight_kg': field('101.000 KG', ['b9']),
    [OTHER_DETAILS_KEY]: [
      { label: 'Chargeable', value: '128 KG', block_ids: ['b5'] },
      { label: 'Rates Valid To:', value: '31-Oct-26', block_ids: ['b7'] },
      { label: 'Transit Time', value: '6 Days', block_ids: ['b11'] },
      { label: 'Operations Rep.', value: 'Jane Example', block_ids: ['b3'] },
      { label: 'Incoterm', value: 'EXW', block_ids: ['b7'] }, // not in the cited text: invented
      { label: 'Carrier', value: 'Example Air', block_ids: ['b99'] }, // no such block
      { label: 'Insurance', value: '0.00', block_ids: [] }, // cites nothing
      { label: 'Weight', value: '101.000 KG', block_ids: ['b9'] }, // already the gross weight field
      { label: 'Transit time', value: '6  days', block_ids: ['b11'] }, // the same fact again
      { label: 'Quote no.', value: 'QVSYN0001/A', block_ids: ['b12'] }, // header repeated on page 2, different block, kept once
      { label: 'Client Ref. Number', value: '', block_ids: [] }, // label with no value: not a detail
    ],
  };
  const fields = postprocess('quotation', layout, output);
  const r = otherDetails(layout, output, fields);

  it('keeps grounded values, with label, page and box, in document order', () => {
    expect(r.details.map((d) => [d.label, d.value, d.page])).toEqual([
      ['Chargeable', '128 KG', 2], ['Rates Valid To', '31-Oct-26', 2], ['Transit Time', '6 Days', 2],
      ['Operations Rep.', 'Jane Example', 1], ['Quote no.', 'QVSYN0001/A', 2],
    ]);
    expect(r.details[0]!.bbox).toEqual(layout.pages[1]!.blocks[1]!.bbox);
  });
  it('drops what is not on the page, repeats a field, or repeats itself, and counts why', () => {
    expect(r.dropped).toEqual({ ungrounded: 3, duplicate: 2, over_cap: 0 });
  });
  it('flags low OCR confidence on the source text', () => {
    const scan: LayoutDoc = { ...layout, source: 'ocr', pages: [{ page: 1, width: 1, height: 1, blocks: [B('b1', 1, 0, 'Transit Time 6 Days', 0.6)] }] };
    const d = otherDetails(scan, { [OTHER_DETAILS_KEY]: [{ label: 'Transit Time', value: '6 Days', block_ids: ['b1'] }] }, []);
    expect(d.details[0]!.low_ocr).toBe(true);
  });
  it('stops at the cap', () => {
    const many: LayoutDoc = { ...layout, pages: [{ page: 1, width: 1, height: 1, blocks: Array.from({ length: MAX_OTHER_DETAILS + 5 }, (_, i) => B(`b${i}`, 1, i, `V${i}`)) }] };
    const out = { [OTHER_DETAILS_KEY]: many.pages[0]!.blocks.map((b) => ({ label: `L${b.id}`, value: b.text, block_ids: [b.id] })) };
    const d = otherDetails(many, out, []);
    expect(d.details).toHaveLength(MAX_OTHER_DETAILS);
    expect(d.dropped.over_cap).toBe(5);
  });
  it('an output without the list (older schema) has no other details', () => {
    expect(otherDetails(layout, { 'refs.document_no': field('QVSYN0001/A', ['b1']) }, fields)).toEqual({ details: [], dropped: { ungrounded: 0, duplicate: 0, over_cap: 0 } });
  });
});

describe('quotation', () => {
  it('reads routing, cargo and charges, not only its number and date', () => {
    for (const p of ['routing.place_of_receipt', 'routing.place_of_delivery', 'commercial.incoterm', 'cargo.gross_weight_kg', 'cargo.volume_cbm', 'charges.total_amount', 'charges.lines']) {
      expect(DOC_FIELDS.quotation).toContain(p);
    }
  });
  it('is never compared with other documents: its cargo figures are estimates', () => {
    for (const rule of loadRules(RULES_DIR)) {
      if (!('compare' in rule)) continue;
      const docs = 'documents' in rule.compare ? rule.compare.documents : [rule.compare.left.document, rule.compare.right.document];
      expect(docs, rule.id).not.toContain('quotation');
    }
  });
});
