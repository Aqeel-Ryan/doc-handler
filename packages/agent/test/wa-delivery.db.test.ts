/**
 * EV1, the two delivery fixes ("Already built: decision cards"). Only the spec points no verify run covers; the rest
 * is referenced:
 *   a reply lands on the card it quotes; a bare digit with two open asks which; handled elsewhere says who and when;
 *   one card on first contact and the next after an answer: wa-chat.db (V-CHAT1)
 *   the reading-check picture: wa-unfiled.db (V-CORR5)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@marsa/db';
import * as agent from '../src/index.ts';
import { setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { decisionOf, post, push, rows, start, WEB, whoFor } from './wa-harness.ts';

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

describe('Delivery fixes: one card at a time, replies on the right card', () => {
  it('a card answered on the web: the push loop sends the next card, once', async () => {
    const r = await start(db, 'two-problems');
    await post(r, 'text', { text: 'Hi' });
    const first = decisionOf(r.phone.cards()[0]!.msg)!;
    await agent.chooseOption(db, r.T, { decisionId: first, optionId: 'call', userId: r.owner, via: 'web', now: r.s.now });
    await push(r, 10_000);
    await push(r, 20_000);
    const cards = r.phone.cards().map((c) => decisionOf(c.msg));
    expect(cards).toHaveLength(2);
    expect(cards[1]).not.toBe(first);
  });

  it('outside the 24-hour window only the template goes, once a day; the cards wait for the person to write', async () => {
    const r = await start(db, 'two-problems');
    await post(r, 'text', { text: 'Hi' });
    const first = decisionOf(r.phone.cards()[0]!.msg)!;
    await agent.chooseOption(db, r.T, { decisionId: first, optionId: 'call', userId: r.owner, via: 'web', now: r.s.now });
    const day = 25 * 3_600_000;
    const who = await whoFor(r);
    const template = { name: 'marsa_cards_waiting', language: 'en' };
    const before = r.phone.sent.length;
    await agent.pushChat(r.s.deps, r.T, { ...who.ch, scope: 'all' }, r.phone, { webOrigin: WEB, now: new Date(r.s.now.getTime() + day), template });
    await agent.pushChat(r.s.deps, r.T, { ...who.ch, scope: 'all' }, r.phone, { webOrigin: WEB, now: new Date(r.s.now.getTime() + day + 60_000), template });
    const after = r.phone.sent.slice(before).map((x) => x.msg.type);
    expect(after).toEqual(['template']);
    expect((await rows(r, `SELECT count(*)::int AS n FROM channel_message WHERE direction = 'out' AND body->>'type' = 'template'`))[0].n).toBe(1);
  });
});
