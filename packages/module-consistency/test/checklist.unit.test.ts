import { describe, expect, it } from 'vitest';
import { buildChecklist, documentState, type ChecklistDoc } from '../src/checklist.ts';

const doc = (o: Partial<ChecklistDoc> & { doc_type: string }): ChecklistDoc => ({ id: o.doc_type, status: 'applied', version_no: 1, source: 'manual_upload', open_tasks: 0, open_problems: 0, created_at: '2026-10-01T00:00:00Z', ...o });
const req = (...keys: string[]) => keys.map((k) => ({ key: k, label: k, satisfiedBy: [k], basis: null }));

describe('document states', () => {
  it('Complete · To review · Problem · Received, in that order of importance', () => {
    expect(documentState(doc({ doc_type: 'x' }))).toBe('complete');
    expect(documentState(doc({ doc_type: 'x', status: 'review' }))).toBe('to_review');
    expect(documentState(doc({ doc_type: 'x', open_tasks: 1 }))).toBe('to_review');
    expect(documentState(doc({ doc_type: 'x', status: 'extracting' }))).toBe('received');
    expect(documentState(doc({ doc_type: 'x', status: 'received' }))).toBe('received');
    expect(documentState(doc({ doc_type: 'x', open_problems: 2, status: 'review' }))).toBe('problem');
    expect(documentState(doc({ doc_type: 'x', status: 'failed' }))).toBe('to_review');
  });
});

describe('the checklist', () => {
  it('counts what is received of what the rules require, with each row\'s state, version and source', () => {
    const c = buildChecklist(req('a', 'b', 'c'), [], [doc({ doc_type: 'a' }), doc({ doc_type: 'b', status: 'review', version_no: 2, source: 'email' })]);
    expect(c).toMatchObject({ required_known: true, received: 2, total: 3 });
    expect(c.rows.map((r) => [r.key, r.state, r.version, r.source])).toEqual([['a', 'complete', 1, 'upload'], ['b', 'to_review', 2, 'email'], ['c', 'missing', null, null]]);
  });
  it('the newest document of a type decides; a rejected one does not count', () => {
    const c = buildChecklist(req('a'), [], [doc({ id: 'old', doc_type: 'a', status: 'review', created_at: '2026-10-01T00:00:00Z' }), doc({ id: 'new', doc_type: 'a', created_at: '2026-10-02T00:00:00Z' }), doc({ id: 'rej', doc_type: 'a', status: 'rejected', created_at: '2026-10-03T00:00:00Z' })]);
    expect(c.rows[0]).toMatchObject({ state: 'complete', document_id: 'new' });
  });
  it('a requirement can be satisfied by several document types', () => {
    const c = buildChecklist([{ key: 'bl', label: 'Bill of lading', satisfiedBy: ['final_bill_of_lading'], basis: 'b' }], [], [doc({ doc_type: 'final_bill_of_lading' })]);
    expect(c.rows[0]).toMatchObject({ state: 'complete', basis: 'b' });
  });
  it('with no requirement rules (for example an export) nothing is called missing: the received documents are listed', () => {
    const c = buildChecklist([], [], [doc({ doc_type: 'commercial_invoice' }), doc({ doc_type: 'packing_list', status: 'review' })]);
    expect(c.required_known).toBe(false);
    expect(c.rows.map((r) => [r.key, r.state])).toEqual([['received:commercial_invoice', 'complete'], ['received:packing_list', 'to_review']]);
    expect(c.rows.some((r) => r.state === 'missing')).toBe(false);
  });
  it('a document added by hand is expected and shows missing until it arrives; it does not make requirements appear', () => {
    const none = buildChecklist([], ['certificate_of_origin'], []);
    expect(none.required_known).toBe(false);
    expect(none.rows).toMatchObject([{ key: 'manual:certificate_of_origin', state: 'missing', manual: true }]);
    const got = buildChecklist([], ['certificate_of_origin'], [doc({ doc_type: 'certificate_of_origin' })]);
    expect(got.rows[0]).toMatchObject({ state: 'complete', manual: true });
  });
  it('a manual entry already required by the rules is not listed twice', () => {
    const c = buildChecklist(req('commercial_invoice'), ['commercial_invoice'], []);
    expect(c.rows).toHaveLength(1);
  });
  it('an empty shipment with rules: everything is missing, 0 of N', () => {
    expect(buildChecklist(req('a', 'b'), [], [])).toMatchObject({ received: 0, total: 2 });
  });
});
