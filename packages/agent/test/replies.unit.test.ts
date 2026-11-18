import { describe, expect, it } from 'vitest';
import type { ReplacementPreview } from '@marsa/module-consistency';
import { CALL_BACK_HOURS, replacementCard, replyCards, replyNotice, type ContactRow, type FindingRow, type LabelledReply, type ReplyLabel } from '../src/build.ts';
import { validateCard, wordingProblems } from '../src/cards.ts';

const now = new Date('2026-11-16T08:00:00Z');
const LABELS: ReplyLabel[] = ['sending_now', 'already_sent', 'will_send_later', 'cannot_provide', 'dispute', 'out_of_office', 'wrong_person', 'unclear'];
const notice = (label: string, over: Partial<Parameters<typeof replyNotice>[0]> = {}) =>
  replyNotice({ reference: 'MRS-4448', partyName: 'Ningbo Hardware', partyRole: 'shipper', docType: 'packing_list', label, ...over });

describe('the one-line notice to the case owner', () => {
  it('the spec example, word for word', () => {
    expect(notice('will_send_later')).toBe('MRS-4448 · Ningbo Hardware replied: will send the corrected packing list later.');
  });

  it('every label: reference first, one line, no amounts, passes the wording rules', () => {
    for (const l of LABELS) {
      const t = notice(l);
      expect(t.startsWith('MRS-4448 · '), l).toBe(true);
      expect(t).not.toContain('\n');
      expect(t.replace('MRS-4448', '')).not.toMatch(/\d/);
      expect(wordingProblems(t), `${l}: ${t}`).toEqual([]);
    }
  });

  it('a dispute or an unclear reply says messages to them are paused; the others do not', () => {
    expect(notice('dispute')).toBe('MRS-4448 · Ningbo Hardware replied: the problem on the packing list is disputed. Messages to them are paused.');
    expect(notice('unclear')).toContain('Messages to them are paused.');
    for (const l of LABELS.filter((x) => x !== 'dispute' && x !== 'unclear')) expect(notice(l)).not.toContain('paused');
  });

  it('a label outside the closed set is treated as unclear: paused, nothing invented', () => {
    expect(notice('send_bl_now')).toBe('MRS-4448 · Ningbo Hardware replied: the reply is not clear. Messages to them are paused.');
  });

  it('a party name that breaks the wording rules, or none, falls back to the role', () => {
    expect(notice('sending_now', { partyName: 'Sample AI Systems Ltd' })).toBe('MRS-4448 · The shipper replied: sending the corrected packing list now.');
    expect(notice('sending_now', { partyName: null })).toMatch(/^MRS-4448 · The shipper replied/);
    expect(notice('sending_now', { partyName: null, partyRole: null, docType: null })).toBe('MRS-4448 · The other party replied: sending the corrected document now.');
  });
});

const finding = (over: Partial<FindingRow> = {}): FindingRow => ({
  id: 'fd-1', title: 'Gross weight on the Packing list does not match', field_path: 'cargo.gross_weight_kg', owner_party_role: 'shipper',
  subject_document_id: 'doc-pl', subject_doc_type: 'packing_list', severity: 'blocking', deadline_at: null, cost_qar: null, facts: null, ...over,
});
const contacts: ContactRow[] = [{ party_role: 'shipper', name: 'Ningbo Hardware', email: 'docs@ningbo-sample-hardware.example.test' }];
const reply = (label: string, over: Partial<LabelledReply> = {}): LabelledReply => ({ outboundId: 'out-1', partyRole: 'shipper', label, at: new Date('2026-11-16T07:00:00Z'), ...over });
const run = (replies: LabelledReply[], latest = new Map(), findings = [finding()]) =>
  replyCards({ shipmentId: 's-4448', reference: 'MRS-4448', replies, findings, partyNames: new Map([['shipper', 'Ningbo Hardware']]), latest, now });

