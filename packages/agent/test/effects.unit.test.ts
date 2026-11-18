import { describe, expect, it } from 'vitest';
import { ReplacementError, type Deps } from '@marsa/module-consistency';
import type { Card } from '../src/cockpit.ts';
import { heldForRecheck, RECHECK_HOLD_MINUTES } from '../src/cockpit.ts';
import { wordingProblems, type CardOption } from '../src/cards.ts';
import { acceptReply, acceptRefusal, applyCardEffect, laterReply, type EffectContext, type EffectPorts } from '../src/effects.ts';

const T = '00000000-0000-4000-8000-000000000001';
const now = new Date('2026-11-16T08:00:00Z');
const deps = {} as Deps;
const ACCEPT: CardOption = { id: 'accept', label: 'Accept', kind: 'accept' };
const LATER: CardOption = { id: 'later', label: 'Not now', kind: 'record' };

const card = (over: Partial<Card> = {}): Card => ({
  id: 'dec-1', shipment_id: 's-4448', shipment_reference: 'MRS-4448', subject_key: 'replace:prop-1',
  question: 'MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg.\nAccepting it closes the problem.',
  options: [ACCEPT, { id: 'open', label: 'Open document', kind: 'open', href: '/review/doc-new' }, LATER], recommended: 'accept',
  evidence: { proposal_id: 'prop-1', finding_ids: ['fd-weight'], document_ids: ['doc-new', 'doc-v1'] },
  content_hash: null, status: 'chosen', chosen_option: 'accept', chosen_by: 'u-1', chosen_by_name: 'Aisha', chosen_via: 'whatsapp_sim',
  chosen_at: now, expires_at: now, created_at: now, deadline_at: null, rank: 0, ...over,
});
const ctx = (over: Partial<EffectContext> = {}): EffectContext => ({ userId: 'u-1', role: 'documentation', scope: 'all', via: 'whatsapp_sim', now, ...over });

/** Ports that record every call, in order. */
function fakePorts(over: Partial<{ proposal: { state: string; docType: string | null } | null; decide: () => Promise<{ replaced: boolean; documentId?: string; version?: number }> }> = {}) {
  const calls: string[] = [];
  const undos: Array<{ to: string; reason: string }> = [];
  const ports: EffectPorts = {
    proposalFor: async (_d, _t, who) => { calls.push(`see:${who.userId}:${who.scope}`); return over.proposal === undefined ? { state: 'proposed', docType: 'packing_list' } : over.proposal; },
    decide: async (_d, _t, id, actor) => { calls.push(`decide:${id}:${actor}`); return over.decide ? over.decide() : { replaced: true, documentId: 'doc-v1', version: 2 }; },
    raise: async (_d, _t, shipmentId) => { calls.push(`raise:${shipmentId}`); },
    undo: async (_d, _t, id, to, _a, reason) => { calls.push(`undo:${id}:${to}`); undos.push({ to, reason }); },
  };
  return { ports, calls, undos };
}

