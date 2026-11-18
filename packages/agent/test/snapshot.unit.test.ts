import { describe, expect, it } from 'vitest';
import { messageProblems } from '@marsa/channels';
import type { ProblemFacts } from '@marsa/module-consistency';
import type { FindingRow } from '../src/build.ts';
import { wordingProblems } from '../src/cards.ts';
import { awaitingIds, nextCard, resolveReply, type SentCard } from '../src/chat.ts';
import {
  noShipment, numberProblems, problemLine, sensitiveField, snapButtonId, snapLink, snapshotMessage, snapshotText, statusRequest, type SnapshotData,
} from '../src/snapshot.ts';

// CHAT3: the status snapshot, counts only, and the guard that every number in it exists in the shipment record.

const SHIP = '55555555-5555-4555-8555-555555555555';
const A = '11111111-1111-4111-8111-111111111111';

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

const withProblem = (f: FindingRow | null, over: Partial<SnapshotData> = {}): SnapshotData => {
  const p = f ? problemLine(f) : null;
  return {
    shipmentId: SHIP, reference: 'MRS-4448', read: 3, reading: 0,
    untyped: [{ documentId: 'd3', filename: 'scan_0042.jpg' }],
    toConfirm: [{ documentId: 'd1', docType: 'packing_list', count: 4 }],
    problems: { count: f ? 1 : 0, line: p?.line ?? null, numbers: p?.numbers ?? [] },
    ...over,
  };
};

describe('asking for the snapshot', () => {
  it('a typed reference, with or without "status", in any case', () => {
    expect(statusRequest('MRS-4448')).toBe('MRS-4448');
    expect(statusRequest(' status MRS-4448 ')).toBe('MRS-4448');
    expect(statusRequest('Status mrs-4448')).toBe('MRS-4448');
    expect(statusRequest('what about MRS-4448')).toBeNull();
    expect(statusRequest('1')).toBeNull();
    expect(resolveReply({ type: 'text', text: 'status mrs-4448' }, null, [])).toEqual({ kind: 'status', reference: 'MRS-4448' });
  });

  it('an unknown reference and one the person may not see get the same reply, reference first', () => {
    expect(noShipment('MRS-4499')).toBe('MRS-4499: no shipment with this reference.');
    expect(wordingProblems(noShipment('MRS-4499'))).toEqual([]);
  });
});

describe('the snapshot text', () => {
  it('matches the spec example: counts, where to act, the one problem', () => {
    expect(snapshotText(withProblem(finding()))).toBe(
      'MRS-4448 · 3 documents read. 1 needs its type: “scan_0042.jpg”. 4 values to confirm on the packing list. '
      + '1 problem: packing list gross weight is 560 kg below the other 6 documents.');
  });

  it('several problems, several documents to confirm, still reading', () => {
    expect(snapshotText(withProblem(null, {
      read: 2, reading: 1, untyped: [], problems: { count: 3, line: null, numbers: [] },
      toConfirm: [{ documentId: 'd1', docType: 'packing_list', count: 4 }, { documentId: 'd2', docType: 'commercial_invoice', count: 2 }],
    }))).toBe('MRS-4448 · 2 documents read. 1 still being read. 6 values to confirm on 2 documents. 3 problems. Their cards follow one at a time.');
  });

  it('nothing on file yet, and a clean shipment', () => {
    expect(snapshotText(withProblem(null, { read: 0, untyped: [], toConfirm: [] }))).toBe('MRS-4448 · No documents yet.');
    expect(snapshotText(withProblem(null, { read: 1, untyped: [], toConfirm: [] }))).toBe('MRS-4448 · 1 document read. No problems.');
  });

  it('every snapshot text passes the wording rules and the WhatsApp limits', () => {
    for (const d of [withProblem(finding()), withProblem(null, { read: 0, untyped: [], toConfirm: [] }), withProblem(null, { problems: { count: 2, line: null, numbers: [] } })]) {
      const m = snapshotMessage(d);
      expect(m.type).toBe('card');
      if (m.type !== 'card') continue;
      expect(wordingProblems(m.text)).toEqual([]);
      expect(messageProblems(m)).toEqual([]);
      expect(m.text.split(/\s+/).length).toBeLessThanOrEqual(50);
    }
  });
});

describe('the number guard', () => {
  it('passes when every number is a count or a value from the finding’s evidence', () => {
    const d = withProblem(finding());
    expect(numberProblems(snapshotText(d), d)).toEqual([]);
  });

  it('the reference and the stored filenames are not counted as numbers', () => {
    const d = withProblem(null, { untyped: [{ documentId: 'd3', filename: 'scan_0042.jpg' }, { documentId: 'd4', filename: 'IMG-20261116-77.jpg' }] });
    expect(numberProblems(snapshotText(d), d)).toEqual([]);
  });

  it('catches a planted count that is not in the data', () => {
    const d = withProblem(finding());
    expect(numberProblems('MRS-4448 · 5 documents read.', d)).toEqual(['5 is not in the shipment record']);
  });

  it('catches a planted wrong number inside a problem title, and the message then carries no numbers', () => {
    // No stored facts: the title's numbers are not evidence.
    const d = withProblem(finding({ facts: null, title: 'Gross weight is 560 kg below the other 6 documents' }));
    expect(numberProblems(snapshotText(d), d)).toEqual(['560 is not in the shipment record', '6 is not in the shipment record']);
    const m = snapshotMessage(d);
    expect(m).toEqual({ type: 'card', text: 'MRS-4448 · Open the shipment for its status.', buttons: [{ id: snapButtonId(SHIP, 'open'), title: 'Open shipment' }] });
  });

  it('catches a title number that differs from the evidence', () => {
    const p = problemLine(finding());
    const d = withProblem(null, { problems: { count: 1, line: 'packing list gross weight is 650 kg below the other 6 documents', numbers: p.numbers } });
    expect(numberProblems(snapshotText(d), d)).toEqual(['650 is not in the shipment record']);
  });

  it('a problem line’s numbers count only when it is the one problem shown', () => {
    const p = problemLine(finding());
    const d = withProblem(null, { problems: { count: 2, line: null, numbers: p.numbers } });
    expect(numberProblems('MRS-4448 · 560 kg below.', d)).toEqual(['560 is not in the shipment record']);
  });
});

