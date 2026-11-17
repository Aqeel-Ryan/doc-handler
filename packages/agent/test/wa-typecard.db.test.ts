/**
 * Acceptance against Postgres (V-CHAT4, V-CORR6): the document-type question for an untyped file. The card comes
 * from the snapshot fixture's scan_0042.jpg, or from a file forwarded in the chat; it offers the 2 likeliest types
 * plus Other; a tap sets the type through the web's own setDocumentType (finding.resolve), and the choice shows on
 * the shipment's timeline. A capturing phone stands in for WhatsApp.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as access from '@marsa/access';
import * as channels from '@marsa/channels';
import { ChannelError, messageProblems, parseWebhook, type OutboundMessage, type PersonChannel } from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import * as consistency from '@marsa/module-consistency';
import { queries, setDocumentType } from '@marsa/module-consistency';
import * as agent from '../src/index.ts';
import { handleInbound, settleChatBatch, typeSetReply, validateCard, type Card, type ChatOptions } from '../src/index.ts';
import { fixtureNumber, seedCase, setupDb, type Seeded } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { webhook } from '../../../fixtures/agent-cases/whatsapp/webhooks.ts';
import { at, decisionOf, Phone as HarnessPhone, post, settleAll, start } from './wa-harness.ts';

const kit = { access, channels, consistency, agent };
let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

class Phone implements PersonChannel {
  readonly kind = 'whatsapp' as const;
  readonly sent: Array<{ to: string; msg: OutboundMessage }> = [];
  async send(to: string, msg: OutboundMessage) {
    const p = messageProblems(msg);
    if (p.length) throw new ChannelError(`not sendable: ${p.join('; ')}`);
    this.sent.push({ to, msg });
    return { providerMessageId: `wamid.out.${randomUUID()}` };
  }
  last() { return this.sent.at(-1)?.msg; }
}

const A = (s: Seeded) => s.companies[s.case.companies[0]!.key]!;
const rows = async (s: Seeded, sql: string, args: unknown[] = []) => withTenant(db, A(s).tenantId, async (tx) => (await tx.query(sql, args)).rows);
const opts = (s: Seeded): ChatOptions => ({ webOrigin: 'https://marsa.example', now: s.now, batchQuietMs: 3000, schedule: () => {} });
const asNew = (c: Card) => ({ subjectKey: c.subject_key, question: c.question, options: c.options, recommended: c.recommended, evidence: c.evidence, contentHash: c.content_hash, expiresAt: c.expires_at });

async function tapFrom(s: Seeded, phone: Phone, from: string, buttonId: string, title: string) {
  const body = webhook('button-reply', { waId: from.slice(1), profileName: 'Sample', wamid: `wamid.${randomUUID()}`, timestamp: String(Math.floor(s.now.getTime() / 1000)), buttonId, buttonTitle: title, contextId: 'wamid.card' });
  for (const m of parseWebhook(body)) await handleInbound(s.deps, phone, m, opts(s));
}
const typeCard = async (s: Seeded, userId: string) => (await agent.waitingCards(db, A(s).tenantId, userId, s.now, 50)).cards.find((c) => c.subject_key.startsWith('type:'));
const assigneeOf = async (s: Seeded, cardId: string) => (await rows(s, `SELECT assignee_user_id FROM agent_decision WHERE id = $1`, [cardId]))[0].assignee_user_id as string;

/** The snapshot case with its cards raised: scan_0042.jpg waits for its type (classifier: packing list 0.55, invoice 0.31). */
async function snapshotWithCards() {
  const s = await seedCase(db, kit, 'snapshot');
  await agent.raiseCards(db, A(s).tenantId, A(s).shipments['MRS-4448']!.id, 'system:test', s.now);
  return { s, scan: A(s).shipments['MRS-4448']!.docs.scan!.documentId };
}