describe('Accept from the chat', () => {
  it('with finding.resolve and the shipment visible: replaces, then raises the cards again, in that order', async () => {
    const f = fakePorts();
    const out = await applyCardEffect(deps, T, card(), ACCEPT, { status: 'chosen' }, ctx(), f.ports);
    expect(f.calls).toEqual(['see:u-1:all', 'decide:prop-1:user:u-1', 'raise:s-4448']);
    expect(out).toEqual({ effect: 'replaced', reply: 'MRS-4448: packing list replaced. Checking it again.', documentId: 'doc-v1', version: 2 });
    expect(wordingProblems((out as { reply: string }).reply)).toEqual([]);
  });

  it('a role without finding.resolve: refused, the card reopened and audited, nothing replaced', async () => {
    const f = fakePorts();
    const out = await applyCardEffect(deps, T, card(), ACCEPT, { status: 'chosen' }, ctx({ role: 'finance' }), f.ports);
    expect(f.calls).toEqual(['undo:dec-1:open']);
    expect(f.undos[0]!.reason).toMatch(/finding\.resolve/);
    expect(out).toMatchObject({ effect: 'refused', card: 'reopened' });
    expect((out as { reply: string }).reply.startsWith('MRS-4448: ')).toBe(true);
    expect(wordingProblems((out as { reply: string }).reply)).toEqual([]);
  });

  it('the role allows it but the person cannot see the shipment: refused, reopened, decide never called', async () => {
    const f = fakePorts({ proposal: null });
    const out = await applyCardEffect(deps, T, card(), ACCEPT, { status: 'chosen' }, ctx({ scope: 'assigned' }), f.ports);
    expect(f.calls).toEqual(['see:u-1:assigned', 'undo:dec-1:open']);
    expect(f.calls.some((c) => c.startsWith('decide'))).toBe(false);
    expect(out).toMatchObject({ effect: 'refused', card: 'reopened' });
    expect(f.undos[0]!.reason).toMatch(/not visible/);
    expect(wordingProblems((out as { reply: string }).reply)).toEqual([]);
  });

  it('already decided on the web before the tap: the card is withdrawn, nothing replaced', async () => {
    const f = fakePorts({ proposal: { state: 'kept_both', docType: 'packing_list' } });
    const out = await applyCardEffect(deps, T, card(), ACCEPT, { status: 'chosen' }, ctx(), f.ports);
    expect(f.calls).toEqual(['see:u-1:all', 'undo:dec-1:withdrawn']);
    expect(out).toEqual({ effect: 'already_decided', reply: 'MRS-4448: the corrected packing list was already decided elsewhere. Nothing was replaced here.' });
    expect(wordingProblems((out as { reply: string }).reply)).toEqual([]);
  });

  it('decided on the web between the check and the replacement (ReplacementError): withdrawn, no cards raised', async () => {
    const f = fakePorts({ decide: async () => { throw new ReplacementError('this was already answered'); } });
    const out = await applyCardEffect(deps, T, card(), ACCEPT, { status: 'chosen' }, ctx(), f.ports);
    expect(f.calls).toEqual(['see:u-1:all', 'decide:prop-1:user:u-1', 'undo:dec-1:withdrawn']);
    expect(out.effect).toBe('already_decided');
  });

  it('any other failure reopens the card and the error goes up', async () => {
    const f = fakePorts({ decide: async () => { throw new Error('connection reset'); } });
    await expect(applyCardEffect(deps, T, card(), ACCEPT, { status: 'chosen' }, ctx(), f.ports)).rejects.toThrow('connection reset');
    expect(f.calls).toEqual(['see:u-1:all', 'decide:prop-1:user:u-1', 'undo:dec-1:open']);
  });

  it('a card that names no corrected document: withdrawn, nothing replaced', async () => {
    const f = fakePorts();
    const out = await applyCardEffect(deps, T, card({ evidence: { finding_ids: ['fd-weight'] } }), ACCEPT, { status: 'chosen' }, ctx(), f.ports);
    expect(f.calls).toEqual(['undo:dec-1:withdrawn']);
    expect(out).toMatchObject({ effect: 'refused', card: 'withdrawn' });
  });

  it('a choice that was not recorded (status open), and record options, have no effect', async () => {
    const f = fakePorts();
    expect(await applyCardEffect(deps, T, card(), ACCEPT, { status: 'open' }, ctx(), f.ports)).toEqual({ effect: 'none' });
    expect(await applyCardEffect(deps, T, card(), LATER, { status: 'chosen' }, ctx(), f.ports)).toEqual({ effect: 'none' });
    expect(f.calls).toEqual([]);
  });
});

describe('reply lines for chat', () => {
  it('pass the wording rules, reference first', () => {
    const c = card();
    for (const line of [acceptReply(c, 'packing_list'), laterReply(c), acceptRefusal(c, { userId: 'u', role: 'viewer' }, T)!]) {
      expect(line.startsWith('MRS-4448: ')).toBe(true);
      expect(wordingProblems(line), line).toEqual([]);
    }
    expect(acceptRefusal(c, { userId: 'u', role: 'manager' }, T)).toBeNull();
  });
});

describe('the problem leaves only after reconciliation (heldForRecheck)', () => {
  const at = (min: number) => new Date(now.getTime() + min * 60_000);
  const replaced = [{ findingId: 'fd-weight', replacedAt: at(-2) }];

  it('replaced after the last reconcile: held, so no chase card is raised for it meanwhile', () => {
    expect([...heldForRecheck(replaced, at(-10), now)]).toEqual(['fd-weight']);
    expect([...heldForRecheck(replaced, null, now)]).toEqual(['fd-weight']);
  });

  it('released by the next reconcile', () => {
    expect([...heldForRecheck(replaced, at(-1), now)]).toEqual([]);
  });

  it(`released after ${RECHECK_HOLD_MINUTES} minutes even if no reconcile ran (a stalled worker)`, () => {
    expect([...heldForRecheck(replaced, at(-60), at(RECHECK_HOLD_MINUTES - 3))]).toEqual(['fd-weight']);
    expect([...heldForRecheck(replaced, at(-60), at(RECHECK_HOLD_MINUTES - 2))]).toEqual([]);
  });

  it('only the problems on the replaced document are held', () => {
    const held = heldForRecheck([...replaced, { findingId: 'fd-old', replacedAt: at(-120) }], at(-10), now);
    expect([...held]).toEqual(['fd-weight']);
  });
});
