/**
 * Acceptance against Postgres for corrected documents (V-CORR1, V-CORR2, V-CORR3), on the correction cases in
 * fixtures/agent-cases/whatsapp: the preview read from the database, the card it gives, what an unaccepted correction
 * does to reconciliation, and what Accept does end to end with the real queue.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as access from '@marsa/access';
import * as channels from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import * as consistency from '@marsa/module-consistency';
import { decideReplacement, previewReplacement, reconcileShipment } from '@marsa/module-consistency';
import * as agent from '../src/index.ts';
import { applyCardEffect, validateCard, type Card } from '../src/index.ts';
import { seedCase, setupDb, type Seeded } from '../../../fixtures/agent-cases/whatsapp/seed.ts';

const kit = { access, channels, consistency, agent };
let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

const A = (s: Seeded) => s.companies[s.case.companies[0]!.key]!;
const rows = async (s: Seeded, sql: string, args: unknown[] = []) => withTenant(db, A(s).tenantId, async (tx) => (await tx.query(sql, args)).rows);
const ruleOf = async (s: Seeded, ids: string[]) => (await rows(s, `SELECT rule_id FROM finding WHERE id = ANY($1) ORDER BY rule_id`, [ids])).map((r) => r.rule_id as string);
const proposal = (s: Seeded, key = 'pl-v2') => A(s).corrections[key]!.proposalId!;
async function replaceCard(s: Seeded, key = 'pl-v2'): Promise<Card> {
  const { cards } = await agent.waitingCards(db, A(s).tenantId, A(s).users.owner!.id, s.now, 50);
  const c = cards.find((x) => x.subject_key === `replace:${proposal(s, key)}`);
  if (!c) throw new Error(`no replacement card; waiting: ${cards.map((x) => x.subject_key).join(', ')}`);
  return c;
}
const asNew = (c: Card) => ({ subjectKey: c.subject_key, question: c.question, options: c.options, recommended: c.recommended, evidence: c.evidence, contentHash: c.content_hash, expiresAt: c.expires_at });
/** The queue runs its jobs for real (InlineQueue + handleJob), as after an upload. */
function liveQueue(s: Seeded) {
  s.deps.queue.handler = async (job) => { s.deps.jobs.push(job.type); await consistency.handleJob(s.deps, job); };
}

describe('V-CORR1: previewReplacement reads the versions from the database', () => {
  it('1 change that fixes the gross weight: resolves the problem, not sensitive', async () => {
    const s = await seedCase(db, kit, 'correction-one-change');
    const p = await previewReplacement(s.deps, A(s).tenantId, proposal(s));
    expect(p.changes.map((c) => ({ path: c.path, before: c.before, after: c.after }))).toEqual([{ path: 'cargo.gross_weight_kg', before: expect.stringContaining('27,240'), after: expect.stringContaining('27,800') }]);
    expect(p).toMatchObject({ sensitive: false, stillOpen: [], targetDocumentId: A(s).shipments['MRS-4448']!.docs.pl!.documentId, incomingDocumentId: A(s).corrections['pl-v2']!.documentId });
    expect(await ruleOf(s, p.resolves)).toEqual(['R6.gross_weight']);
    expect(p.partyName).toBe('Ningbo Hardware'); // printed on the booking and the B/L (FIX-CORR2), never the contact's name
  });

  it('2 changes: both named, both problems resolved', async () => {
    const s = await seedCase(db, kit, 'correction-two-changes');
    const p = await previewReplacement(s.deps, A(s).tenantId, proposal(s));
    expect(p.changes.map((c) => c.path).sort()).toEqual(['cargo.gross_weight_kg', 'cargo.package_count']);
    expect(p.sensitive).toBe(false);
    expect(await ruleOf(s, p.resolves)).toEqual(['R2.package_count', 'R6.gross_weight']);
  });

  it('5 changes; a consignee change; a bank change; a correction that is still wrong', async () => {
    const five = await seedCase(db, kit, 'correction-five-changes');
    expect((await previewReplacement(five.deps, A(five).tenantId, proposal(five))).changes).toHaveLength(5);
    const cons = await seedCase(db, kit, 'correction-consignee');
    const pc = await previewReplacement(cons.deps, A(cons).tenantId, proposal(cons));
    expect([pc.changes.length, pc.sensitive]).toEqual([2, true]);
    const bank = await seedCase(db, kit, 'correction-bank');
    const pb = await previewReplacement(bank.deps, A(bank).tenantId, proposal(bank, 'ci-v2'));
    expect(pb.changes.map((c) => c.path)).toEqual(['finance.iban']);
    expect([pb.sensitive, pb.resolves]).toEqual([true, []]);
    const wrong = await seedCase(db, kit, 'correction-still-wrong');
    const pw = await previewReplacement(wrong.deps, A(wrong).tenantId, proposal(wrong));
    expect(pw.changes.map((c) => c.path)).toEqual(['dates.issue_date']);
    expect(pw.resolves).toEqual([]);
    expect(pw.stillOpen.map((x) => x.line).join(' ')).toMatch(/27,240.*27,800|27,800.*27,240/);
  });
});

