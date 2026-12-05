import { afterAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import {
  actorMayDecide, assertCanSend, blockedRouteCountries, decideHit, getHit, hitBlocks, importList, listsStatus, NO_LISTS_LINE, NO_REVIEWER_LINE, noReviewerNamed, partiesOfRfq, sanctionsGuard, SanctionsBlocked, SanctionsError, sanctionsStatus,
  screenCustomer, screenPartner, screenRfq,
} from '../src/service/index.ts';

const worlds: string[] = [];
const enc = (s: string) => new TextEncoder().encode(s);
const NOW = new Date('2026-11-12T08:00:00Z');
const CSV_HEAD = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks';
const list = (...rows: string[]) => enc([CSV_HEAD, ...rows].join('\n'));
const RASHID = 'SYN-1,individual,Mohammed Al Rashid,محمد الراشد,Abu Rashid,QA,1970-01-01,P1234567,SYNTHETIC entry for tests';

/** `owner` here is the sanctions REVIEWER the Owner named (a coordinator): the one who decides. `boss` is the Owner by role, `admin` and `manager` the other roles: none of them may decide. */
interface World { t: string; owner: string; sara: string; boss: string; admin: string; manager: string; ownerActor: string; saraActor: string }
async function world(name = 'Sanctions Test Co'): Promise<World> {
  const t = await makeCompany(name);
  worlds.push(t);
  return withTenant(appDb(), t, async (tx) => {
    const owner = await makeUser(tx, 'coordinator', 'reviewer'), sara = await makeUser(tx, 'coordinator', 'sara');
    await tx.query(`UPDATE app_user SET sanctions_reviewer = true WHERE id = $1`, [owner]);
    const [boss, admin, manager] = [await makeUser(tx, 'owner'), await makeUser(tx, 'admin'), await makeUser(tx, 'manager')];
    return { t, owner, sara, boss, admin, manager, ownerActor: `user:${owner}`, saraActor: `user:${sara}` };
  });
}
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const customer = async (tx: Tx, name: string, contacts: string[] = []) => {
  const id = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), $1, lower($1)) RETURNING id`, [name])).rows[0].id as string;
  for (const c of contacts) await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name) VALUES (app_current_tenant(), $1, $2)`, [id, c]);
  return id;
};
const rfqFor = async (tx: Tx, customerId: string | null, o: { assignee?: string } = {}) => {
  const id = await makeRfq(tx, { assignee: o.assignee ?? null });
  if (customerId) await tx.query(`UPDATE rfq SET customer_id = $2 WHERE id = $1`, [id, customerId]);
  return id;
};
let pn = 0;
const partner = async (tx: Tx, name: string) => (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), $1, lower($1), ARRAY[$2]) RETURNING id`, [name, `p${++pn}@partner.example`])).rows[0].id as string;
const askPartner = (tx: Tx, rfqId: string, partnerId: string) => tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, partner_id, created_by) VALUES (app_current_tenant(), $1, 'partner_request', 'draft', $2, 'user:test')`, [rfqId, partnerId]);
const load = (tx: Tx, w: World, name: string, bytes: Uint8Array, o: { format?: 'csv' | 'json' | 'un_xml' | 'ofac_xml'; listDate?: string } = {}) => importList(tx, w.ownerActor, { name, format: o.format ?? 'csv', bytes, listDate: o.listDate, now: NOW });

afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, async (tx) => { await tx.query(`DELETE FROM rfq_lane`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test-sanctions'`).catch(() => undefined);
  await closeDbs();
});

