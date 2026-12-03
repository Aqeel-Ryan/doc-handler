import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chaseTick, extendSourcing, startSourcing } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, markSent, mkPartner, mkRfq, route, withTenant, workWeek, world, type World } from './service-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];

// Qatar is UTC+3, Friday and Saturday are off, 08:00 to 17:00. Thursday 3 Dec 2026 15:00 local = 12:00Z.
const THU_15 = new Date('2026-12-03T12:00:00Z');
const iso = (d: Date | string) => new Date(d).toISOString();

async function sentAt(tx: Tx, w: World, when: Date) {
  const rfq = await mkRfq(tx, w, 'FCL');
  const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
  const { drafted, deadline } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: when });
  await markSent(tx, drafted.find((d) => d.partnerId === partner)!.messageId, when);
  return { rfq, deadline };
}
const reminders = (tx: Tx, rfqId: string) => tx.query(`SELECT id FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_reminder'`, [rfqId]).then((r) => r.rows);

describe('waits count in working hours', () => {
  it('the partner deadline skips the weekend: Thursday 15:00 + 4 working hours = Sunday 10:00; extending counts the same way', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);
      await tx.query(`UPDATE company_setting SET rfq_wait_hours = 4`);
      const s = await sentAt(tx, w, THU_15);
      expect(iso(s.deadline!)).toBe('2026-12-06T07:00:00.000Z');
      expect(iso((await tx.query(`SELECT rfq_deadline FROM rfq WHERE id = $1`, [s.rfq.id])).rows[0]!.rfq_deadline)).toBe('2026-12-06T07:00:00.000Z');
      const ext = await extendSourcing(tx, `user:${w.user}`, s.rfq.id, { hours: 2, now: THU_15 });
      expect(iso(ext.deadline)).toBe('2026-12-06T09:00:00.000Z');          // from the deadline that is still ahead: Sun 10:00 + 2h = 12:00 local
    });
  });

  it('a holiday on the list is skipped by the deadline', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);
      await tx.query(`UPDATE company_setting SET rfq_wait_hours = 4`);
      await tx.query(`INSERT INTO company_holiday (tenant_id, day) VALUES (app_current_tenant(), '2026-12-06')`);
      const s = await sentAt(tx, w, THU_15);
      expect(iso(s.deadline!)).toBe('2026-12-07T07:00:00.000Z');           // Monday 10:00 local
    });
  });

  it('the first reminder is not drafted over the weekend: it falls due when the working hours have passed', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);
      await tx.query(`UPDATE company_setting SET rfq_wait_hours = 4`);
      const s = await sentAt(tx, w, THU_15);
      expect((await chaseTick(tx, new Date('2026-12-03T14:30:00Z'))).reminded).toBe(0);   // Thursday 17:30 local: only two working hours so far
      expect((await chaseTick(tx, new Date('2026-12-05T12:00:00Z'))).reminded).toBe(0);   // Friday: a day off, a clock-hour wait would long be over
      expect((await chaseTick(tx, new Date('2026-12-06T06:59:00Z'))).reminded).toBe(0);   // Sunday 09:59
      expect((await chaseTick(tx, new Date('2026-12-06T07:00:00Z'))).reminded).toBe(1);   // Sunday 10:00: four working hours
      expect(await reminders(tx, s.rfq.id)).toHaveLength(1);
    });
  });

  it('a wait that ends when the day closes falls due at the next working start, never on a day off', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);
      await tx.query(`UPDATE company_setting SET rfq_wait_hours = 4`);
      const sent = new Date('2026-12-03T10:00:00Z');                                        // Thursday 13:00 local + 4h = 17:00 closing
      const s = await sentAt(tx, w, sent);
      expect((await chaseTick(tx, new Date('2026-12-03T14:30:00Z'))).reminded).toBe(0);   // 17:30 Thursday: the shop is shut
      expect((await chaseTick(tx, new Date('2026-12-05T05:00:00Z'))).reminded).toBe(0);   // Friday 08:00: a day off
      expect((await chaseTick(tx, new Date('2026-12-06T04:59:00Z'))).reminded).toBe(0);   // Sunday 07:59
      expect((await chaseTick(tx, new Date('2026-12-06T05:00:00Z'))).reminded).toBe(1);   // Sunday 08:00
      expect(await reminders(tx, s.rfq.id)).toHaveLength(1);
    });
  });

  it('the second reminder comes 72 working hours after the first: the weekend does not count', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await workWeek(tx);
      await tx.query(`UPDATE company_setting SET rfq_wait_hours = 4`);
      const s = await sentAt(tx, w, THU_15);
      const first = new Date('2026-12-06T07:00:00Z');                                       // Sunday 10:00 local
      await chaseTick(tx, first);
      await markSent(tx, (await reminders(tx, s.rfq.id))[0]!.id, first);
      // 72 working hours at 9 a day = 8 working days after Sunday 10:00: Sun 7h, Mon..Thu 36 (43), Sun 52, Mon 61, Tue 70, Wed +2 -> Wed 17 Dec 10:00 local
      expect((await chaseTick(tx, new Date('2026-12-16T06:59:00Z'))).reminded).toBe(0);
      expect((await chaseTick(tx, new Date('2026-12-16T07:00:00Z'))).reminded).toBe(1);
    });
  });
});
