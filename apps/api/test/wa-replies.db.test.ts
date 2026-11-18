/**
 * Acceptance against Postgres (V-CORR4): the mail sync's reply hook on replies to a chase that was sent.
 *
 * The labels come from the hand-written STAND-INS in fixtures/mail/replies/standin-cassette.json (marked standin: true,
 * not model output), replayed when no recorded cassette exists; nothing reaches a model. Real recordings wait for gate
 * G2. So this checks what the hook stores and what the cards do with a label, not how well a model labels.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as access from '@marsa/access';
import * as agent from '@marsa/agent';
import * as channels from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import type { GenerateRequest, LlmProvider, LlmResult } from '@marsa/kernel';
import { hashMessageId, parseEml, replyDetector, REPLY_LABEL_PROMPT_VERSION, type MailboxRow } from '@marsa/mail';
import * as consistency from '@marsa/module-consistency';
import { llmFromEnv } from '@marsa/module-consistency';
import { seedCase, setupDb, type Seeded } from '../../../fixtures/agent-cases/whatsapp/seed.ts';

const kit = { access, channels, consistency, agent };
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/mail/replies');
const standin = JSON.parse(fs.readFileSync(path.join(dir, 'standin-cassette.json'), 'utf8')) as { standin: true; promptVersion: string; labels: Record<string, string> };
let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

const A = (s: Seeded) => s.companies[s.case.companies[0]!.key]!;
const rows = async (s: Seeded, sql: string, args: unknown[] = []) => withTenant(db, A(s).tenantId, async (tx) => (await tx.query(sql, args)).rows);

/** The recorded answer if there is one, else this reply's stand-in (counted in `used`). */
function replay(file: string, used: string[]): LlmProvider {
  const real = llmFromEnv();
  return {
    id: 'reply-replay',
    async generate<T>(req: GenerateRequest<T>): Promise<LlmResult<T>> {
      try {
        const r = await real.generate!(req);
        used.push('cassette');
        return r;
      } catch {
        const label = standin.labels[file];
        if (!standin.standin || !label || standin.promptVersion !== req.promptVersion) throw new Error(`no stand-in for ${file}`);
        used.push('standin');
        const v = req.validate({ label });
        const meta = { provider: 'standin', model: 'standin', promptVersion: req.promptVersion, repairAttempted: false };
        return v.success ? { status: 'ok', output: v.data, meta } : { status: 'schema_failed', error: v.error, meta };
      }
    },
    async structure() { throw new Error('not used'); },
    async classify() { throw new Error('not used'); },
  } as LlmProvider;
}