describe('V-CORR2: the card a correction gets, and reconciliation before and after a decision', () => {
  it('Accept only for 1 or 2 non-sensitive changes that close a problem; every card passes validateCard', async () => {
    const want: Array<[string, string, string[]]> = [
      ['correction-one-change', 'pl-v2', ['Accept', 'Open document', 'Not now']],
      ['correction-two-changes', 'pl-v2', ['Accept', 'Open document', 'Not now']],
      ['correction-five-changes', 'pl-v2', ['Open document', 'Not now']],
      ['correction-consignee', 'pl-v2', ['Open document', 'Not now']],
      ['correction-bank', 'ci-v2', ['Open document', 'Not now']],
      ['correction-still-wrong', 'pl-v2', ['Check and send', 'I’ll call them', 'Open document']],
    ];
    for (const [id, key, buttons] of want) {
      const s = await seedCase(db, kit, id);
      const c = await replaceCard(s, key);
      expect(c.options.map((o) => o.label), id).toEqual(buttons);
      expect(validateCard(asNew(c)), id).toEqual([]);
      expect(c.question, id).toMatch(/^MRS-4448 · /);
      expect(c.question, id).not.toMatch(/QA00|SAMP 9999|48,600/);
      // FIX-CORR2: the party is named as the other documents print it, never by the shipment contact.
      expect(c.question, id).not.toMatch(/docs desk/i);
      if (id === 'correction-five-changes') expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware changes 5 values.\nOpen it on the web to check them.');
      if (id === 'correction-one-change') expect(c.question).toMatch(/^MRS-4448 · Corrected packing list from Ningbo Hardware: /);
      // printed "NINGBO HARDWARE", with a confirmed alias to the party "Ningbo Hardware"
      if (id === 'correction-two-changes') expect(c.question).toMatch(/^MRS-4448 · Corrected packing list from Ningbo Hardware: /);
    }
  });

  it('a read but unaccepted correction leaves the problem open; after Keep both it counts and the problem closes', async () => {
    const s = await seedCase(db, kit, 'correction-one-change');
    const T = A(s).tenantId;
    const ship = A(s).shipments['MRS-4448']!.id;
    const openR6 = async () => (await rows(s, `SELECT id FROM finding WHERE shipment_id = $1 AND rule_id = 'R6.gross_weight' AND state = 'open'`, [ship])).length;
    await reconcileShipment(s.deps, T, ship);
    expect(await openR6()).toBe(1);
    await decideReplacement(s.deps, T, proposal(s), 'keep_both', 'user:test');
    await reconcileShipment(s.deps, T, ship);
    expect(await openR6()).toBe(0);
  });
});

