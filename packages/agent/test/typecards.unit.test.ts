import { describe, expect, it } from 'vitest';
import { messageProblems } from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import { ReviewError } from '@marsa/module-consistency';
import { validateCard, wordingProblems, type CardOption } from '../src/cards.ts';
import { applyChoice, replyFor, type ChoicePorts } from '../src/chat.ts';
import type { Card } from '../src/cockpit.ts';
import type { EffectPorts } from '../src/effects.ts';
import { laterAck, unfiledLink } from '../src/intake.ts';
import { likelyTypes, typeCardFilename, typeCards, typeLabel, typeOtherLink, typeSetReply, type UntypedDocument } from '../src/snapshot.ts';

// CHAT4: "Which document is “scan_0042.jpg”?" with the 2 likeliest types plus Other; the answer goes through the
// web's own setDocumentType, after finding.resolve and a visibility check.

const TENANT = '99999999-9999-4999-8999-999999999999';
const USER = '88888888-8888-4888-8888-888888888888';
const DOC = '55555555-5555-4555-8555-555555555555';
const SHIP = '44444444-4444-4444-8444-444444444444';
const now = new Date('2026-11-16T10:00:00Z');
const deps = {} as Deps;

const untyped = (over: Partial<UntypedDocument> = {}): UntypedDocument =>
  ({ documentId: DOC, filename: 'scan_0042.jpg', reason: { reason: 'low_classification_confidence', candidates: [{ docType: 'commercial_invoice', confidence: 0.4 }, { docType: 'packing_list', confidence: 0.55 }] }, forwarderUserId: USER, ...over });

describe('the two likeliest types', () => {
  it('from the ranked candidates, likeliest first', () => {
    expect(likelyTypes(untyped().reason)).toEqual(['packing_list', 'commercial_invoice']);
  });

  it('from a single candidate, or the type its title reads as, topped up from the commonest documents', () => {
    expect(likelyTypes({ candidate: 'delivery_order' })).toEqual(['delivery_order', 'packing_list']);
    expect(likelyTypes({ reason: 'declared_type_disagrees', declared: 'packing_list', detected: 'commercial_invoice' })).toEqual(['commercial_invoice', 'packing_list']);
    expect(likelyTypes({})).toEqual(['packing_list', 'commercial_invoice']);
  });

  it('an unknown type in the reason is skipped, never offered', () => {
    expect(likelyTypes({ candidates: [{ docType: 'not_a_type', confidence: 0.9 }], candidate: 'certificate_of_origin' })).toEqual(['certificate_of_origin', 'packing_list']);
  });

  it('button labels hold 20 characters', () => {
    expect(typeLabel('certificate_of_origin')).toBe('Origin certificate');
    expect(typeLabel('booking_confirmation')).toBe('Booking confirmation');
  });
});

describe('the type card', () => {
  const [card] = typeCards({ reference: 'MRS-4448', documents: [untyped()], now });

  it('asks in one line, reference first, with the 2 types plus Other', () => {
    expect(card).toMatchObject({
      subjectKey: `type:${DOC}`, question: 'MRS-4448 · Which document is “scan_0042.jpg”?', recommended: 't_packing_list',
      evidence: { document_ids: [DOC] }, contentHash: null, assigneeUserId: USER,
    });
    expect(card!.options).toEqual([
      { id: 't_packing_list', label: 'Packing list', kind: 'set_type', doc_type: 'packing_list' },
      { id: 't_commercial_invoice', label: 'Commercial invoice', kind: 'set_type', doc_type: 'commercial_invoice' },
      { id: 'other', label: 'Other', kind: 'open', href: `/review/${DOC}` },
    ]);
  });

  it('passes the card checks', () => {
    expect(validateCard(card!)).toEqual([]);
    expect(validateCard(typeCards({ reference: 'MRS-4448', documents: [untyped({ reason: { candidate: 'certificate_of_origin' }, filename: 'x'.repeat(200) })], now })[0]!)).toEqual([]);
  });

  it('a document that was not a forward goes to the case owner (no addressee of its own)', () => {
    expect(typeCards({ reference: 'MRS-4448', documents: [untyped({ forwarderUserId: null })], now })[0]!.assigneeUserId).toBeNull();
  });
});

