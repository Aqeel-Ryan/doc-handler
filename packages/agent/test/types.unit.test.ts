import { describe, expect, it } from 'vitest';
import { untypedDocuments, type UntypedRow } from '../src/cockpit.ts';
import { validateCard, type NewCard } from '../src/cards.ts';

const now = new Date('2026-11-16T08:00:00Z');

/** A type question in the shape chat's typeCards builds (agreed through the lead). */
const typeCard = (over: Partial<NewCard> = {}): NewCard => ({
  subjectKey: 'type:doc-1',
  question: 'MRS-4448 · What kind of document is “scan_0042.pdf”?\nIt reads most like a packing list or a commercial invoice.',
  options: [
    { id: 't_packing_list', label: 'Packing list', kind: 'set_type', doc_type: 'packing_list' },
    { id: 't_commercial_invoice', label: 'Commercial invoice', kind: 'set_type', doc_type: 'commercial_invoice' },
    { id: 'other', label: 'Other', kind: 'open', href: '/review/doc-1' },
  ],
  recommended: 't_packing_list', evidence: { document_ids: ['doc-1'] }, contentHash: null, expiresAt: now,
  ...over,
});

describe('validateCard: set_type options', () => {
  it('a type question with two valid types and Other passes', () => {
    expect(validateCard(typeCard())).toEqual([]);
  });
  it('a set_type option with no document type is refused', () => {
    const c = typeCard({ options: [{ id: 't_x', label: 'Packing list', kind: 'set_type' }, { id: 'other', label: 'Other', kind: 'open', href: '/review/doc-1' }], recommended: 't_x' });
    expect(validateCard(c)).toContain('option t_x sets no valid document type');
  });
  it('a type outside DOC_TYPES is refused', () => {
    const c = typeCard({ options: [{ id: 't_x', label: 'Pro forma', kind: 'set_type', doc_type: 'proforma_invoice' }, { id: 'other', label: 'Other', kind: 'open', href: '/review/doc-1' }], recommended: 't_x' });
    expect(validateCard(c)).toContain('option t_x sets no valid document type');
  });
  it('two options setting the same type are refused', () => {
    const c = typeCard({ options: [
      { id: 't_a', label: 'Packing list', kind: 'set_type', doc_type: 'packing_list' },
      { id: 't_b', label: 'Packing list (2)', kind: 'set_type', doc_type: 'packing_list' },
    ], recommended: 't_a' });
    expect(validateCard(c)).toContain('two options set packing_list');
  });
});

const row = (over: Partial<UntypedRow> = {}): UntypedRow => ({
  document_id: 'doc-1', filename: 'scan_0042.pdf', reason: { reason: 'low_classification_confidence', candidate: 'packing_list' },
  forwarder: 'u-forwarder', forwarder_scope: 'all', forwarder_status: 'active', forwarder_participant: false, ...over,
});

describe('untypedDocuments: one per untyped document, asked of the forwarder only if they can see the shipment', () => {
  it('maps each row to typeCards\' input, the reason passed as stored', () => {
    expect(untypedDocuments([row(), row({ document_id: 'doc-2', filename: 'b.jpg', forwarder: null, forwarder_scope: null, forwarder_status: null, forwarder_participant: null })])).toEqual([
      { documentId: 'doc-1', filename: 'scan_0042.pdf', reason: { reason: 'low_classification_confidence', candidate: 'packing_list' }, forwarderUserId: 'u-forwarder' },
      { documentId: 'doc-2', filename: 'b.jpg', reason: { reason: 'low_classification_confidence', candidate: 'packing_list' }, forwarderUserId: null },
    ]);
  });
  it('no rows (every document typed): no input, so no type cards', () => {
    expect(untypedDocuments([])).toEqual([]);
  });
  it('a forwarder who sees all shipments is asked', () => {
    expect(untypedDocuments([row()])[0]!.forwarderUserId).toBe('u-forwarder');
  });
  it('a forwarder with assigned scope is asked only as a participant of the shipment', () => {
    expect(untypedDocuments([row({ forwarder_scope: 'assigned', forwarder_participant: true })])[0]!.forwarderUserId).toBe('u-forwarder');
    expect(untypedDocuments([row({ forwarder_scope: 'assigned', forwarder_participant: false })])[0]!.forwarderUserId).toBeNull();
  });
  it('a deactivated forwarder, or a file not forwarded on WhatsApp, falls back to the case owner (null)', () => {
    expect(untypedDocuments([row({ forwarder_status: 'deactivated' })])[0]!.forwarderUserId).toBeNull();
    expect(untypedDocuments([row({ forwarder: null })])[0]!.forwarderUserId).toBeNull();
  });
  it('a missing reason is passed as an empty object', () => {
    expect(untypedDocuments([row({ reason: null })])[0]!.reason).toEqual({});
  });
});

describe('with chat\'s typeCards: one card per untyped document, none once typed', () => {
  it('two untyped documents give two valid cards; the forwarder is asked only when they can see the shipment', async () => {
    const { typeCards } = await import('../src/snapshot.ts');
    const docs = untypedDocuments([
      row({ document_id: 'doc-1', reason: { reason: 'low_classification_confidence', candidate: 'packing_list' } }),
      row({ document_id: 'doc-2', filename: 'photo.jpg', forwarder_scope: 'assigned', forwarder_participant: false, reason: { reason: 'declared_type_disagrees', declared: 'commercial_invoice', detected: 'packing_list' } }),
    ]);
    const cards = typeCards({ reference: 'MRS-4448', documents: docs, now });
    expect(cards.map((c) => c.subjectKey)).toEqual(['type:doc-1', 'type:doc-2']);
    for (const c of cards) expect(validateCard(c), c.subjectKey).toEqual([]);
    expect(cards.map((c) => c.assigneeUserId ?? null)).toEqual(['u-forwarder', null]); // null: the case owner is asked
    expect(typeCards({ reference: 'MRS-4448', documents: untypedDocuments([]), now })).toEqual([]);
  });
});

describe('FIX-CORR6: an open type card follows its forwarder\'s sight of the shipment', () => {
  it('reassignTo: the forwarder while they can see it, else the case owner; never unassigned', async () => {
    const { reassignTo } = await import('../src/cockpit.ts');
    expect(reassignTo('u-forwarder', 'u-forwarder', 'u-owner')).toBeNull(); // still visible: no change
    expect(reassignTo('u-forwarder', null, 'u-owner')).toBe('u-owner'); // lost sight: to the owner
    expect(reassignTo('u-owner', null, 'u-owner-2')).toBe('u-owner-2'); // owner changed (type cards only)
    expect(reassignTo('u-owner', 'u-forwarder', 'u-owner')).toBe('u-forwarder'); // regained sight
    expect(reassignTo('u-forwarder', null, null)).toBeNull(); // no forwarder, no owner: left as is, never unassigned
  });
  it('a forwarder who loses sight (deactivated, or assigned and no longer a participant) drops out, so the wanted assignee flips', async () => {
    const { typeCards } = await import('../src/snapshot.ts');
    const { reassignTo } = await import('../src/cockpit.ts');
    for (const lost of [row({ forwarder_status: 'deactivated' }), row({ forwarder_scope: 'assigned', forwarder_participant: false })]) {
      const [card] = typeCards({ reference: 'MRS-4448', documents: untypedDocuments([lost]), now });
      expect(card!.assigneeUserId ?? null).toBeNull();
      expect(reassignTo('u-forwarder', card!.assigneeUserId ?? null, 'u-owner')).toBe('u-owner');
    }
  });
});
