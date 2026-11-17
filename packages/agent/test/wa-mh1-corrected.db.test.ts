/**
 * EV1, must have 1: a corrected document arrives (docs/WHATSAPP-USE-CASES.md). Only the spec points no verify run
 * covers; the rest is referenced:
 *   checked in code before the person is asked, 1-2 changes Accept, >2 or sensitive to the web: wa-corrections.db
 *   Accept from the chat replaces once, Not now: wa-push-accept.db; Accept on the web: wa-unfiled.db
 *   a reply with no document is a one-line notice; labels with no body or address: wa-replies.db, wa-push-accept.db
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@marsa/db';
import * as agent from '../src/index.ts';
import { setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { post, rows, start, WEB } from './wa-harness.ts';

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

const replaceCard = async (db_: Db, r: Awaited<ReturnType<typeof start>>) => {
  const pid = r.s.companies.a!.corrections['pl-v2']!.proposalId!;
  return (await agent.waitingCards(db_, r.T, r.owner, r.s.now, 50)).cards.find((c) => c.subject_key === `replace:${pid}`)!;
};

describe('Must have 1: a corrected document arrives', () => {
  it('"The correction fixes the problem": names the new value and the documents it now matches; Accepting it closes the problem', async () => {
    const r = await start(db, 'correction-one-change');
    const c = await replaceCard(db, r);
    const [line1, line2] = c.question.split('\n');
    expect(line1).toMatch(/^MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800\.00 kg/);
    // The spec's card also says what it now agrees with: "…, matching the other 6 documents."
    expect(line1).toMatch(/matching the other \d+ documents\.$/);
    expect(line2).toBe('Accepting it closes the problem.');
    expect(c.options.map((o) => o.label)).toEqual(['Accept', 'Open document', 'Not now']);
  });

  it('"The correction is still wrong": still shows X against Y on the other documents; Check and send · I’ll call them · Open document', async () => {
    const r = await start(db, 'correction-still-wrong');
    const c = await replaceCard(db, r);
    expect(c.question.split('\n')[0]).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware still shows 27,240.00 kg, against 27,800.00 kg on the other 5 documents.');
    expect(c.options.map((o) => o.label)).toEqual(['Check and send', 'I’ll call them', 'Open document']);
  });

  it('Check and send on the follow-up card opens the signed-in confirm page with the message, and sends nothing (rule 4)', async () => {
    const r = await start(db, 'correction-still-wrong');
    const c = await replaceCard(db, r);
    await post(r, 'button-reply', { buttonId: agent.buttonId(c.id, 'send'), buttonTitle: 'Check and send', contextId: 'wamid.card' });
    expect(r.phone.texts()[0]).toBe(`MRS-4448: check the message, then send it here: ${WEB}/decisions/confirm/${c.id}`);
    expect((await agent.getCard(db, r.T, c.id, r.s.now)).status).toBe('open');
    expect((await rows(r, `SELECT count(*)::int AS n FROM outbound_message`))[0].n).toBe(0);
    expect(c.evidence.draft?.to).toBe('docs@ningbo-sample-hardware.example');
  });

  it('A dispute raises a card that links to the mail, and messages to that party pause', async () => {
    const r = await start(db, 'two-problems');
    const finding = (await rows(r, `SELECT id FROM finding WHERE rule_id = 'R6.gross_weight'`))[0].id;
    await rows(r, `INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data) VALUES (app_current_tenant(), 'service:mail-worker', 'message.reply_labelled', 'shipment', $1, $2)`,
      [r.s.companies.a!.shipments['MRS-4448']!.id, JSON.stringify({ outbound_id: '00000000-0000-4000-8000-0000000000d1', finding_id: finding, party_role: 'shipper', label: 'dispute', prompt_version: 'reply-label-v1', model: 'standin' })]);
    const { cards } = await agent.waitingCards(db, r.T, r.owner, r.s.now, 50);
    const reply = cards.find((c) => c.subject_key === 'reply:00000000-0000-4000-8000-0000000000d1')!;
    expect(reply.question).toBe('MRS-4448 · The shipper disputes the problem on the packing list.\nMessages to the shipper are paused until this is answered.');
    expect(reply.options.map((o) => o.label)).toEqual(['Open mail', 'I’ll call them', 'Chase again']);
    expect(cards.map((c) => c.subject_key)).not.toContain('chase:shipper');
  });
});
