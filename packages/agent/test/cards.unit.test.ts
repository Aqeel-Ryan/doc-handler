import { describe, expect, it } from 'vitest';
import type { ProblemFacts } from '@marsa/module-consistency';
import { cardsForShipment, contentHash, factLine, holdWords, readingCards, type Draft, type FindingRow } from '../src/build.ts';
import { optionForKey, validateCard, wordingProblems, type NewCard } from '../src/cards.ts';

const now = new Date('2026-11-10T08:00:00Z');

const weightFacts: ProblemFacts = {
  fieldPath: 'cargo.gross_weight_kg',
  subject: { docType: 'packing_list', docNo: 'PL-44482', raw: '27,240.00', num: 27240 },
  others: ['commercial_invoice', 'booking_confirmation', 'shipping_instruction', 'draft_bill_of_lading', 'arrival_notice', 'customs_declaration']
    .map((docType) => ({ docType, raw: '27,800.00 kg', num: 27800 })),
};

const finding = (over: Partial<FindingRow> = {}): FindingRow => ({
  id: 'f1', title: 'Gross weight on the Packing list does not match', field_path: 'cargo.gross_weight_kg', owner_party_role: 'shipper',
  subject_document_id: 'doc-pl', subject_doc_type: 'packing_list', severity: 'blocking', deadline_at: null, cost_qar: null, facts: weightFacts,
  ...over,
});

const card = (over: Partial<NewCard> = {}): NewCard => ({
  subjectKey: 'chase:shipper', question: 'MRS-4448 · Packing list gross weight is 560 kg below the other 6 documents (27,240.00 vs 27,800.00 kg).\nDraft to the shipper is ready.',
  options: [{ id: 'send', label: 'Check and send', kind: 'send' }, { id: 'call', label: 'I’ll call them', kind: 'record' }, { id: 'dismiss', label: 'Not an error', kind: 'dismiss' }],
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
    expect(wordingProblems('Draft to the clearing agent is ready.')).toEqual([]); // freight words are fine
    expect(wordingProblems('Check the booking confirmation VGM cut-off: it reads “09/10/2026 16:00”.')).toEqual([]); // quoted as printed
  });

  it('keys 1, 2, 3 pick an option by position', () => {
    const o = card().options;
    expect(optionForKey(o, '1')?.id).toBe('send');
    expect(optionForKey(o, '3')?.id).toBe('dismiss');
    expect(optionForKey(o, '4')).toBeNull();
    expect(optionForKey(o, 'x')).toBeNull();
  });
});

describe('card text: the odd document, the difference and the count, computed in code', () => {
  it('a weight below the others, with the unit the field is kept in', () => {
    expect(factLine(finding())).toBe('Packing list gross weight is 560 kg below the other 6 documents (27,240.00 vs 27,800.00 kg).');
  });

  it('a count states the package type', () => {
    const facts: ProblemFacts = {
      fieldPath: 'cargo.package_count', subject: { docType: 'arrival_notice', docNo: null, raw: '604 Pallets', num: 604 },
      others: Array.from({ length: 7 }, (_, i) => ({ docType: `doc_${i}`, raw: '640 Pallets', num: 640 })),
    };
    expect(factLine(finding({ field_path: 'cargo.package_count', facts }))).toBe('Arrival notice package count is 36 pallets below the other 7 documents (604 vs 640 Pallets).');
  });

  it('a value above the others says above', () => {
    const facts = { ...weightFacts, subject: { ...weightFacts.subject, raw: '26,910 kg', num: 26910 }, others: weightFacts.others.map((o) => ({ ...o, raw: '26,100.00 kg', num: 26100 })) };
    expect(factLine(finding({ facts }))).toMatch(/is 810 kg above the other 6 documents \(26,910 vs 26,100\.00 kg\)\.$/);
  });

  it('a name differs, quoted both ways', () => {
    const facts: ProblemFacts = {
      fieldPath: 'parties.shipper_name', subject: { docType: 'certificate_of_origin', docNo: null, raw: 'Sharjah Textile Mill LLC', num: null },
      others: [{ docType: 'commercial_invoice', raw: 'Sharjah Textile Mills LLC', num: null }, { docType: 'packing_list', raw: 'Sharjah Textile Mills LLC', num: null }],
    };
    expect(factLine(finding({ field_path: 'parties.shipper_name', facts }))).toBe('Certificate of origin shipper differs from the other 2 documents (Sharjah Textile Mill LLC vs Sharjah Textile Mills LLC).');
  });

  it('when not every other document agrees, it does not say "the other"', () => {
    const facts = { ...weightFacts, others: [...weightFacts.others, { docType: 'vgm_declaration', raw: '27,900 kg', num: 27900 }] };
    expect(factLine(finding({ facts }))).toContain('below 6 documents');
  });

  it('without value evidence, the stored title and nothing invented', () => {
    expect(factLine(finding({ facts: null, title: 'Packing list not received' }))).toBe('Packing list not received.');
  });
});