describe('answering the type question', () => {
  const [built] = typeCards({ reference: 'MRS-4448', documents: [untyped()], now });
  const card = {
    id: '33333333-3333-4333-8333-333333333333', shipment_id: SHIP, shipment_reference: 'MRS-4448', subject_key: built!.subjectKey, question: built!.question,
    options: built!.options, recommended: built!.recommended, evidence: built!.evidence, content_hash: null, status: 'open', chosen_option: null,
    chosen_by: null, chosen_by_name: null, chosen_via: null, chosen_at: null, expires_at: now, created_at: now, deadline_at: null, rank: 0,
  } as Card;
  const option = (id: string) => card.options.find((o) => o.id === id)! as CardOption;

  function fakes(o: { role?: 'staff' | 'viewer'; visible?: boolean; setType?: () => Promise<unknown> } = {}) {
    const calls: string[] = [];
    const effects = {} as EffectPorts;
    const ports: ChoicePorts = {
      choose: (async (_db, _t, input) => { calls.push(`choose:${input.optionId}`); return { status: 'chosen', option: option(input.optionId), next: 'none', findingIds: [], reading: null }; }) as ChoicePorts['choose'],
      person: async () => { calls.push('person'); return { role: o.role ?? 'staff', scope: 'assigned' }; },
      effects,
      raise: async () => { calls.push('raise'); },
      markFalsePositive: async () => {},
      reviewField: async () => {},
      documentVisible: async (_d, _t, who, id) => { calls.push(`visible:${id}:${who.scope}`); return o.visible ?? true; },
      setType: async (_d, _t, id, dt) => { calls.push(`setType:${id}:${dt}`); return o.setType?.(); },
      undo: async (_d, _t, _id, to) => { calls.push(`undo:${to}`); },
    };
    return { calls, ports };
  }
  const answer = (ports: ChoicePorts, id: string) => applyChoice(deps, TENANT, card, { optionId: id, userId: USER, via: 'whatsapp', actor: `user:${USER}`, now }, ports);

  it('sets the type with the web’s own function, after the role and visibility checks, then raises the cards', async () => {
    const { calls, ports } = fakes();
    const r = await answer(ports, 't_packing_list');
    expect(calls).toEqual(['choose:t_packing_list', 'person', `visible:${DOC}:assigned`, `setType:${DOC}:packing_list`, 'raise']);
    expect(replyFor(card, option('t_packing_list'), r, 'https://marsa.example')).toBe('MRS-4448: “scan_0042.jpg” is the packing list. Reading it again.');
  });

  it('a role without finding.resolve changes nothing, and the card reopens', async () => {
    const { calls, ports } = fakes({ role: 'viewer' });
    const r = await answer(ports, 't_packing_list');
    expect(calls).toEqual(['choose:t_packing_list', 'person', 'undo:open']);
    expect(replyFor(card, option('t_packing_list'), r, 'https://marsa.example')).toBe('MRS-4448: your role does not allow setting a document\'s type. The card stays open for someone who can.');
  });

  it('a shipment the person may not see changes nothing', async () => {
    const { calls, ports } = fakes({ visible: false });
    await answer(ports, 't_commercial_invoice');
    expect(calls).not.toContain(`setType:${DOC}:commercial_invoice`);
    expect(calls.at(-1)).toBe('undo:open');
  });

  it('a document gone meanwhile: the card is withdrawn with its own line', async () => {
    const { calls, ports } = fakes({ setType: async () => { throw new ReviewError('document not found'); } });
    const r = await answer(ports, 't_packing_list');
    expect(calls.at(-1)).toBe('undo:withdrawn');
    expect(replyFor(card, option('t_packing_list'), r, 'https://marsa.example')).toBe('MRS-4448: “scan_0042.jpg” is no longer here. Nothing was changed.');
  });

  it('Other answers with a link to the document on the web', () => {
    expect(typeCardFilename(card.question)).toBe('scan_0042.jpg');
    const m = typeOtherLink('MRS-4448', 'scan_0042.jpg', DOC, 'https://marsa.example/');
    expect(m).toEqual({ type: 'link', text: 'MRS-4448 · Say what “scan_0042.jpg” is on the web.', label: 'Open document', url: `https://marsa.example/review/${DOC}` });
    expect(messageProblems(m)).toEqual([]);
  });

  it('every line passes the wording rules', () => {
    for (const t of [built!.question, typeSetReply('MRS-4448', 'scan_0042.jpg', 'packing_list'), typeSetReply('MRS-4448', 'scan_0042.jpg', 'final_bill_of_lading'),
      'MRS-4448 · Say what “scan_0042.jpg” is on the web.']) expect(wordingProblems(t)).toEqual([]);
  });
});

describe('"File it later on the web" answers with a link to the unfiled list', () => {
  it('to <WEB_ORIGIN>/mail/unfiled', () => {
    const m = unfiledLink(3, 'https://marsa.example/');
    expect(m).toEqual({ type: 'link', text: laterAck(3), label: 'Unfiled files', url: 'https://marsa.example/mail/unfiled' });
    expect(messageProblems(m)).toEqual([]);
  });
});