describe('V-CORR3: Accept', () => {
  it('replaces the document, the problem closes through reconcile (Resolved by v2), and no chase card is raised in between', async () => {
    const s = await seedCase(db, kit, 'correction-one-change');
    liveQueue(s);
    const T = A(s).tenantId, owner = A(s).users.owner!.id;
    const card = await replaceCard(s);
    const target = A(s).shipments['MRS-4448']!.docs.pl!.documentId;
    const t0 = (await rows(s, `SELECT now() AS t`))[0].t as Date;
    const accept = card.options.find((o) => o.kind === 'accept')!;
    const r = await agent.chooseOption(db, T, { decisionId: card.id, optionId: accept.id, userId: owner, via: 'whatsapp', now: s.now });
    const out = await applyCardEffect(s.deps, T, card, accept, r, { userId: owner, role: 'owner', scope: 'all', via: 'whatsapp', now: s.now });
    expect(out).toMatchObject({ effect: 'replaced', reply: 'MRS-4448: packing list replaced. Checking it again.', documentId: target, version: 2 });
    expect((await rows(s, `SELECT state FROM replacement_proposal WHERE id = $1`, [proposal(s)]))[0].state).toBe('replaced');
    expect((await rows(s, `SELECT version_no, replaced_at IS NOT NULL AS replaced FROM document_version WHERE document_id = $1 ORDER BY version_no`, [target])))
      .toEqual([{ version_no: 1, replaced: true }, { version_no: 2, replaced: false }]);
    expect(s.deps.jobs).toContain('reconcile');
    const r6 = (await rows(s, `SELECT state, state_note, state_changed_by, id FROM finding WHERE rule_id = 'R6.gross_weight'`))[0]!;
    expect(r6).toMatchObject({ state: 'resolved', state_note: 'Resolved by v2', state_changed_by: 'system:reconcile' });
    const closed = await rows(s, `SELECT data FROM audit_entry WHERE entity_id = $1 AND action = 'finding.resolved'`, [r6.id]);
    expect(closed.map((x) => x.data)).toEqual([{ reason: 'satisfied', by_version: 2 }]);
    const chasesAfter = await rows(s, `SELECT data FROM audit_entry WHERE action = 'agent.decision_raised' AND at >= $1`, [t0]);
    expect(chasesAfter.map((x) => x.data.subject)).not.toContain('chase:shipper');
    const { cards } = await agent.waitingCards(db, T, owner, s.now, 50);
    expect(cards.map((c) => c.subject_key)).not.toContain(card.subject_key);
    expect(cards.map((c) => c.subject_key)).not.toContain('chase:shipper');
  });

  it('a role that may not resolve problems is refused: nothing replaced, the card reopens (agent.decision_reopened)', async () => {
    const s = await seedCase(db, kit, 'correction-one-change');
    const T = A(s).tenantId;
    const viewerId = await withTenant(db, T, (tx) => access.createUser(tx, { email: `viewer.${T.slice(0, 8)}@wa-fixture.test`, displayName: 'Viewer Sample', role: 'viewer', password: 'synthetic fixture password' }, 'system:test'));
    const card = await replaceCard(s);
    const accept = card.options.find((o) => o.kind === 'accept')!;
    const r = await agent.chooseOption(db, T, { decisionId: card.id, optionId: accept.id, userId: viewerId, via: 'web', now: s.now });
    const out = await applyCardEffect(s.deps, T, card, accept, r, { userId: viewerId, role: 'viewer', scope: 'all', via: 'web', now: s.now });
    expect(out).toMatchObject({ effect: 'refused', card: 'reopened' });
    expect((await rows(s, `SELECT state FROM replacement_proposal WHERE id = $1`, [proposal(s)]))[0].state).toBe('proposed');
    expect((await agent.getCard(db, T, card.id, s.now)).status).toBe('open');
    expect((await rows(s, `SELECT data FROM audit_entry WHERE action = 'agent.decision_reopened' AND entity_id = $1`, [card.id]))).toHaveLength(1);
  });

  it('a person with the role who cannot see the shipment is refused, and nothing is replaced', async () => {
    const s = await seedCase(db, kit, 'correction-one-change');
    const T = A(s).tenantId;
    const docs = await withTenant(db, T, (tx) => access.createUser(tx, { email: `docs.${T.slice(0, 8)}@wa-fixture.test`, displayName: 'Assigned Sample', role: 'documentation', password: 'synthetic fixture password', scope: 'assigned' }, 'system:test'));
    const card = await replaceCard(s);
    const accept = card.options.find((o) => o.kind === 'accept')!;
    const r = await agent.chooseOption(db, T, { decisionId: card.id, optionId: accept.id, userId: docs, via: 'web', now: s.now });
    const out = await applyCardEffect(s.deps, T, card, accept, r, { userId: docs, role: 'documentation', scope: 'assigned', via: 'web', now: s.now });
    expect(out).toMatchObject({ effect: 'refused', card: 'reopened' });
    expect((await rows(s, `SELECT state FROM replacement_proposal WHERE id = $1`, [proposal(s)]))[0].state).toBe('proposed');
    expect((await rows(s, `SELECT count(*)::int AS n FROM document_version WHERE document_id = $1`, [A(s).shipments['MRS-4448']!.docs.pl!.documentId]))[0].n).toBe(1);
  });

  it('a correction already decided on the web: the card is withdrawn (agent.decision_withdrawn), nothing replaced here', async () => {
    const s = await seedCase(db, kit, 'correction-one-change');
    const T = A(s).tenantId, owner = A(s).users.owner!.id;
    const card = await replaceCard(s);
    await decideReplacement(s.deps, T, proposal(s), 'keep_both', 'user:colleague');
    const accept = card.options.find((o) => o.kind === 'accept')!;
    const r = await agent.chooseOption(db, T, { decisionId: card.id, optionId: accept.id, userId: owner, via: 'whatsapp', now: s.now });
    const out = await applyCardEffect(s.deps, T, card, accept, r, { userId: owner, role: 'owner', scope: 'all', via: 'whatsapp', now: s.now });
    expect(out.effect).toBe('already_decided');
    expect((await agent.getCard(db, T, card.id, s.now)).status).toBe('withdrawn');
    expect((await rows(s, `SELECT 1 FROM audit_entry WHERE action = 'agent.decision_withdrawn' AND entity_id = $1`, [card.id]))).toHaveLength(1);
    expect((await rows(s, `SELECT state FROM replacement_proposal WHERE id = $1`, [proposal(s)]))[0].state).toBe('kept_both');
  });
});