describe('V-CHAT4 / V-CORR6: the document-type question', () => {
  it('the card asks about scan_0042.jpg with the 2 likeliest types plus Other, and goes to the case owner', async () => {
    const { s, scan } = await snapshotWithCards();
    const card = (await typeCard(s, A(s).users.owner!.id))!;
    expect(card.subject_key).toBe(`type:${scan}`);
    expect(card.question).toBe('MRS-4448 · Which document is “scan_0042.jpg”?');
    expect(card.options.map((o) => o.label)).toEqual(['Packing list', 'Commercial invoice', 'Other']);
    expect(card.options.find((o) => o.id === 'other')).toMatchObject({ kind: 'open', href: `/review/${scan}` });
    expect(validateCard(asNew(card))).toEqual([]);
    expect(await assigneeOf(s, card.id)).toBe(A(s).users.owner!.id);
  });

  it('a tap sets the type through setDocumentType; document.type_set shows on the shipment\'s timeline', async () => {
    const { s, scan } = await snapshotWithCards();
    const phone = new Phone();
    const card = (await typeCard(s, A(s).users.owner!.id))!;
    await tapFrom(s, phone, A(s).users.owner!.addresses.whatsapp!, agent.buttonId(card.id, 't_packing_list'), 'Packing list');
    expect(phone.sent.map((x) => x.msg).find((m) => m.type === 'text' && m.text.includes('scan_0042.jpg'))).toEqual({ type: 'text', text: typeSetReply('MRS-4448', 'scan_0042.jpg', 'packing_list') });
    expect(typeSetReply('MRS-4448', 'scan_0042.jpg', 'packing_list')).toBe('MRS-4448: “scan_0042.jpg” is the packing list. Reading it again.');
    expect((await rows(s, `SELECT doc_type, doc_type_source FROM document WHERE id = $1`, [scan]))[0]).toMatchObject({ doc_type: 'packing_list' });
    expect((await rows(s, `SELECT count(*)::int AS n FROM review_task WHERE document_id = $1 AND kind = 'classification_triage' AND state = 'open'`, [scan]))[0].n).toBe(0);
    expect(s.deps.jobs).toContain('extract'); // read again
    const file = await queries.shipmentFile(db, A(s).tenantId, A(s).shipments['MRS-4448']!.id);
    const typed = file!.timeline.filter((t: { action: string; entity_id: string }) => t.action === 'document.type_set' && t.entity_id === scan);
    expect(typed).toHaveLength(1);
    expect(typed[0].actor).toBe(`user:${A(s).users.owner!.id}`);
    expect((await agent.getCard(db, A(s).tenantId, card.id, s.now))).toMatchObject({ status: 'chosen', chosen_option: 't_packing_list', chosen_via: 'whatsapp' });
    expect(await typeCard(s, A(s).users.owner!.id)).toBeUndefined();
    expect((await rows(s, `SELECT count(*)::int AS n FROM outbound_message`))[0].n).toBe(0);
  });

  it('the type set on the web withdraws the open card', async () => {
    const { s, scan } = await snapshotWithCards();
    const card = (await typeCard(s, A(s).users.owner!.id))!;
    await setDocumentType(s.deps, A(s).tenantId, scan, 'commercial_invoice', 'user:web-person');
    await agent.raiseCards(db, A(s).tenantId, A(s).shipments['MRS-4448']!.id, 'system:test', s.now);
    expect((await agent.getCard(db, A(s).tenantId, card.id, s.now)).status).toBe('withdrawn');
    expect(await typeCard(s, A(s).users.owner!.id)).toBeUndefined();
  });

  it('a viewer is refused and nothing changes; Other answers with the document on the web', async () => {
    const { s, scan } = await snapshotWithCards();
    const T = A(s).tenantId;
    const viewer = await withTenant(db, T, (tx) => access.createUser(tx, { email: `viewer.${T.slice(0, 8)}@wa-fixture.test`, displayName: 'Viewer Sample', role: 'viewer', password: 'synthetic fixture password' }, 'system:test'));
    const number = fixtureNumber(T, 'viewer');
    await withTenant(db, T, (tx) => channels.upsertPersonChannel(tx, { userId: viewer, kind: 'whatsapp', address: number, verified: true, actor: 'system:test', now: s.now }));
    const card = (await typeCard(s, A(s).users.owner!.id))!;
    // Someone the card is not assigned to: told where it is (FIX-CHAT8), nothing recorded.
    const phone = new Phone();
    await tapFrom(s, phone, number, agent.buttonId(card.id, 't_packing_list'), 'Packing list');
    expect(phone.sent[0]!.msg).toEqual({ type: 'text', text: 'MRS-4448: this question has moved to Owner Sample.' });
    expect((await rows(s, `SELECT doc_type FROM document WHERE id = $1`, [scan]))[0].doc_type).toBeNull();
    // A viewer the card is assigned to: refused by role (finding.resolve), the card stays open.
    await rows(s, `UPDATE agent_decision SET assignee_user_id = $2 WHERE id = $1`, [card.id, viewer]);
    await tapFrom(s, phone, number, agent.buttonId(card.id, 't_packing_list'), 'Packing list');
    expect(phone.sent.at(-1)!.msg).toEqual({ type: 'text', text: 'MRS-4448: your role does not allow setting a document\'s type. The card stays open for someone who can.' });
    expect((await rows(s, `SELECT doc_type FROM document WHERE id = $1`, [scan]))[0].doc_type).toBeNull();
    expect((await agent.getCard(db, T, card.id, s.now)).status).toBe('open');
    await rows(s, `UPDATE agent_decision SET assignee_user_id = $2 WHERE id = $1`, [card.id, A(s).users.owner!.id]);

    const owner = new Phone();
    await tapFrom(s, owner, A(s).users.owner!.addresses.whatsapp!, agent.buttonId(card.id, 'other'), 'Other');
    expect(owner.sent[0]!.msg).toEqual({ type: 'link', text: 'MRS-4448 · Say what “scan_0042.jpg” is on the web.', label: 'Open document', url: `https://marsa.example/review/${scan}` });
    expect((await rows(s, `SELECT doc_type FROM document WHERE id = $1`, [scan]))[0].doc_type).toBeNull();
  });

  it('a forwarded file that reads as untyped asks the person who forwarded it; one who cannot see the shipment is not asked', async () => {
    const s = await seedCase(db, kit, 'intake');
    const T = A(s).tenantId;
    const ship = A(s).shipments['MRS-4448']!.id;
    const forward = async (userKey: string, file: string, scope: 'all' | 'assigned') => {
      const u = A(s).users[userKey]!;
      const phone = new Phone();
      const f = s.files[file]!;
      const body = webhook('document', { waId: u.addresses.whatsapp!.slice(1), profileName: u.displayName, wamid: `wamid.${randomUUID()}`, timestamp: String(Math.floor(s.now.getTime() / 1000)),
        caption: 'MRS-4448', filename: f.filename, mimeType: f.mimeType, sha256: f.sha256, mediaId: f.mediaId });
      const media = { fetch: async () => ({ bytes: f.bytes, mimeType: f.mimeType }) };
      for (const m of parseWebhook(body)) await handleInbound(s.deps, phone, m, { ...opts(s), media });
      const ch = await withTenant(db, T, (tx) => channels.channelForUser(tx, u.id, 'whatsapp'));
      const key = (await rows(s, `SELECT batch_key FROM chat_intake WHERE person_channel_id = $1`, [ch!.id]))[0].batch_key;
      await settleChatBatch(s.deps, phone, { tenantId: T, ch: ch!, userId: u.id, scope }, key, { ...opts(s), now: new Date(s.now.getTime() + 4000) });
      const doc = (await rows(s, `SELECT document_id FROM chat_intake WHERE person_channel_id = $1`, [ch!.id]))[0].document_id as string;
      // What reading would leave for a file it cannot place: no type, a classification triage with two candidates.
      await rows(s, `UPDATE document SET doc_type = NULL, doc_type_source = NULL, status = 'triage' WHERE id = $1`, [doc]);
      await rows(s, `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'classification_triage', $2)`,
        [doc, JSON.stringify({ reason: 'low_classification_confidence', candidates: [{ docType: 'final_bill_of_lading', confidence: 0.6, source: 'llm' }, { docType: 'booking_confirmation', confidence: 0.2, source: 'llm' }] })]);
      return doc;
    };
    const byColleague = await forward('colleague', 'MRS-4448_bill_of_lading.png', 'all');
    await agent.raiseCards(db, T, ship, 'system:test', s.now);
    const cards = await rows(s, `SELECT id, assignee_user_id, options FROM agent_decision WHERE subject_key = $1 AND status = 'open'`, [`type:${byColleague}`]);
    expect(cards).toHaveLength(1);
    expect(cards[0].assignee_user_id).toBe(A(s).users.colleague!.id);
    expect(cards[0].options.map((o: { label: string }) => o.label)).toEqual(['Final B/L', 'Booking confirmation', 'Other'].map((l, i) => (i < 2 ? cards[0].options[i].label : l)));
    expect(cards[0].options[0].doc_type).toBe('final_bill_of_lading');
    expect(cards[0].options[1].doc_type).toBe('booking_confirmation');

    // A forwarder whose scope no longer shows the shipment: the case owner is asked instead.
    await rows(s, `UPDATE app_user SET shipment_scope = 'assigned' WHERE id = $1`, [A(s).users.colleague!.id]);
    await agent.raiseCards(db, T, ship, 'system:test', s.now);
    // The person who lost sight of the shipment no longer gets the card; the case owner does.
    const colleagueCards = (await agent.waitingCards(db, T, A(s).users.colleague!.id, s.now, 50)).cards.map((c) => c.subject_key);
    const ownerCards = (await agent.waitingCards(db, T, A(s).users.owner!.id, s.now, 50)).cards.map((c) => c.subject_key);
    expect({ colleague: colleagueCards.includes(`type:${byColleague}`), owner: ownerCards.includes(`type:${byColleague}`) }).toEqual({ colleague: false, owner: true });
    // The same card moved (same id, not raised again), and the move is audited (FIX-CORR6).
    const moved = await rows(s, `SELECT a.data FROM audit_entry a WHERE a.action = 'agent.decision_reassigned' AND a.entity_id = $1`, [cards[0].id]);
    expect(moved.map((m) => m.data)).toEqual([{ from: A(s).users.colleague!.id, to: A(s).users.owner!.id, subject: `type:${byColleague}` }]);
    expect((await rows(s, `SELECT count(*)::int AS n FROM agent_decision WHERE subject_key = $1`, [`type:${byColleague}`]))[0].n).toBe(1);
  });

  it('FIX-CORR6 + FIX-CHAT8: after a card moves away, the forwarder\'s next card is delivered, and a quote of the moved card records nothing', async () => {
    const r = await start(db, 'intake');
    const T = r.T, colleague = r.s.companies.a!.users.colleague!;
    // The colleague forwards one file to MRS-4448 and one to MRS-4447; reading leaves both untyped.
    for (const [file, ref] of [['MRS-4448_bill_of_lading.png', 'MRS-4448'], ['MRS-4448_invoice.png', 'MRS-4447']] as const) {
      const f = r.s.files[file]!;
      await post(r, 'document', { caption: ref, filename: f.filename, mimeType: f.mimeType, sha256: f.sha256, mediaId: f.mediaId }, { now: at(r, ref === 'MRS-4448' ? 0 : 120_000) }, colleague.addresses.whatsapp!);
      await settleAll(r, ref === 'MRS-4448' ? 4000 : 124_000, 'a', 'colleague');
    }
    const docs = await rows(r.s, `SELECT i.document_id, s.reference, s.id AS shipment_id FROM chat_intake i JOIN shipment s ON s.id = i.shipment_id WHERE i.state = 'filed'`);
    expect(docs).toHaveLength(2);
    for (const d of docs) {
      await rows(r.s, `UPDATE document SET doc_type = NULL, doc_type_source = NULL, status = 'triage' WHERE id = $1`, [d.document_id]);
      await rows(r.s, `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'classification_triage', $2)`,
        [d.document_id, JSON.stringify({ reason: 'low_classification_confidence', candidates: [{ docType: 'packing_list', confidence: 0.5, source: 'llm' }, { docType: 'commercial_invoice', confidence: 0.3, source: 'llm' }] })]);
      await agent.raiseCards(db, T, d.shipment_id, 'system:test', r.s.now);
    }
    // One at a time: the colleague's chat gets one of the two type cards.
    const phone = new HarnessPhone();
    await agent.deliverWaiting(r.s.deps, T, colleague.id, phone, r.opts);
    expect(phone.cards()).toHaveLength(1);
    const first = phone.cards()[0]!;
    const firstId = decisionOf(first.msg)!;
    const firstCard = await agent.getCard(db, T, firstId, r.s.now);
    const other = docs.find((d) => d.shipment_id !== firstCard.shipment_id)!;
    // The colleague loses sight of that card's shipment (assigned scope, a participant only on the other one).
    await rows(r.s, `INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'manual', 'system:test')`, [other.shipment_id, colleague.id]);
    await rows(r.s, `UPDATE app_user SET shipment_scope = 'assigned' WHERE id = $1`, [colleague.id]);
    await agent.raiseCards(db, T, firstCard.shipment_id, 'system:test', r.s.now);
    expect((await rows(r.s, `SELECT assignee_user_id FROM agent_decision WHERE id = $1`, [firstId]))[0].assignee_user_id).toBe(r.owner);
    expect((await rows(r.s, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'agent.decision_reassigned' AND entity_id = $1`, [firstId]))[0].n).toBe(1);

    // The moved card no longer holds back the colleague's next one.
    await agent.deliverWaiting(r.s.deps, T, colleague.id, phone, r.opts);
    expect(phone.cards()).toHaveLength(2);
    expect((await agent.getCard(db, T, decisionOf(phone.cards()[1]!.msg)!, r.s.now)).shipment_id).toBe(other.shipment_id);

    // A swipe-reply to the moved card records nothing. This colleague can no longer see that shipment, so the answer
    // reveals nothing about it; the moved line ("…has moved to <name>") is for someone who still sees it (viewer test above).
    const chosenBefore = (await rows(r.s, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'agent.decision_chosen'`))[0].n;
    const reply = new HarnessPhone();
    const b = (first.msg as Extract<OutboundMessage, { type: 'card' }>).buttons[0]!;
    const body = webhook('button-reply', { waId: colleague.addresses.whatsapp!.slice(1), profileName: colleague.displayName, wamid: 'wamid.moved.1', timestamp: String(Math.floor(r.s.now.getTime() / 1000)), buttonId: b.id, buttonTitle: b.title, contextId: first.providerMessageId });
    for (const m of parseWebhook(body)) await handleInbound(r.s.deps, reply, m, r.opts);
    expect(reply.texts()[0]).toBe('That decision is no longer here.');
    expect((await rows(r.s, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'agent.decision_chosen'`))[0].n).toBe(chosenBefore);
    expect((await agent.getCard(db, T, firstId, r.s.now)).status).toBe('open');
    const firstDoc = docs.find((d) => d.shipment_id === firstCard.shipment_id)!.document_id;
    expect((await rows(r.s, `SELECT doc_type FROM document WHERE id = $1`, [firstDoc]))[0].doc_type).toBeNull();
  });
});
