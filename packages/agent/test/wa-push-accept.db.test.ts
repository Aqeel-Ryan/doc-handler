/**
 * Acceptance against Postgres (V-CHAT6, V-CHAT5): Accept and Not now on a corrected document's card, tapped in the chat
 * and handled by handleInbound from a real webhook body; and the worker's push loop, run twice, sending each snapshot
 * and reply notice once. A capturing phone stands in for WhatsApp; nothing is sent anywhere.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as access from '@marsa/access';
import * as channels from '@marsa/channels';
import { ChannelError, messageProblems, parseWebhook, type OutboundMessage, type PersonChannel } from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import * as consistency from '@marsa/module-consistency';
import * as agent from '../src/index.ts';
import { acceptReply, handleInbound, laterReply, pushChat, type ChatOptions } from '../src/index.ts';
import { seedCase, setupDb, type Seeded } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { webhook } from '../../../fixtures/agent-cases/whatsapp/webhooks.ts';

const kit = { access, channels, consistency, agent };
let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

class Phone implements PersonChannel {
  readonly kind = 'whatsapp' as const;
  readonly sent: OutboundMessage[] = [];
  async send(_to: string, msg: OutboundMessage) {
    const p = messageProblems(msg);
    if (p.length) throw new ChannelError(`not sendable: ${p.join('; ')}`);
    this.sent.push(msg);
    return { providerMessageId: `wamid.out.${this.sent.length}` };
  }
  texts() { return this.sent.filter((m): m is Extract<OutboundMessage, { type: 'text' }> => m.type === 'text').map((m) => m.text); }
}

const A = (s: Seeded) => s.companies[s.case.companies[0]!.key]!;
const rows = async (s: Seeded, sql: string, args: unknown[] = []) => withTenant(db, A(s).tenantId, async (tx) => (await tx.query(sql, args)).rows);
const opts = (s: Seeded, now = s.now): ChatOptions => ({ webOrigin: 'https://marsa.example', now, batchQuietMs: 3000, schedule: () => {} });
const live = (s: Seeded) => { s.deps.queue.handler = async (job) => { s.deps.jobs.push(job.type); await consistency.handleJob(s.deps, job); }; };

/** The owner sends one webhook body; `wamid` fixed so the same POST can be delivered again. */
async function tap(s: Seeded, phone: Phone, buttonId: string, title: string, wamid: string, now = s.now) {
  const from = A(s).users.owner!.addresses.whatsapp!;
  const body = webhook('button-reply', { waId: from.slice(1), profileName: 'Owner Sample', wamid, timestamp: String(Math.floor(now.getTime() / 1000)), buttonId, buttonTitle: title, contextId: 'wamid.card' });
  return Promise.all(parseWebhook(body).map((m) => handleInbound(s.deps, phone, m, opts(s, now))));
}
const text = async (s: Seeded, phone: Phone, body: string, wamid: string, now = s.now) => {
  const from = A(s).users.owner!.addresses.whatsapp!;
  return Promise.all(parseWebhook(webhook('text', { waId: from.slice(1), profileName: 'Owner Sample', wamid, timestamp: String(Math.floor(now.getTime() / 1000)), text: body }))
    .map((m) => handleInbound(s.deps, phone, m, opts(s, now))));
};

