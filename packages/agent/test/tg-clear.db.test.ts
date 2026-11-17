/**
 * /clear (Telegram): the card state starts over. A card that was waiting is sent again fresh, the message log is kept,
 * decisions already made stay made, and an unknown address gets nothing back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@marsa/db';
import * as agent from '../src/index.ts';
import { setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { decisionOf, post, rows, start, tap, telegram } from './wa-harness.ts';

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => { await db.end(); });

describe('/clear', () => {
  it('sends the waiting card again, keeps the log and leaves answered cards answered', async () => {
    const r = await start(db, 'two-problems', {}, telegram);
    await post(r, 'text', { text: 'Hi' });
    const first = r.phone.cards()[0]!;
    await tap(r, first, 'I’ll call them');
    const waiting = r.phone.cards()[1]!;
    const logged = (await rows(r, `SELECT count(*)::int AS n FROM channel_message`))[0]!.n as number;

    const address = r.s.companies.a!.users.owner!.addresses.telegram!;
    const cleared = await agent.clearChat(r.s.deps, { kind: 'telegram', from: address }, r.s.now);
    expect(cleared).not.toBeNull();
    expect(cleared!.providerMessageIds.length).toBe(logged);
    expect(cleared!.unfiled).toBe(0);

    const before = r.phone.cards().length;
    expect((await agent.deliverWaiting(r.s.deps, cleared!.tenantId, cleared!.userId, r.phone, r.opts)).sent).toBe(1);
    const again = r.phone.cards().slice(before);
    expect(again.map((c) => decisionOf(c.msg))).toEqual([decisionOf(waiting.msg)]);
    // One at a time still holds after the clear.
    expect((await agent.deliverWaiting(r.s.deps, cleared!.tenantId, cleared!.userId, r.phone, r.opts)).sent).toBe(0);
    expect((await rows(r, `SELECT status FROM agent_decision WHERE id = $1`, [decisionOf(first.msg)]))[0]!.status).toBe('chosen');
    expect((await rows(r, `SELECT count(*)::int AS n FROM channel_message`))[0]!.n).toBeGreaterThan(logged);
  });

  it('a typed 1 after a clear answers the card sent after it', async () => {
    const r = await start(db, 'two-problems', {}, telegram);
    await post(r, 'text', { text: 'Hi' });
    const address = r.s.companies.a!.users.owner!.addresses.telegram!;
    const c = (await agent.clearChat(r.s.deps, { kind: 'telegram', from: address }, r.s.now))!;
    await agent.deliverWaiting(r.s.deps, c.tenantId, c.userId, r.phone, r.opts);
    const card = r.phone.cards().at(-1)!;
    expect((card.msg as { buttons: { title: string }[] }).buttons[1]!.title).toBe('I’ll call them');
    await post(r, 'text', { text: '2' });
    expect((await rows(r, `SELECT status FROM agent_decision WHERE id = $1`, [decisionOf(card.msg)]))[0]!.status).toBe('chosen');
  });

  it('an address that is not linked gets null', async () => {
    const r = await start(db, 'two-problems', {}, telegram);
    expect(await agent.clearChat(r.s.deps, { kind: 'telegram', from: '987654321987' }, r.s.now)).toBeNull();
  });
});