describe('money, margin and bank problems name the field, never the amount (rule 6)', () => {
  it('detects the fields', () => {
    for (const p of ['commercial.total_amount', 'charges.total_amount', 'finance.iban', 'commercial.lines[0].unit_price']) expect(sensitiveField(p)).toBe(true);
    for (const p of ['cargo.gross_weight_kg', 'parties.consignee_name', null]) expect(sensitiveField(p)).toBe(false);
  });

  it('an invoice total problem shows no amount, and the guard allows none', () => {
    const f = finding({
      field_path: 'commercial.total_amount', subject_doc_type: 'commercial_invoice', title: 'Invoice total 12,500.00 USD does not match',
      facts: { fieldPath: 'commercial.total_amount', subject: { docType: 'commercial_invoice', docNo: 'CI-1', raw: '12,500.00 USD', num: 12500 }, others: [{ docType: 'packing_list', raw: '12,050.00 USD', num: 12050 }] },
    });
    expect(problemLine(f)).toEqual({ line: 'invoice total on the commercial invoice does not match', numbers: [] });
    const d = withProblem(f);
    const text = snapshotText(d);
    expect(text).toContain('1 problem: invoice total on the commercial invoice does not match.');
    expect(text).not.toMatch(/12,?500|12,?050|USD/);
    expect(numberProblems(text, d)).toEqual([]);
    expect(numberProblems('MRS-4448 · 1 problem: invoice total is 12,500.00.', d)).toEqual(['12,500.00 is not in the shipment record']);
  });

  it('a bank detail problem keeps the field’s own case', () => {
    expect(problemLine(finding({ field_path: 'finance.iban', subject_doc_type: 'commercial_invoice', facts: null })).line).toBe('IBAN on the commercial invoice does not match');
  });
});

describe('the snapshot’s buttons', () => {
  it('Open shipment always; Confirm values only when there are values to confirm', () => {
    const m = snapshotMessage(withProblem(finding()));
    expect(m.type === 'card' && m.buttons).toEqual([
      { id: `snap:${SHIP}:open`, title: 'Open shipment' }, { id: `snap:${SHIP}:review`, title: 'Confirm values' },
    ]);
    const none = snapshotMessage(withProblem(finding(), { toConfirm: [] }));
    expect(none.type === 'card' && none.buttons).toEqual([{ id: `snap:${SHIP}:open`, title: 'Open shipment' }]);
  });

  it('a tap answers with a link to the signed-in page', () => {
    expect(resolveReply({ type: 'button', id: snapButtonId(SHIP, 'review'), title: 'Confirm values' }, null, [])).toEqual({ kind: 'snap_link', shipmentId: SHIP, page: 'review' });
    const review = snapLink('MRS-4448', SHIP, 'review', 'https://marsa.example/');
    expect(review).toEqual({ type: 'link', text: 'MRS-4448 · Confirm the values on the web.', label: 'Confirm values', url: `https://marsa.example/review?shipment=${SHIP}` });
    const open = snapLink('MRS-4448', SHIP, 'open', 'https://marsa.example');
    expect(open).toEqual({ type: 'link', text: 'MRS-4448 · The shipment on the web.', label: 'Open shipment', url: `https://marsa.example/shipments/${SHIP}` });
    for (const m of [review, open]) {
      expect(messageProblems(m)).toEqual([]);
      if (m.type === 'link') expect(wordingProblems(m.text)).toEqual([]);
    }
  });
});

describe('the snapshot is information, not a card', () => {
  const snap: SentCard = { decisionId: null, providerMessageId: 'wamid.s', awaiting: false, body: snapshotMessage(withProblem(finding())) };

  it('never waits for an answer, so a problem card after it is still delivered', () => {
    expect(awaitingIds([snap])).toEqual([]);
    expect(nextCard([{ id: A }], new Set(), awaitingIds([snap]))).toEqual({ id: A });
  });

  it('even if a row were marked waiting, a message with no decision holds nothing back', () => {
    expect(awaitingIds([{ ...snap, awaiting: true }])).toEqual([]);
  });

  it('a card that is waiting still holds back the next one', () => {
    const card: SentCard = { decisionId: A, providerMessageId: 'wamid.a', awaiting: true, body: { type: 'card', text: 'MRS-4448 · x', buttons: [{ id: `d:${A}:send`, title: 'Check and send' }] } };
    expect(nextCard([{ id: A }, { id: 'b' }], new Set([A]), awaitingIds([snap, card]))).toBeNull();
  });
});