describe('cards per responsible party', () => {
  const shipper = { party_role: 'shipper', name: 'Ningbo Hardware Export Co., Ltd', email: 'docs@ningbo-hardware.example' };
  const drafts = new Map<string, Draft>([['shipper', { subject: 'Packing list PL-44482: gross weight to correct', body: 'Hello,' }]]);
  const base = { shipmentId: 's1', reference: 'MRS-4448', now, drafts };

  it('bundles every open problem one party owns into one card with one draft', () => {
    const cards = cardsForShipment({ ...base, contacts: [shipper], findings: [finding({ id: 'f1' }), finding({ id: 'f2', field_path: 'cargo.package_count', facts: { ...weightFacts, fieldPath: 'cargo.package_count' } })] });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.evidence.finding_ids).toEqual(['f1', 'f2']);
    expect(cards[0]!.question.split('\n')[0]).toBe('MRS-4448 · 2 problems on shipper documents: gross weight, package count.');
    expect(cards[0]!.evidence.draft).toMatchObject({ to: 'docs@ningbo-hardware.example', subject: 'Packing list PL-44482: gross weight to correct' });
    expect(cards[0]!.contentHash).toBe(contentHash(cards[0]!.evidence.draft!));
    expect(cards[0]!.options.map((o) => o.label)).toEqual(['Check and send', 'I’ll call them', 'Not an error']);
  });

  it('a problem on our own document: upload the corrected one, open it, or not an error; never a send', () => {
    const [c] = cardsForShipment({ ...base, contacts: [shipper], findings: [finding({ owner_party_role: 'forwarder', subject_doc_type: 'arrival_notice' })] });
    expect(c!.subjectKey).toBe('fix:forwarder');
    expect(c!.options.map((o) => o.label)).toEqual(['Upload corrected', 'Open document', 'Not an error']);
    expect(c!.options.some((o) => o.kind === 'send')).toBe(false);
    expect(c!.question.split('\n')[1]).toBe('The arrival notice is yours to correct.');
  });

  it('a party with no known contact gets no draft; adding a contact is left to the person', () => {
    const [c] = cardsForShipment({ ...base, contacts: [], findings: [finding()] });
    expect(c!.options.map((o) => o.id)).toEqual(['add', 'call', 'dismiss']);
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

describe('"check this reading" cards (D-43)', () => {
  const base = { documentId: 'doc-q', docType: 'quotation', taskId: 't', fieldId: 'f', detail: null };

  it('a reading that disagrees quotes both values as printed, says why it was held, and passes the card checks', () => {
    const [c] = readingCards({
      reference: 'MRS-4468', now,
      check: [{ ...base, docType: 'packing_list', path: 'cargo.gross_weight_kg', raw: '27,240.00 KGS', reasons: ['model: likely', 'second read: not found'], why: 'disagrees', ruleId: 'R6.gross_weight', detail: { agreed: '27,800.00 KGS' } }],
    });
    expect(c!.question).toBe('MRS-4468 · Check the packing list gross weight: it reads “27,240.00 KGS”; the other documents show “27,800.00 KGS”.\nA second reading did not find it on the document.');
    expect(c!.options.map((o) => o.label)).toEqual(['Reading is right', 'Not on document', 'Open document']);
    expect(c!.recommended).toBe('absent');
    expect(validateCard(c!)).toEqual([]);
  });

  it('a field outside the picture allowlist (FIX-CORR7): a name, or anything on a quotation, goes to the web with no value', () => {
    const [c] = readingCards({
      reference: 'MRS-4468', now,
      check: [{ ...base, path: 'parties.consignee_name', raw: 'Gulf Metals FZE', reasons: ['model: likely', 'second read: not found'], why: 'disagrees', ruleId: 'R1.consignee_name', detail: { agreed: 'Hamburg Stahlhandel GmbH' } }],
    });
    expect(c!.question).toBe('MRS-4468 · The consignee on the quotation needs a check on the web.');
    expect(c!.options.map((o) => o.label)).toEqual(['Open document', 'Not now']);
    expect(validateCard(c!)).toEqual([]);
  });

  it('a reading no other document carries, with a date quoted as printed', () => {
    const [c] = readingCards({
      reference: 'MRS-4468', now,
      check: [{ ...base, docType: 'booking_confirmation', path: 'cutoffs.vgm', raw: '09/10/2026 16:00', reasons: ['day/month order not provable from this document'], why: 'only_document', ruleId: null }],
    });
    expect(c!.question).toBe('MRS-4468 · Check the booking confirmation VGM cut-off: it reads “09/10/2026 16:00”; no other document carries it.\nThe day and month order is not clear on the document.');
    expect(c!.recommended).toBe('open');
    expect(validateCard(c!)).toEqual([]);
  });

  it('hold reasons in words about the document, never the software', () => {
    for (const r of [['model: likely'], ['model: likely', 'second read disagrees: "x"'], ['value not found verbatim in the cited blocks'], ['parse: no weight unit in "1"']]) {
      expect(wordingProblems(holdWords(r))).toEqual([]);
    }
  });
});
