import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { digestText, lastFinishedWeek, lclDigestTenant } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, mkRfq, NOW, sentQuote, withTenant, world, type World } from './kit.ts';

// DECISIONS 50 and 51: the weekly LCL digest. A per-user switch, OFF until the person answers; a TEXT (no price) for that person's OWN LCL RFQs quoted or won in the finished week; an alert;
// nothing is sent and no mailbox is touched. Another person's switch and answer are never read for them.
const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const JOB = new Date('2026-11-18T08:00:00Z');   // a Wednesday: the finished week is 2026-11-09 to 2026-11-15, and NOW (Thursday 12 Nov) is in it
const ADDRESS = 'ops@colleague-inside.test';
const addDomain = (tx: Tx) => tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), 'colleague-inside.test') ON CONFLICT DO NOTHING`);

async function omarOf(tx: Tx): Promise<string> {
  return (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), $1, 'Omar Coordinator', 'coordinator', 'omar') RETURNING id`, [`omar-${Math.random().toString(36).slice(2, 8)}@x.test`])).rows[0].id as string;
}
const choose = (tx: Tx, userId: string, value: string, answeredAt = '2026-11-10T09:00:00Z') =>
  tx.query(`INSERT INTO user_choice (tenant_id, user_id, key, value, answered_at) VALUES (app_current_tenant(), $1, 'lcl_digest', $2, $3) ON CONFLICT (tenant_id, user_id, key) DO UPDATE SET value = EXCLUDED.value, answered_at = EXCLUDED.answered_at`, [userId, value, answeredAt]);
