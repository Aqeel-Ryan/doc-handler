import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables, seedTenant } from '../../../tools/scripts/seed.ts';
import { chooseOption, decisionCounts, raiseCards, setAgentPrototype, waitingCards, getCard, caseTimeline } from '../src/index.ts';

const now = new Date('2026-11-10T08:00:00Z');
let db: Db;

async function tenantWithOwner(name: string) {
  const tenantId = randomUUID();
  await seedTenant(db, tenantId, `${name} ${tenantId.slice(0, 6)}`);
  const userId = await withTenant(db, tenantId, (tx) => createUser(tx, {
    email: `owner.${randomUUID().slice(0, 8)}@test.local`, displayName: 'Owner', role: 'owner', password: 'correct horse battery',
  }, 'system:test'));
  return { tenantId, userId };
}

async function shipment(tenantId: string, creator: string, opts: { retrospective?: boolean } = {}) {
  return withTenant(db, tenantId, async (tx) => {
    const s = (await tx.query(`INSERT INTO shipment (tenant_id, reference, is_retrospective) VALUES (app_current_tenant(), $1, $2) RETURNING id`,
      [`T-${randomUUID().slice(0, 8)}`, opts.retrospective ?? false])).rows[0].id as string;
    await tx.query(`INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'creator', 'system:test')`, [s, creator]);
    return s;
  });
}