describe('a dispute or an unclear reply raises a card and pauses chasing that party', () => {
  it('dispute: Open mail · I’ll call them · Chase again, and the shipper is paused', () => {
    const r = run([reply('dispute')]);
    expect(r.paused).toEqual(new Set(['shipper']));
    expect(r.cards).toHaveLength(1);
    const c = r.cards[0]!;
    expect(c.subjectKey).toBe('reply:out-1');
    expect(c.question).toBe('MRS-4448 · Ningbo Hardware disputes the problem on the packing list.\nMessages to the shipper are paused until this is answered.');
    expect(c.options.map((o) => o.label)).toEqual(['Open mail', 'I’ll call them', 'Chase again']);
    expect(c.options.some((o) => o.kind === 'send')).toBe(false); // nothing is sent from a reply
    expect(c.evidence).toMatchObject({ finding_ids: ['fd-1'], party_role: 'shipper', outbound_id: 'out-1', reply_label: 'dispute' });
    expect(validateCard(c)).toEqual([]);
  });

  it('unclear: the same card, worded for an unclear reply', () => {
    const c = run([reply('unclear')]).cards[0]!;
    expect(c.question.split('\n')[0]).toBe('MRS-4448 · The reply from Ningbo Hardware is not clear.');
    expect(validateCard(c)).toEqual([]);
  });

  it('the other labels raise no card and pause nothing', () => {
    for (const l of LABELS.filter((x) => x !== 'dispute' && x !== 'unclear')) {
      const r = run([reply(l)]);
      expect(r.cards, l).toEqual([]);
      expect(r.paused.size, l).toBe(0);
    }
  });

  it('a party with no open problem gets no card and no pause', () => {
    const r = run([reply('dispute')], new Map(), [finding({ owner_party_role: 'carrier' })]);
    expect(r).toEqual({ cards: [], paused: new Set() });
  });

  it('"Chase again" lifts the pause; "I’ll call them" keeps it for the call-back time', () => {
    const resumed = run([reply('dispute')], new Map([['reply:out-1', { status: 'chosen', chosen_option: 'resume', chosen_at: now }]]));
    expect(resumed).toEqual({ cards: [], paused: new Set() });
    const called = (h: number) => run([reply('dispute')], new Map([['reply:out-1', { status: 'chosen', chosen_option: 'call', chosen_at: new Date(now.getTime() - h * 3600_000) }]]));
    expect(called(1)).toEqual({ cards: [], paused: new Set(['shipper']) });
    expect(called(CALL_BACK_HOURS + 1)).toEqual({ cards: [], paused: new Set() });
  });

  it('the newest pausing reply per party is the one that counts', () => {
    const r = run([reply('dispute', { outboundId: 'out-1' }), reply('unclear', { outboundId: 'out-2', at: new Date('2026-11-16T07:30:00Z') })]);
    expect(r.cards.map((c) => c.subjectKey)).toEqual(['reply:out-2']);
  });

  it('a party name that breaks the wording rules falls back to the role', () => {
    const r = replyCards({ shipmentId: 's', reference: 'MRS-4448', replies: [reply('dispute')], findings: [finding()], partyNames: new Map([['shipper', 'We Are The System Ltd']]), latest: new Map(), now });
    expect(r.cards[0]!.question.startsWith('MRS-4448 · The shipper disputes')).toBe(true);
    expect(validateCard(r.cards[0]!)).toEqual([]);
  });
});

describe('a paused party gets no Check and send on a corrected document either', () => {
  const preview: ReplacementPreview = {
    proposalId: 'prop-1', shipmentId: 's-4448', docType: 'packing_list', partyName: 'Ningbo Hardware', targetDocumentId: 'doc-pl', incomingDocumentId: 'doc-pl-new',
    changes: [], sensitive: false, resolves: [], unchecked: [],
    stillOpen: [{ findingId: 'fd-1', line: 'still 27,240.00 kg against 27,800.00 kg', fieldPath: 'cargo.gross_weight_kg', value: '27,240.00 kg', agreed: '27,800.00 kg', others: 6 }],
  };
  it('still wrong while paused: I’ll call them · Open document · Not now', () => {
    const c = replacementCard({ shipmentId: 's-4448', reference: 'MRS-4448', preview, contact: contacts[0]!, draft: { subject: 's', body: 'b' }, now, paused: true });
    expect(c.options.map((o) => o.label)).toEqual(['I’ll call them', 'Open document', 'Not now']);
    expect(c.question.split('\n')[1]).toBe('Messages to the shipper are paused.');
    expect(c.evidence.draft).toBeUndefined();
    expect(validateCard(c)).toEqual([]);
  });
});

describe('FIX-CORR4: the notice and the reply card name the company, never the contact', () => {
  const desk = 'Ningbo Sample Hardware docs desk'; // the shipment contact's name: a mailbox, never shown
  it('with the documents printing NINGBO HARDWARE (alias: Ningbo Hardware), the company is named and the desk never is', async () => {
    const { resolvePartyName } = await import('@marsa/module-consistency');
    const printed = (docType: 'booking_confirmation' | 'final_bill_of_lading') => ({
      id: `f-${docType}`, documentId: `doc-${docType}`, docType, path: 'parties.shipper_name', raw: 'NINGBO HARDWARE', norm: null, confidence: 0.99, page: 1, bbox: null, verifications: {}, verificationDetail: {},
    });
    const company = resolvePartyName([printed('booking_confirmation'), printed('final_bill_of_lading')], 'shipper', [], (p) => (p === 'NINGBO HARDWARE' ? 'Ningbo Hardware' : null));
    const text = replyNotice({ reference: 'MRS-4448', partyName: company, partyRole: 'shipper', docType: 'packing_list', label: 'will_send_later' });
    expect(text).toBe('MRS-4448 · Ningbo Hardware replied: will send the corrected packing list later.');
    expect(text).not.toContain('docs desk');
    const card = replyCards({ shipmentId: 's', reference: 'MRS-4448', replies: [reply('dispute')], findings: [finding()], partyNames: new Map([['shipper', company]]), latest: new Map(), now }).cards[0]!;
    expect(card.question).toContain('Ningbo Hardware disputes');
    expect(card.question).not.toContain(desk);
  });
  it('no printed name: the role, never the contact', () => {
    expect(replyNotice({ reference: 'MRS-4448', partyName: null, partyRole: 'shipper', docType: 'packing_list', label: 'sending_now' }))
      .toBe('MRS-4448 · The shipper replied: sending the corrected packing list now.');
    const card = replyCards({ shipmentId: 's', reference: 'MRS-4448', replies: [reply('dispute')], findings: [finding()], partyNames: new Map([['shipper', null]]), latest: new Map(), now }).cards[0]!;
    expect(card.question.startsWith('MRS-4448 · The shipper disputes')).toBe(true);
    expect(card.question).not.toContain(desk);
  });
});
