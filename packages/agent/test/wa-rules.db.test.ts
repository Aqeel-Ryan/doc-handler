/**
 * EV1: the 8 rules of docs/WHATSAPP-USE-CASES.md as checks on every chat text. Every fixture case is walked end to
 * end (first contact, its inbound steps, batch acknowledgements, one push-loop run, then answering cards one at a time)
 * and every message the phone received is checked. Rules 1 (one at a time), 4 (nothing sent outside) and 8 (same
 * record) also need the database, checked per case below.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@marsa/db';
import * as agent from '../src/index.ts';
import { CASE_IDS, setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { decisionOf, moneyValues, post, push, ruleProblems, rows, settleAll, start, step, tap, type Run, type Sent } from './wa-harness.ts';

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

/** Answers with the first harmless button: one that records or confirms, never a send. */
const HARMLESS = ['I’ll call them', 'Reading is right', 'Not now', 'Packing list'];

async function walk(id: string): Promise<Run> {
  const r = await start(db, id);
  await post(r, 'text', { text: 'Hi' });
  for (const st of r.s.case.inbound) await step(r, st.id);
  await settleAll(r, 4000);
  await push(r, 60_000);
  for (let i = 0; i < 8; i++) {
    const last = r.phone.cards().at(-1);
    if (!last) break;
    const card = await agent.getCard(db, r.T, decisionOf(last.msg)!, r.s.now).catch(() => null);
    if (!card || card.status !== 'open') break;
    const title = HARMLESS.find((t) => (last.msg as { buttons: { title: string }[] }).buttons.some((b) => b.title === t));
    if (!title) break;
    await tap(r, last, title, { now: new Date(r.s.now.getTime() + 120_000 + i * 1000) });
  }
  return r;
}

describe.each(CASE_IDS)('case %s: every chat message passes the 8 rules', (id) => {
  let r: Run;
  beforeAll(async () => { r = await walk(id); });

  it('every message, one by one (rules 1, 2, 3, 4, 5, 6, 7 and the wording rules)', () => {
    const bad = r.phone.sent.map((x: Sent) => ({ text: 'text' in x.msg ? x.msg.text : x.msg.type, problems: ruleProblems(x.msg, { forbidden: moneyValues(r.s) }) })).filter((x) => x.problems.length);
    expect(bad).toEqual([]);
    expect(r.phone.sent.length).toBeGreaterThan(0);
  });

  it('rule 1: one decision card at a time (never two in one turn)', () => {
    const perTurn = new Map<number, number>();
    for (const c of r.phone.cards()) perTurn.set(c.turn, (perTurn.get(c.turn) ?? 0) + 1);
    expect([...perTurn.values()].filter((n) => n > 1)).toEqual([]);
  });

  it('rule 4: nothing left the company: no outgoing message, and every chat message went to a staff number', async () => {
    for (const co of Object.values(r.s.companies)) expect((await rows(r, `SELECT count(*)::int AS n FROM outbound_message`, [], co.tenantId))[0].n).toBe(0);
    const staff = new Set(Object.values(r.s.companies).flatMap((c) => Object.values(c.users).map((u) => u.addresses.whatsapp).filter(Boolean)));
    for (const x of r.phone.sent) expect(staff.has(x.to), x.to).toBe(true);
  });

  it('rule 8: every choice made in the chat is on the case timeline', async () => {
    const chosen = await rows(r, `SELECT id, shipment_id FROM agent_decision WHERE chosen_via = 'whatsapp'`);
    for (const d of chosen) {
      const t = await agent.caseTimeline(db, r.T, d.shipment_id);
      expect(t.entries.some((e: { action: string; entity_id: string }) => e.action === 'agent.decision_chosen' && e.entity_id === d.id), d.id).toBe(true);
    }
  });
});