const address = async (tx: Tx, userId: string, to = ADDRESS) => { await addDomain(tx); return tx.query(`INSERT INTO lcl_digest_setting (tenant_id, user_id, to_addr) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id, user_id) DO UPDATE SET to_addr = EXCLUDED.to_addr`, [userId, to]); };
const digests = (tx: Tx) => tx.query(`SELECT *, to_char(week_start, 'YYYY-MM-DD') AS ws FROM lcl_digest ORDER BY created_at, id`).then((r) => r.rows);
const alertsOf = (tx: Tx, userId: string) => tx.query(`SELECT text FROM alert WHERE user_id = $1 AND kind = 'lcl_digest_ready'`, [userId]).then((r) => r.rows);
/** An LCL RFQ held by `userId`, with a quotation sent at `sentAt` (cost and markup that must never appear in the digest). */
async function lclRfq(tx: Tx, w: World, userId: string, sentAt = NOW) {
  const r = await mkRfq(tx, w, 'LCL');
  if (userId !== w.user) await tx.query(`UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [r.id, userId]);
  await sentQuote(tx, w, r.id, { sentAt, validUntil: '2099-12-31', cost: 4321, markup: 17 });
  return r;
}

describe('the pure parts', () => {
  it('the finished week is the Monday-to-Sunday week before the one the day is in, in the company time zone', () => {
    expect(lastFinishedWeek(new Date('2026-11-18T08:00:00Z'), 'Asia/Qatar')).toEqual({ start: '2026-11-09', end: '2026-11-15' });
    expect(lastFinishedWeek(new Date('2026-11-16T00:30:00Z'), 'Asia/Qatar')).toEqual({ start: '2026-11-09', end: '2026-11-15' });   // Monday morning in Qatar
    expect(lastFinishedWeek(new Date('2026-11-15T22:00:00Z'), 'Asia/Qatar')).toEqual({ start: '2026-11-09', end: '2026-11-15' });   // 01:00 Monday in Qatar is still Sunday evening in UTC
    expect(lastFinishedWeek(new Date('2026-11-15T22:00:00Z'), 'UTC')).toEqual({ start: '2026-11-02', end: '2026-11-08' });
  });
  it('the text lists by lane and has no price field to print', () => {
    const t = digestText({ start: '2026-11-09', end: '2026-11-15' }, [
      { reference: 'RFQ-2026-0002', what: 'won', lane: 'Shanghai to Hamad', cbm: 7.5, kg: 3000, ready: '2026-12-20', stage: 'closed' },
      { reference: 'RFQ-2026-0001', what: 'quoted', lane: 'Shanghai to Hamad', cbm: null, kg: null, ready: null, stage: 'awaiting' },
      { reference: 'RFQ-2026-0003', what: 'quoted', lane: 'Ningbo to Doha', cbm: 2, kg: 800, ready: '2026-12-01', stage: 'awaiting' },
    ]);
    expect(t.subject).toBe('LCL RFQs, week of 2026-11-09');
    expect(t.body.indexOf('Ningbo to Doha')).toBeLessThan(t.body.indexOf('Shanghai to Hamad'));
    expect(t.body).toContain('- RFQ-2026-0001: quoted; volume not stated; weight not stated; ready not stated; stage awaiting');
    expect(t.body).toContain('- RFQ-2026-0002: won; 7.5 cbm; 3,000 kg; ready 2026-12-20; stage closed');
    expect(t.body).toContain('3 RFQs.');
  });
});

describe('the switch is off by default and one person never changes another', () => {
  it('no answer, or "off", or "on" without an address: nothing is made, nobody is alerted', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await lclRfq(tx, w, w.user);
      expect(await lclDigestTenant(tx, JOB)).toBe(0);   // never asked
      await choose(tx, w.user, 'on');
      expect(await lclDigestTenant(tx, JOB)).toBe(0);   // on, but nowhere to address it
      await choose(tx, w.user, 'off'); await address(tx, w.user);
      expect(await lclDigestTenant(tx, JOB)).toBe(0);   // answered off
      expect(await digests(tx)).toHaveLength(0);
      expect(await alertsOf(tx, w.user)).toHaveLength(0);
    });
  });

  it('on with an address: ONE text with the person\'s own LCL RFQs, no price, one alert; the same pass again changes nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await lclRfq(tx, w, w.user);
      await choose(tx, w.user, 'on'); await address(tx, w.user);
      expect(await lclDigestTenant(tx, JOB)).toBe(1);
      const d = await digests(tx);
      expect(d).toHaveLength(1);
      expect(d[0]).toMatchObject({ user_id: w.user, to_addr: ADDRESS, rfq_count: 1, subject: 'LCL RFQs, week of 2026-11-09' });
      expect(d[0].ws).toBe('2026-11-09');
      expect(d[0].body).toContain(r.reference);
      expect(d[0].body).toMatch(/quoted; 7\.5 cbm; 3,000 kg; ready 2026-12-20; stage awaiting/);
      // NO price, cost, markup, currency or customer name anywhere in the text
      for (const bad of ['4321', '4,321', '17', 'USD', 'cost', 'markup', 'margin', 'price', 'Zebrafinch', 'quillon']) expect(`${d[0].subject}\n${d[0].body}`.toLowerCase(), bad).not.toContain(bad.toLowerCase());
      expect(await alertsOf(tx, w.user)).toHaveLength(1);
      expect(await lclDigestTenant(tx, JOB)).toBe(0);
      expect(await lclDigestTenant(tx, new Date('2026-11-19T08:00:00Z'))).toBe(0);
      expect(await digests(tx)).toHaveLength(1);
      expect(await alertsOf(tx, w.user)).toHaveLength(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status IN ('sending', 'sent') AND kind <> 'quotation'`)).rows[0].n).toBe(0);   // nothing was sent or claimed by the job
    });
  });

  it('only OWN RFQs: another person\'s LCL RFQ is not in it, and their own switch decides about theirs: A on, B off; then B on; then A off', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const omar = await omarOf(tx);
      const mine = await lclRfq(tx, w, w.user);
      const his = await lclRfq(tx, w, omar);
      const fcl = await mkRfq(tx, w, 'FCL'); await sentQuote(tx, w, fcl.id, { sentAt: NOW, validUntil: '2099-12-31' });          // not LCL
      const old = await lclRfq(tx, w, w.user, new Date('2026-11-03T08:00:00Z'));                                                      // quoted the week before
      await choose(tx, w.user, 'on'); await address(tx, w.user);
      // B (omar) has not answered: nothing for him, and nothing about him in A's text
      expect(await lclDigestTenant(tx, JOB)).toBe(1);
      let d = await digests(tx);
      expect(d.map((x) => x.user_id)).toEqual([w.user]);
      expect(d[0].body).toContain(mine.reference);
      for (const other of [his.reference, fcl.reference, old.reference]) expect(d[0].body).not.toContain(other);
      expect(await alertsOf(tx, omar)).toHaveLength(0);
      const myId = d[0].id;
      // B answers on with his own address: his digest has only his RFQ; A's is untouched
      await choose(tx, omar, 'on'); await address(tx, omar, 'boss@colleague-inside.test');
      expect(await lclDigestTenant(tx, JOB)).toBe(1);
      d = await digests(tx);
      const hisDigest = d.find((x) => x.user_id === omar)!, myDigest = d.find((x) => x.user_id === w.user)!;
      expect(myDigest.id).toBe(myId);
      expect(hisDigest.body).toContain(his.reference);
      expect(hisDigest.body).not.toContain(mine.reference);
      expect(hisDigest.to_addr).toBe('boss@colleague-inside.test');
      expect(myDigest.to_addr).toBe(ADDRESS);
      // the week after: A has switched off, B has not. Both quoted another LCL RFQ that week: only B gets a text
      await choose(tx, w.user, 'off', '2026-11-20T09:00:00Z');
      await lclRfq(tx, w, w.user, new Date('2026-11-18T08:00:00Z')); await lclRfq(tx, w, omar, new Date('2026-11-18T08:00:00Z'));
      expect(await lclDigestTenant(tx, new Date('2026-11-25T08:00:00Z'))).toBe(1);
      expect((await digests(tx)).filter((x) => x.user_id === omar).map((x) => x.ws).sort()).toEqual(['2026-11-09', '2026-11-16']);
      expect((await digests(tx)).filter((x) => x.user_id === w.user).map((x) => x.ws)).toEqual(['2026-11-09']);   // A switched off: no second text
    });
  });

  it('a won RFQ of the week is listed as won; a person who switched on after the week ended gets nothing for it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await lclRfq(tx, w, w.user);
      await tx.query(`UPDATE rfq SET status = 'won', won_at = $2, stage = 'closed' WHERE id = $1`, [r.id, new Date('2026-11-14T08:00:00Z')]);
      await choose(tx, w.user, 'on', '2026-11-17T09:00:00Z'); await address(tx, w.user);   // answered AFTER the week ended
      expect(await lclDigestTenant(tx, JOB)).toBe(0);
      await choose(tx, w.user, 'on', '2026-11-12T09:00:00Z');                               // answered during the week
      expect(await lclDigestTenant(tx, JOB)).toBe(1);
      expect((await digests(tx))[0].body).toMatch(new RegExp(`${r.reference}: won;`));
    });
  });
});

