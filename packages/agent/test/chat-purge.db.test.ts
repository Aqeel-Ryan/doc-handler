/**
 * Purging a shipment whose cards went out on a chat channel: the card messages and the answers to them are blanked
 * and unlinked (before, the purge failed on channel_message's reference to the decision); other chat messages stay.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purgeShipment, setShipmentArchived } from '@marsa/module-consistency';
import { type Db } from '@marsa/db';
import { setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { post, rows, start, tap, telegram } from './wa-harness.ts';

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => { await db.end(); });

describe('purge with chat cards', () => {
  it('blanks the card messages and their answers, keeps the rest of the chat', async () => {
    const r = await start(db, 'two-problems', {}, telegram);
    await post(r, 'text', { text: 'Hi' });
    await tap(r, r.phone.cards()[0]!, 'I’ll call them');
    const tied = await rows(r, `SELECT count(*)::int AS n FROM channel_message WHERE decision_id IS NOT NULL`);
    expect(tied[0]!.n).toBeGreaterThan(0);
    const untied = (await rows(r, `SELECT count(*)::int AS n FROM channel_message WHERE decision_id IS NULL`))[0]!.n as number;

    const ship = r.s.companies.a!.shipments['MRS-4448']!.id;
    await setShipmentArchived(r.s.deps, r.T, ship, true, `user:${r.owner}`);
    await purgeShipment(r.s.deps, r.T, ship, `user:${r.owner}`, new Date(Date.now() + 20 * 365 * 86_400_000));

    expect((await rows(r, `SELECT count(*)::int AS n FROM shipment WHERE id = $1`, [ship]))[0]!.n).toBe(0);
    expect((await rows(r, `SELECT count(*)::int AS n FROM channel_message WHERE decision_id IS NOT NULL`))[0]!.n).toBe(0);
    // The tied rows are blanked, not deleted (the log is append-only): no card text is left.
    const after = await rows(r, `SELECT body FROM channel_message`);
    expect(after.length).toBe(untied + (tied[0]!.n as number));
    expect(after.filter((x) => (x.body as { text?: string }).text === '(removed with a purged shipment)')).toHaveLength(tied[0]!.n as number);
    expect(JSON.stringify(after)).not.toMatch(/gross weight/i);
  });
});
