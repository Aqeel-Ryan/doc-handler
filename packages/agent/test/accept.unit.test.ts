import { describe, expect, it } from 'vitest';
import { messageProblems } from '@marsa/channels';
import type { Deps } from '@marsa/module-consistency';
import type { CardOption } from '../src/cards.ts';
import { applyChoice, cardMessage, replyFor, type ChoicePorts } from '../src/chat.ts';
import { AgentError, type Card } from '../src/cockpit.ts';
import { acceptRefusal, type EffectPorts } from '../src/effects.ts';

// CHAT6: Accept from the chat replaces the document through corrections' effect, once; Not now leaves it on the web.

const TENANT = '99999999-9999-4999-8999-999999999999';
const USER = '88888888-8888-4888-8888-888888888888';
const now = new Date('2026-11-16T10:00:00Z');
const deps = {} as Deps;

const accept: CardOption = { id: 'accept', label: 'Accept', kind: 'accept' };
const open: CardOption = { id: 'open', label: 'Open document', kind: 'open', href: '/documents/doc-new' };
const later: CardOption = { id: 'later', label: 'Not now', kind: 'record' };

const card = (over: Partial<Card> = {}): Card => ({
  id: '77777777-7777-4777-8777-777777777777', shipment_id: '66666666-6666-4666-8666-666666666666', shipment_reference: 'MRS-4448',
  subject_key: 'replace:p1', question: 'MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg.',
  options: [accept, open, later], recommended: 'accept', evidence: { proposal_id: 'p1' }, content_hash: null,
  status: 'open', chosen_option: null, chosen_by: null, chosen_by_name: null, chosen_via: null, chosen_at: null,
  expires_at: now, created_at: now, deadline_at: null, rank: 0, ...over,
} as Card);

/** A fake database: a card is recorded once (as chooseOption's row lock does), and every port call is logged in order. */
function fakes(opts: { role?: 'staff' | 'viewer' | null; proposal?: { state: string; docType: string | null } | null } = {}) {
  const calls: string[] = [];
  const chosen = new Set<string>();
  const effects: EffectPorts = {
    proposalFor: async (_d, _t, who, id) => { calls.push(`proposalFor:${id}:${who.scope}`); return opts.proposal === undefined ? { state: 'proposed', docType: 'packing_list' } : opts.proposal; },
    decide: async (_d, _t, id) => { calls.push(`decide:${id}`); return { replaced: true, documentId: 'doc-new', version: 2 }; },
    raise: async (_d, _t, shipmentId) => { calls.push(`raise:${shipmentId}`); },
    undo: async (_d, _t, id, to) => { calls.push(`undo:${to}`); chosen.delete(id); },
  };
  const ports: ChoicePorts = {
    choose: (async (_db, _t, input) => {
      calls.push(`choose:${input.optionId}`);
      if (chosen.has(input.decisionId)) throw new AgentError('closed', 'this card is no longer open');
      chosen.add(input.decisionId);
      const option = card().options.find((o) => o.id === input.optionId)!;
      return { status: 'chosen' as const, option, next: 'none' as const, findingIds: [], reading: null };
    }) as ChoicePorts['choose'],
    person: async () => { calls.push('person'); return opts.role === null ? null : { role: opts.role ?? 'staff', scope: 'assigned' }; },
    effects,
    raise: async () => { calls.push('cards-raised'); },
    markFalsePositive: async () => { calls.push('false-positive'); },
    reviewField: async () => { calls.push('review'); },
  documentVisible: async () => true,
    setType: async () => {},
    undo: async () => {},
  };
  return { calls, ports };
}

const choose = (ports: ChoicePorts, optionId: string, c = card()) =>
  applyChoice(deps, TENANT, c, { optionId, userId: USER, via: 'whatsapp', actor: `user:${USER}`, now }, ports);