describe('V-CHAT6: Accept and Not now from the chat', () => {
  it('Accept replaces once; the same webhook again and a second tap replace nothing more', async () => {
    const s = await seedCase(db, kit, 'correction-one-change');
    live(s);
    const phone = new Phone();
    const proposalId = A(s).corrections['pl-v2']!.proposalId!;
    const cardId = s.card(`replace:${proposalId}`);
    const target = A(s).shipments['MRS-4448']!.docs.pl!.documentId;
    const versions = async () => Number((await rows(s, `SELECT count(*)::int AS n FROM document_version WHERE document_id = $1`, [target]))[0].n);

    expect((await tap(s, phone, agent.buttonId(cardId, 'accept'), 'Accept', 'wamid.accept.1')).map((o) => o.status)).toEqual(['handled']);
    expect(phone.texts()[0]).toBe(acceptReply({ shipment_reference: 'MRS-4448' }, 'packing_list'));
    expect(phone.texts()[0]).toBe('MRS-4448: packing list replaced. Checking it again.');
    expect(await versions()).toBe(2);
    expect((await rows(s, `SELECT state FROM replacement_proposal WHERE id = $1`, [proposalId]))[0].state).toBe('replaced');
    expect((await rows(s, `SELECT state FROM finding WHERE rule_id = 'R6.gross_weight'`))[0].state).toBe('resolved');

    expect((await tap(s, phone, agent.buttonId(cardId, 'accept'), 'Accept', 'wamid.accept.1')).map((o) => o.status)).toEqual(['duplicate']);
    await tap(s, phone, agent.buttonId(cardId, 'accept'), 'Accept', 'wamid.accept.2');
    expect(phone.texts().at(-1)).toMatch(/^MRS-4448: already handled by you/);
    expect(await versions()).toBe(2);
    expect((await rows(s, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'agent.decision_chosen' AND entity_id = $1`, [cardId]))[0].n).toBe(1);
    expect((await rows(s, `SELECT count(*)::int AS n FROM outbound_message`))[0].n).toBe(0);
  });

  it('Not now on a corrected document answers with laterReply and replaces nothing', async () => {
    const s = await seedCase(db, kit, 'correction-five-changes');
    const phone = new Phone();
    const proposalId = A(s).corrections['pl-v2']!.proposalId!;
    const cardId = s.card(`replace:${proposalId}`);
    await tap(s, phone, agent.buttonId(cardId, 'later'), 'Not now', 'wamid.later.1');
    expect(phone.texts()[0]).toBe(laterReply({ shipment_reference: 'MRS-4448' }));
    expect((await rows(s, `SELECT state FROM replacement_proposal WHERE id = $1`, [proposalId]))[0].state).toBe('proposed');
    expect((await agent.getCard(db, A(s).tenantId, cardId, s.now)).status).toBe('chosen');
  });
});

describe('V-CHAT5: the push loop sends each snapshot and notice once', () => {
  const chatRow = async (s: Seeded) => {
    const ch = await withTenant(db, A(s).tenantId, (tx) => channels.channelForUser(tx, A(s).users.owner!.id, 'whatsapp'));
    return { ...ch!, scope: 'all' as const };
  };

  it('a batch filed and then read gets one snapshot (chat.batch_snapshot), never a second across runs', async () => {
    const s = await seedCase(db, kit, 'intake');
    const phone = new Phone();
    const media = { fetch: async (id: string) => { const f = Object.values(s.files).find((x) => x.mediaId === id)!; return { bytes: f.bytes, mimeType: f.mimeType }; } };
    const { body } = s.inbound('three-files');
    for (const m of parseWebhook(body)) await handleInbound(s.deps, phone, m, { ...opts(s), media });
    const t = (sec: number) => new Date(s.now.getTime() + sec * 1000);
    const push = async (at: Date) => pushChat(s.deps, A(s).tenantId, await chatRow(s), phone, { webOrigin: 'https://marsa.example', now: at, batchQuietMs: 3000 });

    await push(t(5)); // the backstop acknowledges the quiet batch; nothing is read yet, so no snapshot
    expect(phone.texts()).toEqual(['MRS-4448 · Received 3 files. Reading them.']);
    expect((await rows(s, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'chat.batch_snapshot'`))[0].n).toBe(0);

    await rows(s, `UPDATE document SET status = 'applied' WHERE shipment_id = $1`, [A(s).shipments['MRS-4448']!.id]);
    await push(t(20));
    await push(t(40));
    const snaps = phone.sent.filter((m) => m.type === 'card' && m.buttons.some((b) => b.id.startsWith('snap:')));
    expect(snaps).toHaveLength(1);
    expect((snaps[0] as { text: string }).text).toMatch(/^MRS-4448 · 3 documents read\./);
    expect((await rows(s, `SELECT data->>'status' AS status FROM audit_entry WHERE action = 'chat.batch_snapshot'`)).map((x) => x.status)).toEqual(['sent']);
    expect(phone.texts().filter((x) => x.startsWith('MRS-4448 · Received'))).toHaveLength(1);
  });

  it('a labelled reply gives the case owner one notice (chat.reply_notified), never a second across runs', async () => {
    const s = await seedCase(db, kit, 'two-problems');
    const phone = new Phone();
    await text(s, phone, 'Hi', 'wamid.hi'); // opens the 24-hour window
    const finding = (await rows(s, `SELECT id FROM finding WHERE rule_id = 'R6.gross_weight'`))[0].id;
    await rows(s, `INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data) VALUES (app_current_tenant(), 'service:mail-worker', 'message.reply_labelled', 'shipment', $1, $2)`,
      [A(s).shipments['MRS-4448']!.id, JSON.stringify({ outbound_id: '00000000-0000-4000-8000-0000000000aa', finding_id: finding, party_role: 'shipper', label: 'will_send_later', prompt_version: 'reply-label-v1', model: 'standin' })]);
    const before = phone.texts().length;
    const push = async (sec: number) => pushChat(s.deps, A(s).tenantId, await chatRow(s), phone, { webOrigin: 'https://marsa.example', now: new Date(s.now.getTime() + sec * 1000) });
    await push(10);
    await push(30);
    const notices = phone.texts().slice(before).filter((x) => /replied|will send/i.test(x));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/^MRS-4448 · /);
    expect((await rows(s, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'chat.reply_notified'`))[0].n).toBe(1);
    expect((await rows(s, `SELECT count(*)::int AS n FROM outbound_message`))[0].n).toBe(0);
    console.log(`reply notice as sent: ${notices[0]}`);
  });
});
