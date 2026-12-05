import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Viewer } from '@spot/kernel';
import { archiveStats, listArchive, lostReasons, partnerResponseTimes, timeToQuote, winRate } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, H, mkPartner, mkRfq, NOW, route, sentQuote, withTenant, world, type World } from './kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const at = (h: number) => new Date(NOW.getTime() + h * H);

async function close(tx: Tx, id: string, status: string, closedAt: Date, lostReason: string | null = null) {
  await tx.query(`UPDATE rfq SET status = $2, stage = 'closed', closed_at = $3, lost_reason = $4 WHERE id = $1`, [id, status, closedAt, lostReason]);
}

describe('archive and numbers', () => {
  it('win rate leaves cancelled out; lost reasons are ranked; hand-worked', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const mk = async (status: string, reason: string | null = null, when = NOW) => { const r = await mkRfq(tx, w, 'FCL'); await close(tx, r.id, status, when, reason); return r; };
      for (let i = 0; i < 3; i++) await mk('won');
      await mk('lost', 'price'); await mk('lost', 'price'); await mk('lost', 'timing');
      await mk('expired'); await mk('cancelled'); await mk('cancelled');
      await mk('won', null, new Date('2026-01-05T00:00:00Z'));           // another period
      const owner: Viewer = { userId: w.user, role: 'coordinator' };   // the person whose RFQs these are
      const jan = await winRate(tx, owner, { from: '2026-01-01', to: '2026-01-31' });
      expect(jan).toMatchObject({ won: 1, decided: 1, rate: 1 });
      const nov = await winRate(tx, owner, { from: '2026-11-01', to: '2026-11-30' });
      expect(nov).toEqual({ won: 3, lost: 3, expired: 1, cancelled: 2, decided: 7, rate: 3 / 7, ratePct: 42.9 });
      expect((await winRate(tx, owner)).won).toBe(4);
      expect(await lostReasons(tx, owner, { from: '2026-11-01', to: '2026-11-30' })).toEqual([{ code: 'price', count: 2 }, { code: 'timing', count: 1 }]);
      const none = await winRate(tx, owner, { from: '2025-01-01', to: '2025-01-31' });
      expect(none).toMatchObject({ decided: 0, rate: null, ratePct: null });
    });
  });

  it('time to quote: created to the first quotation SENT', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const owner: Viewer = { userId: w.user, role: 'coordinator' };   // the person whose RFQs these are
      for (const hours of [2, 4, 9]) {
        const r = await mkRfq(tx, w, 'FCL');
        await tx.query(`UPDATE rfq SET created_at = $2 WHERE id = $1`, [r.id, NOW]);
        await sentQuote(tx, w, r.id, { sentAt: at(hours), validUntil: '2026-12-31' });
      }
      const unquoted = await mkRfq(tx, w, 'FCL'); await tx.query(`UPDATE rfq SET created_at = $2 WHERE id = $1`, [unquoted.id, NOW]);
      const t = await timeToQuote(tx, owner, { from: '2026-11-12', to: '2026-11-12' });
      expect(t).toMatchObject({ count: 3, avgHours: 5, medianHours: 4, avgWorkingHours: 5 });
    });
  });

  it('partner response times: request sent to the first reply', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const owner: Viewer = { userId: w.user, role: 'coordinator' };   // the person whose RFQs these are
      const a = await mkPartner(tx, { name: 'Alpha Lines' }), b = await mkPartner(tx, { name: 'Bravo Lines', routes: [route('CN', 'QA')] });
      for (const [partner, replyAfter] of [[a, 3], [a, 5], [b, null]] as const) {
        const r = await mkRfq(tx, w, 'FCL');
        const m = (await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, created_by, sent_at) VALUES (app_current_tenant(), $1, 'partner_request', 'sent', 'partner', ARRAY['p@x.example'], 's', 'b', $2, 'user:t', $3) RETURNING id`, [r.id, partner, NOW])).rows[0].id;
        if (replyAfter) await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, request_id, body, received_at) VALUES (app_current_tenant(), $1, $2, $3, 'x', $4)`, [r.id, partner, m, at(replyAfter)]);
      }
      expect(await partnerResponseTimes(tx, owner, { from: '2026-11-12', to: '2026-11-12' })).toEqual([
        { partnerId: a, name: 'Alpha Lines', asked: 2, answered: 2, avgHours: 4, medianHours: 4 },
        { partnerId: b, name: 'Bravo Lines', asked: 1, answered: 0, avgHours: null, medianHours: null },
      ]);
    });
  });

  it('visibility: a coordinator sees only their own closed RFQs in the list and the numbers; a manager those of their coordinators; the Owner and the Admin none; filters work', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const user = async (role: string, handle: string) => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [`${handle}@x.test`, handle, role, handle])).rows[0].id as string;
      const other = await user('coordinator', 'omar'), manager = await user('manager', 'mina');
      const mine = await mkRfq(tx, w, 'FCL'); const theirs = await mkRfq(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [theirs.id, other]);
      await sentQuote(tx, w, mine.id, { sentAt: NOW, validUntil: '2026-12-31' });
      await tx.query(`UPDATE customer_quote SET status = 'accepted' WHERE rfq_id = $1`, [mine.id]);
      await close(tx, mine.id, 'won', NOW); await close(tx, theirs.id, 'lost', NOW, 'price');
      const sara: Viewer = { userId: w.user, role: 'coordinator' };
      const omar: Viewer = { userId: other, role: 'coordinator' };
      const mina: Viewer = { userId: manager, role: 'manager' };
      expect((await listArchive(tx, sara, {})).items.map((i) => i.reference)).toEqual([mine.reference]);
      expect((await listArchive(tx, omar, {})).items.map((i) => i.reference)).toEqual([theirs.reference]);
      expect((await archiveStats(tx, sara, {})).winRate).toMatchObject({ won: 1, lost: 0 });
      expect((await archiveStats(tx, omar, {})).winRate).toMatchObject({ won: 0, lost: 1 });
      // nobody sees "all": the Owner and the Admin none (a plain Owner is not a coordinator), the manager only once Managers is on and Omar is theirs
      for (const role of ['owner', 'admin'] as const) {
        expect((await listArchive(tx, { userId: other, role }, {})).items).toEqual([]);
        expect((await archiveStats(tx, { userId: other, role }, {})).winRate).toMatchObject({ won: 0, lost: 0 });
      }
      expect((await listArchive(tx, mina, {})).items).toEqual([]);
      await tx.query(`UPDATE company_setting SET managers_enabled = true`);
      await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [other, manager]);
      expect((await listArchive(tx, mina, {})).items.map((i) => i.reference)).toEqual([theirs.reference]);
      expect((await listArchive(tx, mina, {})).items[0]).toMatchObject({ canEdit: false });
      expect((await archiveStats(tx, mina, {})).winRate).toMatchObject({ won: 0, lost: 1 });
      await tx.query(`UPDATE company_setting SET managers_enabled = false`);
      expect((await listArchive(tx, mina, {})).items).toEqual([]);
      const won = (await listArchive(tx, sara, { status: 'won' })).items;
      expect(won).toHaveLength(1);
      expect(won[0]).toMatchObject({ outcome: 'won', sell: { amount: 1120, currency: 'USD' }, customer: 'Zebrafinch Trading Company', canEdit: true });
      expect((await listArchive(tx, omar, { status: 'lost' })).items[0]).toMatchObject({ sell: null, canEdit: true });
      expect((await listArchive(tx, sara, { q: 'zebrafinch' })).items).toHaveLength(1);
      expect((await listArchive(tx, sara, { q: mine.reference.toLowerCase() })).items).toHaveLength(1);
      expect((await listArchive(tx, sara, { from: '2026-11-13' })).items).toHaveLength(0);
      await tx.query(`UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [theirs.id, w.user]);
      const page = await listArchive(tx, sara, { limit: 1 });
      expect(page.items).toHaveLength(1);
      expect(page.next).not.toBeNull();
    });
  });
});
