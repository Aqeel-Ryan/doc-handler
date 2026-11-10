import { describe, expect, it } from 'vitest';
import { cardsForShipment, contentHash, docList, factLine, type FindingRow } from '../src/build.ts';
import { optionForKey, validateCard, wordingProblems, type NewCard } from '../src/cards.ts';

const now = new Date('2026-11-10T08:00:00Z');

const finding = (over: Partial<FindingRow> = {}): FindingRow => ({
  id: over.id ?? 'f1', title: 'Gross weight on the Packing list does not match', detail: 'Packing list shows 27,240.00 against 27,800.00 kg.',
  field_path: 'cargo.gross_weight_kg', owner_party_role: 'shipper', subject_document_id: 'doc-pl', subject_doc_type: 'packing_list',
  severity: 'blocking', deadline_at: null, cost_qar: null,
  evidence: [
    { role: 'subject', raw: '27,240.00', docType: 'packing_list' },
    { role: 'agreeing', raw: '27,800.00 kg', docType: 'commercial_invoice' },
    { role: 'agreeing', raw: '27,800.00 kg', docType: 'booking_confirmation' },
    { role: 'reference', raw: '27,800.00 kg', docType: 'draft_bill_of_lading' },
    { role: 'agreeing', raw: '27,800.00 kg', docType: 'certificate_of_origin' },
  ],
  ...over,
});

const card = (over: Partial<NewCard> = {}): NewCard => ({
  subjectKey: 'chase:shipper', question: 'MRS-4448 · Gross weight on the packing list: 27,240.00 kg.\nDraft to the shipper is ready.',
  options: [{ id: 'send', label: 'Send', kind: 'send' }, { id: 'call', label: 'I’ll call them', kind: 'record' }],
  recommended: 'send', evidence: { draft: { to: 'a@b.example', to_name: null, subject: 's', body: 'b' } }, contentHash: 'h', expiresAt: now,
  ...over,
});

describe('card checks (WhatsApp limits, WORDING.md)', () => {
  it('a well-formed card passes', () => expect(validateCard(card())).toEqual([]));

  it('refuses an option label over 20 characters (a WhatsApp reply button)', () => {
    expect(validateCard(card({ options: [{ id: 'send', label: 'Send it to the shipper now', kind: 'send' }, { id: 'x', label: 'No', kind: 'record' }] })))
      .toContain('option "Send it to the shipper now" longer than 20 characters');
  });

  it('needs two or three options, and the recommended one among them', () => {
    const four = card({ options: ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id.toUpperCase(), kind: 'record' as const })), recommended: 'a', contentHash: null });
    expect(validateCard(four)).toContain('4 options (two or three)');
    expect(validateCard(card({ recommended: 'nope' }))).toContain('recommended option nope is not an option');
  });

  it('a send option is bound to a draft and its content hash', () => {
    expect(validateCard(card({ contentHash: null }))).toContain('a send option needs the draft content hash');
    expect(validateCard(card({ evidence: {} }))).toContain('a send option needs the draft');
  });

  it('two lines at most', () => {
    expect(validateCard(card({ question: 'One.\nTwo.\nThree.' }))).toContain('question has 3 lines (at most 2)');
  });

  it('describes the document, never the software; impersonal; dates as 14 Oct 2026', () => {
    expect(wordingProblems('MARSA found a problem')).toContain('software word "MARSA"');
    expect(wordingProblems('The extraction was not sure')[0]).toMatch(/software word/);
    expect(wordingProblems('I’ll wait for the corrected invoice')).toContain('first person "I"');
    expect(wordingProblems('Waiting for the corrected invoice')).toEqual([]);
    expect(wordingProblems('Due 2026-10-14')).toContain('date not written as 14 Oct 2026');
    expect(wordingProblems('Due 14/10/2026')).toContain('date not written as 14 Oct 2026');
    expect(wordingProblems('Due 14 Oct 2026')).toEqual([]);
    expect(wordingProblems('send now')).toContain('not sentence case');
    expect(wordingProblems('Send now!')).toContain('exclamation mark');
    // freight words are fine
    expect(wordingProblems('Draft to the clearing agent is ready.')).toEqual([]);
  });

  it('options are the person’s own words, so first person is allowed there only', () => {
    expect(validateCard(card())).toEqual([]); // "I’ll call them"
  });

  it('keys 1, 2, 3 pick an option by position', () => {
    const o = card().options;
    expect(optionForKey(o, '1')?.id).toBe('send');
    expect(optionForKey(o, '2')?.id).toBe('call');
    expect(optionForKey(o, '3')).toBeNull();
    expect(optionForKey(o, 'x')).toBeNull();
  });
});