describe('importing a list', () => {
  it('refuses the same file under the same name, refuses an older list, lets a newer one supersede (kept), and a file under another name is its own list', async () => {
    const w = await world();
    await as(w, async (tx) => {
      const a = await load(tx, w, 'Gulf Watch', list(RASHID), { listDate: '2026-11-01' });
      expect(a).toMatchObject({ entries: 1, supersedes: null, listDate: '2026-11-01' });
      await expect(load(tx, w, 'gulf watch', list(RASHID), { listDate: '2026-11-01' })).rejects.toMatchObject({ code: 'conflict' });
      await expect(load(tx, w, 'Gulf Watch', list(RASHID, 'SYN-2,entity,Other Co'), { listDate: '2026-10-01' })).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('older') });
      const b = await load(tx, w, 'Gulf Watch', list(RASHID, 'SYN-2,entity,Other Co'), { listDate: '2026-11-08' });
      expect(b.supersedes).toBe(a.listId);
      const rows = (await tx.query(`SELECT id, superseded_at FROM sanction_list WHERE name = 'Gulf Watch' ORDER BY imported_at`)).rows;
      expect(rows).toHaveLength(2);
      expect(rows[0].superseded_at).not.toBeNull();
      expect(rows[1].superseded_at).toBeNull();
      expect((await tx.query(`SELECT count(*)::int AS n FROM sanction_entry WHERE list_id = $1`, [a.listId])).rows[0].n).toBe(1);   // the old version keeps its entries
      const other = await load(tx, w, 'Other Watch', list(RASHID), { listDate: '2026-11-01' });
      expect(other.supersedes).toBeNull();
      expect((await listsStatus(tx, NOW)).lists.map((l) => l.name).sort()).toEqual(['Gulf Watch', 'Other Watch']);
      await expect(load(tx, w, 'Empty', enc('name\n'))).rejects.toBeInstanceOf(SanctionsError);
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'sanctions.list_imported'`)).rows[0].n).toBe(3);
    });
  });

  it('reads the XML layouts through the safe reader and takes the list date from the file', async () => {
    const w = await world();
    await as(w, async (tx) => {
      const sdn = '<sdnList><publshInformation><Publish_Date>11/10/2026</Publish_Date></publshInformation><sdnEntry><uid>9</uid><lastName>PHANTOM</lastName><firstName>OCEAN</firstName><sdnType>Vessel</sdnType></sdnEntry></sdnList>';
      const r = await load(tx, w, 'OFAC copy', enc(`<!DOCTYPE x [<!ENTITY a "b">]>${sdn}`), { format: 'ofac_xml' });
      expect(r).toMatchObject({ entries: 1, listDate: '2026-11-10' });
      expect((await tx.query(`SELECT type FROM sanction_entry WHERE list_id = $1`, [r.listId])).rows[0].type).toBe('vessel');
      await expect(load(tx, w, 'UN copy', enc(sdn), { format: 'un_xml' })).rejects.toMatchObject({ code: 'invalid' });
    });
  });

  it('lists status: age in days, stale past the company limit (default 7), noLists when nothing is loaded', async () => {
    const w = await world();
    await as(w, async (tx) => {
      const none = await listsStatus(tx, NOW);
      expect(none).toMatchObject({ noLists: true, maxAgeDays: 7, lists: [] });
      await load(tx, w, 'Fresh', list(RASHID), { listDate: '2026-11-10' });
      await load(tx, w, 'Old', list(RASHID), { listDate: '2026-10-20' });
      const s = await listsStatus(tx, NOW);
      expect(s.noLists).toBe(false);
      expect(s.lists.find((l) => l.name === 'Fresh')).toMatchObject({ ageDays: 2, stale: false });
      expect(s.lists.find((l) => l.name === 'Old')).toMatchObject({ ageDays: 23, stale: true });
      expect(s.staleLists.map((l) => l.name)).toEqual(['Old']);
      await tx.query(`UPDATE company_setting SET sanctions_max_age_days = 30`);
      expect((await listsStatus(tx, NOW)).staleLists).toHaveLength(0);
    });
  });
});

describe('screening an RFQ and the guard', () => {
  it('no lists: the exact line, nothing blocked, the screening says no_lists', async () => {
    const w = await world();
    await as(w, async (tx) => {
      const rfq = await rfqFor(tx, await customer(tx, 'Mohammed Al Rashid'));
      const r = await screenRfq(tx, w.saraActor, rfq, 'manual');
      expect(r.result).toBe('no_lists');
      const s = await sanctionsStatus(tx, rfq, NOW);
      expect(s).toMatchObject({ blocked: false, noLists: true, notScreenedLine: 'Sanctions lists are not loaded: this was not screened.', confirmedMatch: false, openHits: [] });
      expect(NO_LISTS_LINE).toBe(s.notScreenedLine);
      expect(await sanctionsGuard(tx, { rfqId: rfq, now: NOW })).toEqual({ ok: true, warnings: [], notScreened: NO_LISTS_LINE });
      await assertCanSend(tx, rfq, NOW);
    });
  });

  it('a customer, its contact, and a partner on the RFQ are screened; a hit blocks assertCanSend until it is decided; the guard says why', async () => {
    const w = await world();
    await as(w, async (tx) => {
      await load(tx, w, 'Gulf Watch', list(RASHID, 'SYN-2,entity,Northern Star Shipping,,Northstar,XX,,REG-1,Synthetic'), { listDate: '2026-11-10' });
      const cust = await customer(tx, 'Acme Trading', ['Muhammad Alrashid']);
      const rfq = await rfqFor(tx, cust);
      const p = await partner(tx, 'Northern Star Shipping Co');
      await askPartner(tx, rfq, p);
      expect((await partiesOfRfq(tx, rfq)).map((x) => `${x.role}:${x.subject.kind}`).sort()).toEqual(['customer:customer', 'partner:partner']);
      const r = await screenRfq(tx, w.saraActor, rfq, 'manual');
      expect(r).toMatchObject({ result: 'hits', open: 2, newHits: 2 });
      const s = await sanctionsStatus(tx, rfq, NOW);
      expect(s.blocked).toBe(true);
      expect(s.openHits.map((h) => [h.partyRole, h.listName, h.entryRef]).sort()).toEqual([['contact', 'Gulf Watch', 'SYN-1'], ['partner', 'Gulf Watch', 'SYN-2']]);
      expect(s.openHits[0]!.score).toBeGreaterThanOrEqual(0.88);
      expect(s.notScreenedLine).toBeNull();
      await expect(assertCanSend(tx, rfq, NOW)).rejects.toBeInstanceOf(SanctionsBlocked);
      const g = await sanctionsGuard(tx, { rfqId: rfq, now: NOW });
      expect(g).toMatchObject({ ok: false });
      if (!g.ok) expect(g.hits).toHaveLength(2);
      // one decided, one still open: still blocked
      await decideHit(tx, w.ownerActor, s.openHits[0]!.id, { decision: 'not_same', note: 'Different person, checked the passport.' });
      expect((await sanctionsStatus(tx, rfq, NOW)).blocked).toBe(true);
      await decideHit(tx, w.ownerActor, s.openHits[1]!.id, { decision: 'not_same', note: 'Different company, other registration.' });
      const after = await sanctionsGuard(tx, { rfqId: rfq, now: NOW });
      expect(after).toMatchObject({ ok: true });
      const h = await getHit(tx, s.openHits[0]!.id);
      expect(h).toMatchObject({ status: 'not_same', note: expect.stringContaining('Different') });
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'sanctions.hit_not_same'`)).rows[0].n).toBe(2);
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'sanctions.cleared'`, [rfq])).rows[0].n).toBe(2);
    });
  });

  it('a blocked send says so when nobody is named a reviewer: the coordinator is told to ask the Owner; with a reviewer named the line is absent', async () => {
    const w = await world();
    await as(w, async (tx) => {
      await load(tx, w, 'Gulf Watch', list(RASHID), { listDate: '2026-11-10' });
      const rfq = await rfqFor(tx, await customer(tx, 'Acme Trading', ['Muhammad Alrashid']));
      expect(await noReviewerNamed(tx)).toBe(false);   // the world names one reviewer
      const named = await sanctionsGuard(tx, { rfqId: rfq, now: NOW });
      expect(named).toMatchObject({ ok: false, noReviewer: false });
      if (!named.ok) expect(named.reason).not.toContain(NO_REVIEWER_LINE);
      await tx.query(`UPDATE app_user SET sanctions_reviewer = false`);
      expect(await noReviewerNamed(tx)).toBe(true);
      const g = await sanctionsGuard(tx, { rfqId: rfq, now: NOW });
      expect(g).toMatchObject({ ok: false, noReviewer: true });
      if (!g.ok) expect(g.reason.endsWith('No sanctions reviewer is named: ask the Owner.')).toBe(true);
    });
  });

  it('a cleared party is not asked again; a CHANGED entry asks again; a new list version with the same entry does not', async () => {
    const w = await world();
    await as(w, async (tx) => {
      await load(tx, w, 'Gulf Watch', list(RASHID), { listDate: '2026-11-01' });
      const rfq = await rfqFor(tx, await customer(tx, 'Muhammad Alrashid'));
      await screenRfq(tx, w.saraActor, rfq, 'manual');
      const hit = (await sanctionsStatus(tx, rfq, NOW)).openHits[0]!;
      await decideHit(tx, w.ownerActor, hit.id, { decision: 'not_same', note: 'Not him: a different date of birth.' });
      expect((await screenRfq(tx, w.saraActor, rfq, 'manual')).open).toBe(0);
      // a newer version of the list with the SAME entry (remarks differ, nothing identifying): not asked again
      await load(tx, w, 'Gulf Watch', list(RASHID.replace('SYNTHETIC entry for tests', 'new remarks')), { listDate: '2026-11-08' });
      expect((await sanctionsStatus(tx, rfq, NOW)).blocked).toBe(false);
      expect((await tx.query(`SELECT count(*)::int AS n FROM sanction_hit WHERE status = 'open'`)).rows[0].n).toBe(0);
      // the entry CHANGES (a new alias): asked again
      await load(tx, w, 'Gulf Watch', list(RASHID.replace('Abu Rashid', 'Abu Rashid|Rashid M')), { listDate: '2026-11-10' });
      const s = await sanctionsStatus(tx, rfq, NOW);
      expect(s.blocked).toBe(true);
      expect(s.openHits).toHaveLength(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM sanction_hit WHERE party_role = 'customer'`)).rows[0].n).toBe(2);
    });
  });

  it('a party that was corrected closes its open hit', async () => {
    const w = await world();
    await as(w, async (tx) => {
      await load(tx, w, 'Gulf Watch', list(RASHID), { listDate: '2026-11-10' });
      const cust = await customer(tx, 'Mohammed Al Rashid');
      const rfq = await rfqFor(tx, cust);
      await screenRfq(tx, w.saraActor, rfq, 'manual');
      expect((await sanctionsStatus(tx, rfq, NOW)).blocked).toBe(true);
      await tx.query(`UPDATE customer SET name = 'Zebrafinch Trading Company', name_norm = 'zebrafinch trading company' WHERE id = $1`, [cust]);
      const r = await screenCustomer(tx, w.saraActor, cust, 'rename');
      expect(r.open).toBe(0);
      const rows = (await tx.query(`SELECT status, note FROM sanction_hit`)).rows;
      expect(rows).toEqual([{ status: 'closed', note: expect.stringContaining('no longer matches') }]);
      expect((await sanctionsStatus(tx, rfq, NOW)).blocked).toBe(false);
    });
  });

  it('the route countries are checked against the Owner\'s own list (empty by default); a listed country opens the same review', async () => {
    const w = await world();
    await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('ZZAAA', 'ZZ', 'Testport', '1-------', 'test-sanctions'), ('QAHMD', 'QA', 'Hamad Test', '1-------', 'test-sanctions') ON CONFLICT DO NOTHING`);
    await as(w, async (tx) => {
      const rfq = await rfqFor(tx, null);
      await tx.query(`UPDATE rfq_lane SET origin_locode = 'ZZAAA', dest_locode = 'QAHMD' WHERE rfq_id = $1`, [rfq]);
      expect(await blockedRouteCountries(tx, rfq)).toEqual([]);
      expect((await screenRfq(tx, w.saraActor, rfq, 'manual')).open).toBe(0);
      await tx.query(`UPDATE company_setting SET blocked_countries = '{ZZ}'`);
      expect(await blockedRouteCountries(tx, rfq)).toEqual(['ZZ']);
      const r = await screenRfq(tx, w.saraActor, rfq, 'rfq_change');
      expect(r).toMatchObject({ open: 1, result: 'hits' });
      const s = await sanctionsStatus(tx, rfq, NOW);
      expect(s).toMatchObject({ blocked: true, noLists: true });
      expect(s.openHits[0]).toMatchObject({ partyRole: 'country', partyName: 'ZZ', entryName: 'ZZ', score: 1 });
      await decideHit(tx, w.ownerActor, s.openHits[0]!.id, { decision: 'not_same', note: 'The goods only transit, agreed by the Owner.' });
      expect((await screenRfq(tx, w.saraActor, rfq, 'manual')).open).toBe(0);
      // the Owner takes the country off the list: nothing left to ask
      await tx.query(`UPDATE company_setting SET blocked_countries = '{}'`);
      expect((await screenRfq(tx, w.saraActor, rfq, 'manual')).open).toBe(0);
      expect((await listsStatus(tx, NOW)).noLists).toBe(true);   // the bookkeeping list for country hits is never shown as a loaded list
    });
  });

  it('stale lists give a warning on every send, and never block', async () => {
    const w = await world();
    await as(w, async (tx) => {
      await load(tx, w, 'Gulf Watch', list(RASHID), { listDate: '2026-10-01' });
      const rfq = await rfqFor(tx, await customer(tx, 'Zebrafinch Trading'));
      for (let i = 0; i < 2; i++) {
        const g = await sanctionsGuard(tx, { rfqId: rfq, now: NOW });
        expect(g.ok).toBe(true);
        if (g.ok) { expect(g.warnings).toHaveLength(1); expect(g.warnings[0]).toMatch(/Gulf Watch.*42 days old.*7 days/); expect(g.notScreened).toBeNull(); }
      }
    });
  });

  it('fails closed for a hit whose subject kind it does not know', () => {
    expect(hitBlocks({ status: 'open', subjectKind: 'rfq' })).toBe(true);
    expect(hitBlocks({ status: 'confirmed', subjectKind: 'partner' })).toBe(true);
    expect(hitBlocks({ status: 'not_same', subjectKind: 'customer' })).toBe(false);
    expect(hitBlocks({ status: 'closed', subjectKind: 'customer' })).toBe(false);
    for (const status of ['open', 'not_same', 'closed', 'confirmed']) expect(hitBlocks({ status, subjectKind: 'vessel' })).toBe(true);
  });

  it('importing a list screens the open RFQs and every customer and partner not yet screened against it', async () => {
    const w = await world();
    await as(w, async (tx) => {
      const rfq = await rfqFor(tx, await customer(tx, 'Mohammed Rashid'));
      const lonely = await customer(tx, 'Muhammad Al-Rashid');
      const p = await partner(tx, 'Northern Star Shipping');
      const closed = await rfqFor(tx, await customer(tx, 'Mohammad Alrashid'));
      await tx.query(`UPDATE rfq SET status = 'lost', lost_reason = 'x' WHERE id = $1`, [closed]);
      const r = await load(tx, w, 'Gulf Watch', list(RASHID, 'SYN-2,entity,Northern Star Shipping'), { listDate: '2026-11-10' });
      expect(r.rescreened.rfqs).toBe(1);
      expect(r.rescreened.customers).toBe(2);   // the one with no RFQ and the closed RFQ's; the open RFQ's customer was screened with the RFQ
      expect(r.rescreened.partners).toBe(1);
      expect((await sanctionsStatus(tx, rfq, NOW)).blocked).toBe(true);
      expect((await tx.query(`SELECT count(*)::int AS n FROM sanction_hit WHERE subject_id = $1 AND status = 'open'`, [lonely])).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM sanction_hit WHERE subject_id = $1 AND status = 'open'`, [p])).rows[0].n).toBe(1);
      const scr = (await tx.query(`SELECT trigger, threshold, lists FROM sanction_screening WHERE subject_id = $1`, [lonely])).rows[0];
      expect(scr.trigger).toBe('list_import');
      expect(Number(scr.threshold)).toBe(0.88);
      expect(scr.lists[0]).toMatchObject({ name: 'Gulf Watch', list_date: '2026-11-10' });
      expect((await screenPartner(tx, w.saraActor, p, 'rename')).open).toBe(1);
    });
  });
});