async function addFinding(tenantId: string, shipmentId: string, role: string, path = 'cargo.gross_weight_kg') {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
     VALUES (app_current_tenant(), $1, 'R6.gross_weight', '1', $2, 'blocking', 'live', $3, $4, 'Gross weight does not match', 'Packing list shows 27,240.00 against 27,800.00 kg.', $5, $6)
     RETURNING id`,
    [shipmentId, randomUUID().replace(/-/g, '').padEnd(64, '0'), path, `packing_list:${randomUUID()}`, role, JSON.stringify([
      { role: 'subject', raw: '27,240.00', docType: 'packing_list' }, { role: 'agreeing', raw: '27,800.00 kg', docType: 'commercial_invoice' }])])).rows[0].id as string);
}

const contact = (tenantId: string, shipmentId: string, role: string, email: string) => withTenant(db, tenantId, (tx) => tx.query(
  `INSERT INTO shipment_contact (tenant_id, shipment_id, party_role, name, email, updated_by) VALUES (app_current_tenant(), $1, $2, 'Docs desk', $3, 'system:test')`,
  [shipmentId, role, email]));

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
});
afterAll(async () => db.end());

describe('agent prototype cards', () => {
  it('is off by default: no cards are raised or shown', async () => {
    const { tenantId, userId } = await tenantWithOwner('Off');
    const s = await shipment(tenantId, userId);
    await expect(raiseCards(db, tenantId, s, 'system:test', now)).rejects.toThrow(/off/);
    await expect(waitingCards(db, tenantId, userId, now)).rejects.toThrow(/off/);
  });

  it('raises one card per responsible party for the case owner, and running it again adds nothing', async () => {
    const { tenantId, userId } = await tenantWithOwner('Raise');
    await setAgentPrototype(db, tenantId, true, 'system:test');
    const s = await shipment(tenantId, userId);
    await addFinding(tenantId, s, 'shipper');
    await addFinding(tenantId, s, 'shipper', 'cargo.package_count');
    await addFinding(tenantId, s, 'forwarder');
    await contact(tenantId, s, 'shipper', 'docs@shipper.example');

    const first = await raiseCards(db, tenantId, s, 'system:test', now);
    expect(first.raised).toHaveLength(2);
    const again = await raiseCards(db, tenantId, s, 'system:test', now);
    expect(again).toMatchObject({ raised: [], withdrawn: [] });

    const w = await waitingCards(db, tenantId, userId, now);
    expect(w.cards.map((c) => c.subject_key).sort()).toEqual(['chase:shipper', 'fix:forwarder']);
    expect(w.cards.find((c) => c.subject_key === 'chase:shipper')!.evidence.finding_ids).toHaveLength(2);
  });

  it('a resolved problem withdraws its card; a changed draft replaces the card', async () => {
    const { tenantId, userId } = await tenantWithOwner('Withdraw');
    await setAgentPrototype(db, tenantId, true, 'system:test');
    const s = await shipment(tenantId, userId);
    const f = await addFinding(tenantId, s, 'shipper');
    await contact(tenantId, s, 'shipper', 'docs@shipper.example');
    const { raised: [id] } = await raiseCards(db, tenantId, s, 'system:test', now);

    await withTenant(db, tenantId, (tx) => tx.query(`UPDATE shipment_contact SET email = 'new@shipper.example' WHERE shipment_id = $1`, [s]));
    const changed = await raiseCards(db, tenantId, s, 'system:test', now);
    expect(changed.withdrawn).toEqual([id]);
    expect(changed.raised).toHaveLength(1);

    await withTenant(db, tenantId, (tx) => tx.query(`UPDATE finding SET state = 'resolved', closed_at = now() WHERE id = $1`, [f]));
    const gone = await raiseCards(db, tenantId, s, 'system:test', now);
    expect(gone.withdrawn).toEqual(changed.raised);
    expect((await waitingCards(db, tenantId, userId, now)).cards).toEqual([]);
  });

  it('a retrospective shipment never gets a case (SPEC §9)', async () => {
    const { tenantId, userId } = await tenantWithOwner('Retro');
    await setAgentPrototype(db, tenantId, true, 'system:test');
    const s = await shipment(tenantId, userId, { retrospective: true });
    await addFinding(tenantId, s, 'shipper');
    await expect(raiseCards(db, tenantId, s, 'system:test', now)).rejects.toThrow(/retrospective/);
  });

  it('Send from a chat never sends: it asks for the confirm page, and records nothing', async () => {
    const { tenantId, userId } = await tenantWithOwner('Chat');
    await setAgentPrototype(db, tenantId, true, 'system:test');
    const s = await shipment(tenantId, userId);
    await addFinding(tenantId, s, 'shipper');
    await contact(tenantId, s, 'shipper', 'docs@shipper.example');
    const { raised: [id] } = await raiseCards(db, tenantId, s, 'system:test', now);

    for (const via of ['whatsapp_sim', 'whatsapp'] as const) {
      expect((await chooseOption(db, tenantId, { decisionId: id!, optionId: 'send', userId, via, now })).next).toBe('confirm');
    }
    expect((await getCard(db, tenantId, id!, now)).status).toBe('open');

    // The confirm page must show the same draft the card was raised with.
    await expect(chooseOption(db, tenantId, { decisionId: id!, optionId: 'send', userId, via: 'web', contentHash: 'other', now })).rejects.toThrow(/changed/);
    const card = await getCard(db, tenantId, id!, now);
    const r = await chooseOption(db, tenantId, { decisionId: id!, optionId: 'send', userId, via: 'web', contentHash: card.content_hash, now });
    expect(r).toMatchObject({ status: 'chosen', next: 'none' }); // recorded; the send itself is wired in Slice 2
    expect((await getCard(db, tenantId, id!, now))).toMatchObject({ status: 'chosen', chosen_option: 'send', chosen_via: 'web' });
    await expect(chooseOption(db, tenantId, { decisionId: id!, optionId: 'call', userId, via: 'whatsapp_sim', now })).rejects.toThrow(/no longer open/);
    // a sent chase waits on others; no new card is raised while the problem is open
    expect((await waitingCards(db, tenantId, userId, now)).cards).toEqual([]);
    expect((await decisionCounts(db, tenantId, now)).waiting).toBe(1);

    const t = await caseTimeline(db, tenantId, s);
    expect(t.entries.map((e) => e.action)).toEqual(['agent.case_opened', 'agent.decision_raised', 'agent.decision_chosen']);
  });

  it('an expired card is raised again, never hidden', async () => {
    const { tenantId, userId } = await tenantWithOwner('Expired');
    await setAgentPrototype(db, tenantId, true, 'system:test');
    const s = await shipment(tenantId, userId);
    await addFinding(tenantId, s, 'forwarder');
    const { raised: [first] } = await raiseCards(db, tenantId, s, 'system:test', now);
    const later = new Date(now.getTime() + 73 * 3600_000);
    const w = await waitingCards(db, tenantId, userId, later);
    expect(w.cards).toHaveLength(1);
    expect(w.cards[0]!.id).not.toBe(first);
    expect((await getCard(db, tenantId, first!, later)).status).toBe('expired');
  });

  it('opening a page leaves the card; only closing the problem or "Not an error" (with a reason) takes it away', async () => {
    const { tenantId, userId } = await tenantWithOwner('Stay');
    await setAgentPrototype(db, tenantId, true, 'system:test');
    const s = await shipment(tenantId, userId);
    const f = await addFinding(tenantId, s, 'forwarder');
    const { raised: [id] } = await raiseCards(db, tenantId, s, 'system:test', now);
    expect((await chooseOption(db, tenantId, { decisionId: id!, optionId: 'upload', userId, via: 'whatsapp_sim', now })).next).toBe('open');
    expect((await getCard(db, tenantId, id!, now)).status).toBe('open');
    expect((await chooseOption(db, tenantId, { decisionId: id!, optionId: 'dismiss', userId, via: 'whatsapp_sim', now })).next).toBe('reason');
    await expect(chooseOption(db, tenantId, { decisionId: id!, optionId: 'dismiss', userId, via: 'web', reason: ' ', now })).rejects.toThrow(/say why/);
    const r = await chooseOption(db, tenantId, { decisionId: id!, optionId: 'dismiss', userId, via: 'web', reason: 'Pallets were re-counted at the CFS', now });
    expect(r).toMatchObject({ status: 'chosen', findingIds: [f] });
  });

  it('"I’ll call them" waits on others, then returns after 48 hours if the problem is still open', async () => {
    const { tenantId, userId } = await tenantWithOwner('Call');
    await setAgentPrototype(db, tenantId, true, 'system:test');
    const s = await shipment(tenantId, userId);
    await addFinding(tenantId, s, 'shipper');
    const { raised: [id] } = await raiseCards(db, tenantId, s, 'system:test', now);
    await chooseOption(db, tenantId, { decisionId: id!, optionId: 'call', userId, via: 'whatsapp_sim', now });
    expect((await waitingCards(db, tenantId, userId, now)).cards).toEqual([]);
    expect(await raiseCards(db, tenantId, s, 'system:test', now)).toMatchObject({ raised: [], withdrawn: [] });
    expect((await decisionCounts(db, tenantId, now)).waiting).toBe(1);
    const soon = new Date(now.getTime() + 47 * 3600_000);
    expect((await waitingCards(db, tenantId, userId, soon)).cards).toEqual([]);
    const after = new Date(now.getTime() + 49 * 3600_000);
    expect((await waitingCards(db, tenantId, userId, after)).cards.map((c) => c.subject_key)).toEqual(['chase:shipper']);
    expect((await decisionCounts(db, tenantId, after)).waiting).toBe(0);
  });

  it('another company never sees or chooses these cards', async () => {
    const a = await tenantWithOwner('A');
    const b = await tenantWithOwner('B');
    await setAgentPrototype(db, a.tenantId, true, 'system:test');
    await setAgentPrototype(db, b.tenantId, true, 'system:test');
    const s = await shipment(a.tenantId, a.userId);
    await addFinding(a.tenantId, s, 'forwarder');
    const { raised: [id] } = await raiseCards(db, a.tenantId, s, 'system:test', now);
    await expect(getCard(db, b.tenantId, id!, now)).rejects.toThrow(/not found/);
    await expect(chooseOption(db, b.tenantId, { decisionId: id!, optionId: 'call', userId: b.userId, via: 'whatsapp_sim', now })).rejects.toThrow(/not found/);
  });
});