describe('card text comes from stored evidence', () => {
  it('names the documents a forwarder checks first, and adds the field unit only when none is printed', () => {
    expect(factLine(finding())).toBe('Gross weight on the packing list: 27,240.00 kg. Commercial invoice, draft B/L and 2 others: 27,800.00 kg.');
  });

  it('two documents are both named', () => {
    expect(docList(['commercial_invoice', 'draft_bill_of_lading'])).toBe('Commercial invoice and draft B/L');
    expect(docList(['arrival_notice', 'commercial_invoice', 'packing_list'])).toBe('Commercial invoice, packing list and 1 other');
  });

  it('without evidence on both sides, says what needs correcting and invents nothing', () => {
    expect(factLine(finding({ evidence: [] }))).toBe('Gross weight on the packing list needs correcting.');
  });
});

describe('cards per responsible party', () => {
  const base = { shipmentId: 's1', reference: 'MRS-4448', tenantName: 'Demo Forwarder W.L.L', now };
  const shipper = { party_role: 'shipper', name: 'Ningbo Hardware Export Co., Ltd', email: 'docs@ningbo-hardware.example' };

  it('bundles every open problem one party owns into one card with one draft', () => {
    const cards = cardsForShipment({ ...base, contacts: [shipper], findings: [finding({ id: 'f1' }), finding({ id: 'f2', field_path: 'cargo.package_count', title: 'Packages differ' })] });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.evidence.finding_ids).toEqual(['f1', 'f2']);
    expect(cards[0]!.question.split('\n')[0]).toBe('MRS-4448 · 2 problems from the shipper: gross weight, packages.');
    expect(cards[0]!.evidence.draft?.to).toBe('docs@ningbo-hardware.example');
    expect(cards[0]!.contentHash).toBe(contentHash(cards[0]!.evidence.draft!));
  });

  it('a problem on our own document is corrected in-house: no draft, no send', () => {
    const [c] = cardsForShipment({ ...base, contacts: [shipper], findings: [finding({ owner_party_role: 'forwarder', subject_doc_type: 'arrival_notice' })] });
    expect(c!.subjectKey).toBe('fix:forwarder');
    expect(c!.options.some((o) => o.kind === 'send')).toBe(false);
    expect(c!.question.split('\n')[1]).toBe('The arrival notice is yours to correct.');
  });

  it('a party with no known contact gets no draft; adding a contact is left to the person', () => {
    const [c] = cardsForShipment({ ...base, contacts: [], findings: [finding()] });
    expect(c!.options.map((o) => o.id)).toEqual(['add', 'call']);
    expect(c!.contentHash).toBeNull();
  });

  it('every card it builds passes the card checks', () => {
    const cards = cardsForShipment({
      ...base, contacts: [shipper],
      findings: [finding(), finding({ id: 'f3', owner_party_role: 'forwarder' }), finding({ id: 'f4', owner_party_role: 'clearing_agent' })],
    });
    expect(cards).toHaveLength(3);
    for (const c of cards) expect(validateCard(c)).toEqual([]);
  });

  it('a different draft has a different hash', () => {
    const d = { to: 'a@b.example', subject: 's', body: 'b' };
    expect(contentHash(d)).not.toBe(contentHash({ ...d, body: 'b2' }));
  });
});