describe('no customer name, and no stale address', () => {
  it('a place the customer typed (here a company name) is never copied: the port name, its code, or "unresolved place"', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await lclRfq(tx, w, w.user);
      await tx.query(`UPDATE rfq_lane SET origin_locode = NULL, origin_text = 'Zebrafinch Trading Company warehouse', dest_text = 'c/o Quillon Pemberton, Doha' WHERE rfq_id = $1`, [r.id]);
      await choose(tx, w.user, 'on'); await address(tx, w.user);
      expect(await lclDigestTenant(tx, JOB)).toBe(1);
      const body = (await digests(tx))[0].body as string;
      expect(body).toContain('unresolved place to');
      for (const bad of ['Zebrafinch', 'Quillon', 'Pemberton', 'warehouse', 'c/o']) expect(body).not.toContain(bad);
    });
  });
  it('an address that is no longer inside the company makes no digest', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await lclRfq(tx, w, w.user);
      await choose(tx, w.user, 'on'); await address(tx, w.user, 'someone@never-inside.test');
      expect(await lclDigestTenant(tx, JOB)).toBe(0);
      expect(await digests(tx)).toHaveLength(0);
    });
  });
});

describe('a deactivated person', () => {
  it('gets no digest', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await lclRfq(tx, w, w.user);
      await choose(tx, w.user, 'on'); await address(tx, w.user);
      await tx.query(`UPDATE app_user SET status = 'deactivated' WHERE id = $1`, [w.user]);
      expect(await lclDigestTenant(tx, JOB)).toBe(0);
    });
  });
});

describe('the job never sends', () => {
  it('the digest code holds no mail, no send, no compose and no transport (the worker proof is apps/api/test/no-auto-send.unit.test.ts)', () => {
    const t = fs.readFileSync(path.resolve(import.meta.dirname, '../src/service/lcl-digest.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(/@spot\/mail|sendRaw|sendMail|nodemailer|createTransport|compose|rfq_message|(?:FROM|INTO|UPDATE)\s+mailbox/i.test(t)).toBe(false);
  });
});