describe('deciding a hit', () => {
  async function withHit(w: World) {
    return as(w, async (tx) => {
      await load(tx, w, 'Gulf Watch', list(RASHID), { listDate: '2026-11-10' });
      const rfq = await rfqFor(tx, await customer(tx, 'Mohammed Al Rashid'), { assignee: w.sara });
      await screenRfq(tx, w.saraActor, rfq, 'manual');
      return { rfq, hit: (await sanctionsStatus(tx, rfq, NOW)).openHits[0]! };
    });
  }

  it('only a reviewer the Owner named may clear a match: not another coordinator, not the Owner by role, not a manager, not the Admin; the note needs 10 characters', async () => {
    const w = await world();
    const { hit } = await withHit(w);
    await as(w, async (tx) => {
      expect(await actorMayDecide(tx, w.saraActor)).toBe(false);
      for (const id of [w.boss, w.admin, w.manager]) { expect(await actorMayDecide(tx, `user:${id}`)).toBe(false); await expect(decideHit(tx, `user:${id}`, hit.id, { decision: 'not_same', note: 'A perfectly good reason.' })).rejects.toMatchObject({ code: 'forbidden' }); }
      await tx.query(`UPDATE app_user SET also_coordinator = true WHERE id = $1`, [w.boss]);
      expect(await actorMayDecide(tx, `user:${w.boss}`)).toBe(false);   // marked also a coordinator is not named a reviewer
      await tx.query(`UPDATE app_user SET sanctions_reviewer = true WHERE id = $1`, [w.boss]);
      expect(await actorMayDecide(tx, `user:${w.boss}`)).toBe(true);    // named, and works RFQs
      await tx.query(`UPDATE app_user SET sanctions_reviewer = false, also_coordinator = false WHERE id = $1`, [w.boss]);
      await tx.query(`UPDATE app_user SET sanctions_reviewer = false WHERE id = $1`, [w.owner]);
      expect(await actorMayDecide(tx, w.ownerActor)).toBe(false);       // the reviewer is the only one who clears, and only while named
      await expect(decideHit(tx, w.saraActor, hit.id, { decision: 'not_same', note: 'A perfectly good reason.' })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(decideHit(tx, 'system:test', hit.id, { decision: 'not_same', note: 'A perfectly good reason.' })).rejects.toMatchObject({ code: 'forbidden' });
      await tx.query(`UPDATE app_user SET sanctions_reviewer = true WHERE id = $1`, [w.owner]);
      await expect(decideHit(tx, w.ownerActor, hit.id, { decision: 'not_same', note: 'too short' })).rejects.toMatchObject({ code: 'invalid' });
      await tx.query(`UPDATE app_user SET sanctions_reviewer = true WHERE id = $1`, [w.sara]);
      expect(await actorMayDecide(tx, w.saraActor)).toBe(true);
      await decideHit(tx, w.saraActor, hit.id, { decision: 'not_same', note: 'Named reviewer: a different person.' });
      await expect(decideHit(tx, w.ownerActor, hit.id, { decision: 'confirmed', note: 'Already decided before.' })).rejects.toMatchObject({ code: 'conflict' });
      expect((await getHit(tx, hit.id))).toMatchObject({ status: 'not_same', decidedBy: w.sara });
    });
  });

  it('a confirmed match stops the RFQ (paused, held_reason, timeline), alerts the named reviewers only (never the Owner), is audited, and keeps blocking', async () => {
    const w = await world();
    const { rfq, hit } = await withHit(w);
    await as(w, async (tx) => {
      await decideHit(tx, w.ownerActor, hit.id, { decision: 'confirmed', note: 'Same date of birth and passport.' });
      const r = (await tx.query(`SELECT status, held_reason FROM rfq WHERE id = $1`, [rfq])).rows[0];
      expect(r.status).toBe('paused');
      expect(r.held_reason).toMatch(/stopped/);
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind = 'sanctions.confirmed'`, [rfq])).rowCount).toBe(1);
      const alerts = (await tx.query(`SELECT user_id, kind, rfq_id, text FROM alert WHERE kind = 'sanctions' AND text LIKE '%confirmed%'`)).rows;
      expect(alerts.map((a) => a.user_id)).toEqual([w.owner]);   // the named reviewer only; never the Owner by role (w.boss), the Admin, a manager or an unnamed coordinator
      expect(alerts.every((a) => a.rfq_id === null)).toBe(true);                          // no RFQ link: the Owner cannot open RFQs
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'sanctions.hit_confirmed'`)).rows[0].n).toBe(1);
      const s = await sanctionsStatus(tx, rfq, NOW);
      expect(s).toMatchObject({ blocked: true, confirmedMatch: true, openHits: [] });
      expect(s.confirmedHits).toHaveLength(1);
      await expect(assertCanSend(tx, rfq, NOW)).rejects.toMatchObject({ confirmedMatch: true });
      const g = await sanctionsGuard(tx, { rfqId: rfq, now: NOW });
      expect(g.ok).toBe(false);
    });
  });
});