describe('Accept from the chat', () => {
  it('replaces the document through the effect, in order, and says so', async () => {
    const { calls, ports } = fakes();
    const r = await choose(ports, 'accept');
    expect(calls).toEqual(['choose:accept', 'person', 'proposalFor:p1:assigned', 'decide:p1', `raise:${card().shipment_id}`]);
    expect(r.effect).toEqual({ effect: 'replaced', reply: 'MRS-4448: packing list replaced. Checking it again.', documentId: 'doc-new', version: 2 });
    expect(replyFor(card(), accept, r, 'https://marsa.example')).toBe('MRS-4448: packing list replaced. Checking it again.');
  });

  it('a double tap or a retried webhook runs the effect at most once', async () => {
    const { calls, ports } = fakes();
    await choose(ports, 'accept');
    await expect(choose(ports, 'accept')).rejects.toMatchObject({ code: 'closed' });
    expect(calls.filter((c) => c.startsWith('decide'))).toEqual(['decide:p1']);
    expect(calls.filter((c) => c.startsWith('raise'))).toHaveLength(1);
  });

  it('a role that may not resolve problems is refused before anything is recorded (the chat checks first)', () => {
    expect(acceptRefusal(card(), { userId: USER, role: 'viewer' }, TENANT))
      .toBe('MRS-4448: your role does not allow accepting a corrected document. The card stays open for someone who can.');
    expect(acceptRefusal(card(), { userId: USER, role: 'staff' }, TENANT)).toBeNull();
  });

  it('the role comes from the person’s own row: a viewer gets nothing replaced and the card reopens', async () => {
    const { calls, ports } = fakes({ role: 'viewer' });
    const r = await choose(ports, 'accept');
    expect(calls).toEqual(['choose:accept', 'person', 'undo:open']);
    expect(r.effect).toMatchObject({ effect: 'refused', card: 'reopened' });
    expect(replyFor(card(), accept, r, 'https://marsa.example')).toMatch(/^MRS-4448: your role does not allow/);
  });

  it('a person no longer active is refused the same way', async () => {
    const { calls, ports } = fakes({ role: null });
    expect((await choose(ports, 'accept')).effect).toMatchObject({ effect: 'refused' });
    expect(calls).not.toContain('decide:p1');
  });

  it('a corrected document already decided elsewhere: nothing replaced, its own line', async () => {
    const { calls, ports } = fakes({ proposal: { state: 'replaced', docType: 'packing_list' } });
    const r = await choose(ports, 'accept');
    expect(calls).toEqual(['choose:accept', 'person', 'proposalFor:p1:assigned', 'undo:withdrawn']);
    expect(replyFor(card(), accept, r, 'https://marsa.example')).toBe('MRS-4448: the corrected packing list was already decided elsewhere. Nothing was replaced here.');
  });

  it('a shipment the person may not see: nothing replaced, the card stays open', async () => {
    const { calls, ports } = fakes({ proposal: null });
    const r = await choose(ports, 'accept');
    expect(calls).toEqual(['choose:accept', 'person', 'proposalFor:p1:assigned', 'undo:open']);
    expect(replyFor(card(), accept, r, 'https://marsa.example')).toBe('MRS-4448: this shipment is not open to you. The card stays open for someone who can see it.');
  });
});

describe('Not now and the other choices', () => {
  it('Not now on a corrected document leaves it on the web, not the call-back line', async () => {
    const { calls, ports } = fakes();
    const r = await choose(ports, 'later');
    expect(calls).toEqual(['choose:later', 'person']);
    expect(r.effect).toEqual({ effect: 'none' });
    expect(replyFor(card(), later, r, 'https://marsa.example')).toBe('MRS-4448: left for later. The corrected document stays on the web.');
  });

  it('"I’ll call them" on a chase card keeps its call-back line', () => {
    const call: CardOption = { id: 'call', label: 'I’ll call them', kind: 'record' };
    const chase = card({ evidence: { finding_ids: ['f1'] }, options: [call, open] });
    expect(replyFor(chase, call, { status: 'chosen', next: 'none', effect: { effect: 'none' } }, 'https://marsa.example'))
      .toBe('MRS-4448: waiting on them. This comes back in 48 hours if it is still open.');
  });
});

describe('the reading-check picture rides on the card message', () => {
  it('with an image in its evidence', () => {
    const m = cardMessage(card({ evidence: { image: { objectKey: `tenants/${TENANT}/crops/c1.png`, mimeType: 'image/png' } } }));
    expect(m.type === 'card' && m.image).toEqual({ objectKey: `tenants/${TENANT}/crops/c1.png`, mimeType: 'image/png' });
    expect(messageProblems(m)).toEqual([]);
  });

  it('without one, no image', () => {
    const m = cardMessage(card());
    expect(m.type === 'card' && 'image' in m).toBe(false);
  });
});
