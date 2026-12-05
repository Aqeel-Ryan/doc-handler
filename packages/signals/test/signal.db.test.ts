// rfq_signal (migration 0040) and the service: row-level security, the 300-character cap, no change or delete by the app role, one row per kind per mail, and what the panel is shown.
import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../db/src/index.ts';
import { appDb, closeDbs, makeCompany, makeRfq, ownerDb } from '../../../tools/dev/testkit.ts';
import { labelWords, moodForRfq, saveMood } from '../src/service/index.ts';
import type { MoodRead } from '../src/index.ts';

afterAll(closeDbs);
const read = (...labels: MoodRead['labels']): MoodRead => ({ labels, dropped: [], countUnverified: 0 });
const calm = read();

describe('rfq_signal', () => {
  it('is isolated by company: B sees none of A, and cannot write into A', async () => {
    const a = await makeCompany(), b = await makeCompany();
    const rfqA = await withTenant(appDb(), a, async (tx) => { const r = await makeRfq(tx); await saveMood(tx, { rfqId: r, mailRef: 'm1', read: read({ kind: 'urgent', sentence: 'We need this today.' }) }); return r; });
    await withTenant(appDb(), b, async (tx) => {
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_signal`)).rows[0].n).toBe(0);
      expect(await moodForRfq(tx, rfqA)).toEqual([]);
      await expect(tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref) VALUES ($1, $2, 'urgent', 'x is urgent', 'm9')`, [a, rfqA])).rejects.toThrow(/row-level security/);
    });
    await withTenant(appDb(), b, async (tx) => {
      await expect(tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref) VALUES (app_current_tenant(), $1, 'urgent', 'x is urgent', 'm9')`, [rfqA])).rejects.toThrow(/foreign key/);
    });
    expect((await appDb().query(`SELECT count(*)::int AS n FROM rfq_signal`)).rows[0].n).toBe(0);   // no company set: fails closed
  });

  it('the sentence is capped at 300 characters by the database (300 is accepted, 301 is not)', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      await tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref) VALUES (app_current_tenant(), $1, 'urgent', $2, 'cap300')`, [r, 'a'.repeat(300)]);
      await expect(tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref) VALUES (app_current_tenant(), $1, 'unhappy', $2, 'cap301')`, [r, 'a'.repeat(301)])).rejects.toThrow(/rfq_signal_sentence_cap/);
    });
  });

  it('a label always carries its sentence, calm carries none, only a reminder carries a count, and a mail ref is an id (no address, no spaces)', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      const ins = (kind: string, sentence: string, ref: string, count: number | null = null) => tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref, reminder_count) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [r, kind, sentence, ref, count]);
      await expect(ins('urgent', '', 'm1')).rejects.toThrow(/rfq_signal_sentence_shown/);
    });
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      const ins = (kind: string, sentence: string, ref: string, count: number | null = null) => tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref, reminder_count) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [r, kind, sentence, ref, count]);
      await expect(ins('calm', 'x calm', 'm2')).rejects.toThrow(/rfq_signal_sentence_shown/);
    });
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      const ins = (kind: string, sentence: string, ref: string, count: number | null = null) => tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref, reminder_count) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [r, kind, sentence, ref, count]);
      await expect(ins('urgent', 'We need it', 'm3', 2)).rejects.toThrow(/rfq_signal_count_kind/);
    });
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      const ins = (kind: string, sentence: string, ref: string) => tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref) VALUES (app_current_tenant(), $1, $2, $3, $4)`, [r, kind, sentence, ref]);
      await expect(ins('urgent', 'We need it', 'boss@customer.example')).rejects.toThrow(/mail_ref/);
    });
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      await expect(tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref) VALUES (app_current_tenant(), $1, 'price_complaint', 'Too expensive', 'm5')`, [r])).rejects.toThrow(/rfq_signal_kind_check/);
    });
  });

  it('the app role can read and add but not change or delete (RLS applies to the owner role too, and the app has no grant)', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      await saveMood(tx, { rfqId: r, mailRef: 'm1', read: read({ kind: 'unhappy', sentence: 'We are very disappointed.' }) });
      await tx.query('SAVEPOINT u'); await expect(tx.query(`UPDATE rfq_signal SET sentence = 'changed'`)).rejects.toThrow(/permission denied/);
      await tx.query('ROLLBACK TO SAVEPOINT u');
      await tx.query('SAVEPOINT d'); await expect(tx.query(`DELETE FROM rfq_signal`)).rejects.toThrow(/permission denied/);
      await tx.query('ROLLBACK TO SAVEPOINT d');
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_signal`)).rows[0].n).toBe(1);
    });
    const g = (await ownerDb().query(`SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = 'rfq_signal' AND grantee = 'spot_app' ORDER BY 1`)).rows.map((x) => x.privilege_type);
    expect(g).toEqual(['INSERT', 'SELECT']);
    const rls = (await ownerDb().query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'rfq_signal'`)).rows[0];
    expect(rls).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it('keeps one row per kind per source mail: saving the same mail twice adds nothing', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      const first = await saveMood(tx, { rfqId: r, mailRef: 'm1', read: read({ kind: 'urgent', sentence: 'We need it today.' }, { kind: 'reminder', sentence: 'Second reminder.', reminderCount: 2 }) });
      expect(first).toBe(2);
      expect(await saveMood(tx, { rfqId: r, mailRef: 'm1', read: read({ kind: 'urgent', sentence: 'A different sentence.' }) })).toBe(0);
      expect((await tx.query(`SELECT sentence FROM rfq_signal WHERE kind = 'urgent'`)).rows).toEqual([{ sentence: 'We need it today.' }]);
      await expect(tx.query(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref) VALUES (app_current_tenant(), $1, 'urgent', 'dup sentence', 'm1')`, [r])).rejects.toThrow(/duplicate key/);
    });
  });

  it('saveMood refuses a mail ref that looks like an address or a subject, and no RFQ', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      await expect(saveMood(tx, { rfqId: r, mailRef: 'Re: your quote', read: calm })).rejects.toThrow(/mailRef/);
      await expect(saveMood(tx, { rfqId: r, mailRef: 'a@b.example', read: calm })).rejects.toThrow(/mailRef/);
      await expect(saveMood(tx, { rfqId: '', mailRef: 'm1', read: calm })).rejects.toThrow(/RFQ/);
    });
  });

  it('is removed with its RFQ (the cascade), and nothing else removes it', async () => {
    const a = await makeCompany();
    const r = await withTenant(appDb(), a, async (tx) => { const x = await makeRfq(tx); await saveMood(tx, { rfqId: x, mailRef: 'm1', read: read({ kind: 'urgent', sentence: 'We need it today.' }) }); return x; });
    await withTenant(ownerDb(), a, async (tx) => {
      await tx.query(`DELETE FROM rfq_lane WHERE rfq_id = $1`, [r]);
      await tx.query(`DELETE FROM rfq WHERE id = $1`, [r]);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_signal`)).rows[0].n).toBe(0);
    });
  });
});

describe('moodForRfq: what the panel shows', () => {
  it('shows the latest label of each kind with its sentence, in a fixed order, and never a label without a sentence', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      await saveMood(tx, { rfqId: r, mailRef: 'm1', read: read({ kind: 'reminder', sentence: 'This is a reminder.', reminderCount: 1 }, { kind: 'unhappy', sentence: 'We are disappointed.' }) });
      await saveMood(tx, { rfqId: r, mailRef: 'm2', read: read({ kind: 'reminder', sentence: 'Third reminder, please reply.', reminderCount: 3 }, { kind: 'urgent', sentence: 'It is urgent.' }) });
      const v = await moodForRfq(tx, r);
      expect(v.map((x) => [x.kind, x.label, x.sentence, x.reminderCount, x.mailRef])).toEqual([
        ['urgent', 'Urgent', 'It is urgent.', null, 'm2'],
        ['unhappy', 'Unhappy', 'We are disappointed.', null, 'm1'],
        ['reminder', 'Third reminder', 'Third reminder, please reply.', 3, 'm2'],
      ]);
      expect(v.every((x) => x.sentence.length > 0 && x.sentence.length <= 300)).toBe(true);
      expect(JSON.stringify(v)).not.toMatch(/@|subject/i);
    });
  });
  it('a newer mail read as calm hides the older labels; a newer label brings its kind back; a failed read (nothing saved) changes nothing', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const r = await makeRfq(tx);
      await saveMood(tx, { rfqId: r, mailRef: 'm1', read: read({ kind: 'unhappy', sentence: 'We are disappointed.' }) });
      expect((await moodForRfq(tx, r)).map((x) => x.kind)).toEqual(['unhappy']);
      // m2's reading failed: the caller saves nothing, the label stays
      expect((await moodForRfq(tx, r)).map((x) => x.kind)).toEqual(['unhappy']);
      await saveMood(tx, { rfqId: r, mailRef: 'm3', read: calm });
      expect(await moodForRfq(tx, r)).toEqual([]);
      await saveMood(tx, { rfqId: r, mailRef: 'm4', read: read({ kind: 'urgent', sentence: 'Please answer today, it is urgent.' }) });
      expect((await moodForRfq(tx, r)).map((x) => x.kind)).toEqual(['urgent']);   // the older unhappy stays hidden behind the calm mail
    });
  });
  it('an RFQ with nothing read shows nothing', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => { expect(await moodForRfq(tx, await makeRfq(tx))).toEqual([]); });
  });
  it('labelWords', () => {
    expect([labelWords('reminder', null), labelWords('reminder', 1), labelWords('reminder', 2), labelWords('reminder', 3), labelWords('reminder', 5), labelWords('urgent', null), labelWords('unhappy', null)])
      .toEqual(['Reminder', 'Reminder', 'Second reminder', 'Third reminder', 'Reminder 5', 'Urgent', 'Unhappy']);
  });
});