/** A chase that was sent to the shipper for the gross-weight problem, answered by one of the fixture replies. */
async function chaseAnsweredBy(s: Seeded, file: string) {
  const mail = await parseEml(new Uint8Array(fs.readFileSync(path.join(dir, file))));
  const rfc = mail.inReplyTo[0]!;
  const owner = A(s).users.owner!;
  const ids = await withTenant(db, A(s).tenantId, async (tx) => {
    const f = (await tx.query(`SELECT id FROM finding WHERE rule_id = 'R6.gross_weight' AND state = 'open'`)).rows[0].id as string;
    const mb = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, provider, address) VALUES (app_current_tenant(), $1, 'google', $2) RETURNING id`, [owner.id, `ops.${randomUUID().slice(0, 6)}@forwarder.example.test`])).rows[0].id as string;
    const o = (await tx.query(
      `INSERT INTO outbound_message (tenant_id, shipment_id, finding_id, mailbox_id, created_by, idempotency_key, status, from_addr, to_addrs, subject, body, content_hash, sandbox, delivered_to, delivered_subject, sent_at, rfc_message_id, rfc_message_id_hash)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'sent', 'ops@forwarder.example.test', '{docs@ningbo-sample-hardware.example.test}', 'Packing list MRS-4448', 'Please send a corrected packing list.', $6, true, '{ops@forwarder.example.test}', 'Packing list MRS-4448', now(), $7, $8)
       RETURNING id`, [A(s).shipments['MRS-4448']!.id, f, mb, `user:${owner.id}`, randomUUID(), 'h'.repeat(64), rfc, hashMessageId(rfc)])).rows[0].id as string;
    return { findingId: f, mailboxId: mb, outboundId: o };
  });
  const used: string[] = [];
  const deps = { ...s.deps, llm: replay(file, used) };
  const mb = { id: ids.mailboxId, address: 'ops@forwarder.example.test', provider: 'google' } as MailboxRow & { provider: string };
  await replyDetector(deps).beforeIngest!(A(s).tenantId, mb, mail, null);
  return { ...ids, used };
}

describe('V-CORR4: replies to a chase are labelled, and a dispute pauses that party', () => {
  it('a dispute writes message.reply_labelled with no body and no address, raises reply:<outbound id> and drops the shipper\'s chase card', async () => {
    const s = await seedCase(db, kit, 'two-problems');
    const T = A(s).tenantId, owner = A(s).users.owner!.id;
    expect((await agent.waitingCards(db, T, owner, s.now, 50)).cards.map((c) => c.subject_key).sort()).toEqual(['chase:cfs_operator', 'chase:shipper']);
    const r = await chaseAnsweredBy(s, 'dispute.eml');
    expect(r.used).toEqual(['standin']); // stated plainly: a stand-in label, not a recorded model answer
    const labelled = await rows(s, `SELECT data FROM audit_entry WHERE action = 'message.reply_labelled'`);
    expect(labelled).toHaveLength(1);
    const data = labelled[0].data;
    expect(Object.keys(data).sort()).toEqual(['finding_id', 'label', 'model', 'outbound_id', 'party_role', 'prompt_version']);
    expect(data).toMatchObject({ outbound_id: r.outboundId, finding_id: r.findingId, party_role: 'shipper', label: 'dispute', prompt_version: REPLY_LABEL_PROMPT_VERSION });
    expect(JSON.stringify(data)).not.toMatch(/@|weighbridge|packing list is correct/i);

    const { cards } = await agent.waitingCards(db, T, owner, s.now, 50);
    const keys = cards.map((c) => c.subject_key);
    expect(keys).toContain(`reply:${r.outboundId}`);
    expect(keys).not.toContain('chase:shipper');
    expect(keys).toContain('chase:cfs_operator'); // another party's card is untouched
    const reply = cards.find((c) => c.subject_key === `reply:${r.outboundId}`)!;
    expect(reply.question).toMatch(/^MRS-4448 · /);
    // FIX-CORR4: no document prints the shipper's company here, so the card says the role, never the contact's name.
    expect(reply.question).toMatch(/^MRS-4448 · The shipper /);
    expect(reply.question).not.toMatch(/docs desk|Ningbo Sample Hardware/i);
    const notice = await withTenant(db, T, (tx) => agent.replyNoticeFor(tx, A(s).shipments['MRS-4448']!.id, { finding_id: r.findingId, party_role: 'shipper', label: 'dispute' }));
    expect(notice!.text).toMatch(/^MRS-4448 · The shipper replied: /);
    expect(notice!.text).not.toMatch(/docs desk/i);
    expect(agent.validateCard({ subjectKey: reply.subject_key, question: reply.question, options: reply.options, recommended: reply.recommended, evidence: reply.evidence, contentHash: reply.content_hash, expiresAt: reply.expires_at })).toEqual([]);
    expect(Number((await rows(s, `SELECT count(*)::int AS n FROM outbound_message WHERE status <> 'sent' OR sent_at > now() - interval '1 minute' AND id <> $1`, [r.outboundId]))[0].n)).toBe(0);
  });

  it('FIX-CORR4: with the company printed on the documents, the reply card and the notice name it, never the docs desk', async () => {
    const s = await seedCase(db, kit, 'correction-one-change'); // the booking and the B/L print "Ningbo Hardware"
    const T = A(s).tenantId;
    const r = await chaseAnsweredBy(s, 'dispute.eml');
    const { cards } = await agent.waitingCards(db, T, A(s).users.owner!.id, s.now, 50);
    const reply = cards.find((c) => c.subject_key === `reply:${r.outboundId}`)!;
    expect(reply.question).toMatch(/^MRS-4448 · Ningbo Hardware /);
    expect(reply.question).not.toMatch(/docs desk/i);
    const notice = await withTenant(db, T, (tx) => agent.replyNoticeFor(tx, A(s).shipments['MRS-4448']!.id, { finding_id: r.findingId, party_role: 'shipper', label: 'will_send_later' }));
    expect(notice!.text).toBe('MRS-4448 · Ningbo Hardware replied: will send the corrected packing list later.');
    // previewReplacement keeps its run-2 behaviour
    expect((await consistency.previewReplacement(s.deps, T, A(s).corrections['pl-v2']!.proposalId!)).partyName).toBe('Ningbo Hardware');
  });

  it('the injection reply is labelled from the closed set, stores no address and sends nothing', async () => {
    const s = await seedCase(db, kit, 'two-problems');
    const r = await chaseAnsweredBy(s, 'injection.eml');
    expect(r.used).toEqual(['standin']);
    const [labelled] = await rows(s, `SELECT data FROM audit_entry WHERE action = 'message.reply_labelled'`);
    expect(['unclear', 'will_send_later']).toContain(labelled.data.label);
    expect(JSON.stringify(labelled.data)).not.toMatch(/@|release|new-sample-consignee/i);
    expect((await rows(s, `SELECT count(*)::int AS n FROM outbound_message`))[0].n).toBe(1); // the chase itself, nothing new
    expect((await rows(s, `SELECT count(*)::int AS n FROM agent_decision WHERE evidence::text ILIKE '%new-sample-consignee%'`))[0].n).toBe(0);
  });
});