describe('each company has its own lists', () => {
  it('company B cannot see, screen against, or decide on company A\'s list and hits', async () => {
    const a = await world('Company A'), b = await world('Company B');
    const hitA = await as(a, async (tx) => {
      await load(tx, a, 'A Watch', list(RASHID), { listDate: '2026-11-10' });
      const rfq = await rfqFor(tx, await customer(tx, 'Mohammed Al Rashid'));
      await screenRfq(tx, a.saraActor, rfq, 'manual');
      return (await sanctionsStatus(tx, rfq, NOW)).openHits[0]!;
    });
    await as(b, async (tx) => {
      expect((await listsStatus(tx, NOW)).noLists).toBe(true);
      expect((await tx.query(`SELECT count(*)::int AS n FROM sanction_entry`)).rows[0].n).toBe(0);
      const rfq = await rfqFor(tx, await customer(tx, 'Mohammed Al Rashid'));
      expect(await screenRfq(tx, b.saraActor, rfq, 'manual')).toMatchObject({ result: 'no_lists', open: 0 });
      expect((await sanctionsStatus(tx, rfq, NOW)).blocked).toBe(false);
      expect(await getHit(tx, hitA.id)).toBeNull();
      await expect(decideHit(tx, b.ownerActor, hitA.id, { decision: 'not_same', note: 'Trying another company.' })).rejects.toMatchObject({ code: 'not_found' });
      // the same file under the same name in B is B's own list
      expect(await load(tx, b, 'A Watch', list(RASHID), { listDate: '2026-11-10' })).toMatchObject({ entries: 1 });
    });
  });
});
