import { afterAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { storeMailParties } from '../../intake/src/service/rfq-parties.ts';
import { importPartners, parsePartnerCsv } from '../../sourcing/src/service/partners.ts';
import { decideHit, getRfqParties, importList, openHitsOverview, partiesOfRfq, sanctionsStatus, screenPartner, screenRfq, setRfqParties } from '../src/service/index.ts';

const worlds: string[] = [];
const enc = (s: string) => new TextEncoder().encode(s);
const NOW = new Date('2026-11-12T08:00:00Z');
const HEAD = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks';
const BAD = 'SYN-1,entity,Zafar Shipping Holdings,,,QA,,,SYNTHETIC entry for tests';
interface World { t: string; owner: string; actor: string }
async function world(): Promise<World> {
  const t = await makeCompany('Parties Sanctions Co'); worlds.push(t);
  return withTenant(appDb(), t, async (tx) => { const owner = await makeUser(tx, 'coordinator', 'reviewer'); await tx.query(`UPDATE app_user SET sanctions_reviewer = true WHERE id = $1`, [owner]); return { t, owner, actor: `user:${owner}` }; });
}
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const load = (tx: Tx, w: World, rows: string[], date = '2026-11-01') => importList(tx, w.actor, { name: 'Gulf Watch', format: 'csv', bytes: enc([HEAD, ...rows].join('\n')), listDate: date, now: NOW });
afterAll(async () => { await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test-parties'`).catch(() => undefined); await closeDbs(); });

describe('the consignee, shipper and notify party', () => {
  it('are stored from a mail (source mail), editable by a person (source person), audited, on the timeline, and one per role', async () => {
    const w = await world();
    await as(w, async (tx) => {
      const rfq = await makeRfq(tx, { assignee: w.owner });
      expect(await storeMailParties(tx, rfq, [{ role: 'consignee', name: 'Al Noor Trading' }], 'system:intake')).toBe(1);
      expect(await storeMailParties(tx, rfq, [{ role: 'consignee', name: 'Other' }], 'system:intake')).toBe(0);   // one per role
      expect(await getRfqParties(tx, rfq)).toMatchObject([{ role: 'consignee', name: 'Al Noor Trading', source: 'mail', readBy: 'rules' }]);
      const out = await setRfqParties(tx, w.actor, rfq, { consignee: { name: 'Al Noor Trading Co', country: 'qa' }, notify: { name: 'Delta Logistics' } });
      expect(out.changed).toEqual(['consignee', 'notify']);
      expect(out.parties).toMatchObject([{ role: 'consignee', name: 'Al Noor Trading Co', country: 'QA', source: 'person', readBy: null }, { role: 'notify', name: 'Delta Logistics', source: 'person' }]);
      expect((await setRfqParties(tx, w.actor, rfq, { consignee: { name: 'Al Noor Trading Co', country: 'QA' } })).changed).toEqual([]);   // nothing changed, nothing written
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'rfq.parties_edited'`)).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.parties_edited'`, [rfq])).rows[0].n).toBe(1);
      await setRfqParties(tx, w.actor, rfq, { notify: null });
      expect((await getRfqParties(tx, rfq)).map((p) => p.role)).toEqual(['consignee']);
      await expect(setRfqParties(tx, w.actor, rfq, { shipper: { name: 'X', country: 'QAT' } })).rejects.toMatchObject({ code: 'invalid' });
      await expect(setRfqParties(tx, w.actor, '00000000-0000-0000-0000-000000000000', { shipper: { name: 'X' } })).rejects.toMatchObject({ code: 'not_found' });
    });
  });

  it('a listed name in ANY role opens a review for that role on the RFQ; clearing it is final; a changed list entry asks again; removing the party closes the review', async () => {
    const w = await world();
    await as(w, (tx) => load(tx, w, [BAD]));
    const rfq = await as(w, (tx) => makeRfq(tx, { assignee: w.owner }));
    // each step is its own request (its own transaction), as the API does it
    for (const role of ['consignee', 'shipper', 'notify'] as const) {
      await as(w, async (tx) => {
        const out = await setRfqParties(tx, w.actor, rfq, { [role]: { name: 'Zafar Shipping Holdings LLC' } });
        expect(out.screen?.newHits, role).toBe(1);
        expect((await sanctionsStatus(tx, rfq, NOW)).openHits.find((h) => h.partyRole === role)).toMatchObject({ subjectKind: 'rfq', partyName: 'Zafar Shipping Holdings LLC', rfqId: rfq });
      });
      if (role !== 'notify') await as(w, async (tx) => { await setRfqParties(tx, w.actor, rfq, { [role]: null }); expect((await sanctionsStatus(tx, rfq, NOW)).blocked, `${role} removed`).toBe(false); });
    }
    // notify is still open: clear it as not the same party; screening again does not ask again
    await as(w, async (tx) => {
      const open = (await sanctionsStatus(tx, rfq, NOW)).openHits[0]!;
      await decideHit(tx, w.actor, open.id, { decision: 'not_same', note: 'A different company with a similar name.' });
    });
    await as(w, async (tx) => { expect((await screenRfq(tx, w.actor, rfq, 'manual')).newHits).toBe(0); });
    await as(w, async (tx) => {
      expect((await setRfqParties(tx, w.actor, rfq, { notify: { name: 'Zafar Shipping Holdings LLC', country: 'AE' } })).screen?.newHits).toBe(0);
      expect((await sanctionsStatus(tx, rfq, NOW)).blocked).toBe(false);
    });
    // the listed entry changes (a newer list version): asked again
    await as(w, (tx) => load(tx, w, ['SYN-1,entity,Zafar Shipping Holdings,,,AE,,,the entry changed (another country)'], '2026-11-05'));
    await as(w, async (tx) => {
      // the import itself screened the open RFQ again and asked once more; a second screening adds nothing
      expect((await screenRfq(tx, w.actor, rfq, 'manual')).newHits).toBe(0);
      expect((await sanctionsStatus(tx, rfq, NOW)).openHits[0]).toMatchObject({ partyRole: 'notify' });
    });
  });

  it('a party country on the company blocked list opens a review; the role is shown; the party names are part of partiesOfRfq', async () => {
    const w = await world();
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET blocked_countries = '{ZZ}'`);
      const rfq = await makeRfq(tx, { assignee: w.owner });
      const out = await setRfqParties(tx, w.actor, rfq, { shipper: { name: 'Harmless Exports', country: 'zz' }, consignee: { name: 'Fine Co', country: 'QA' } });
      expect(out.screen?.newHits).toBe(1);
      const st = await sanctionsStatus(tx, rfq, NOW);
      expect(st.blocked).toBe(true);
      expect(st.openHits[0]).toMatchObject({ partyRole: 'shipper_country', partyName: 'ZZ', listName: '(blocked countries)' });
      expect((await partiesOfRfq(tx, rfq)).map((p) => p.role).sort()).toEqual(['consignee', 'shipper', 'shipper_country']);
      await setRfqParties(tx, w.actor, rfq, { shipper: { name: 'Harmless Exports', country: 'QA' } });
      expect((await sanctionsStatus(tx, rfq, NOW)).blocked).toBe(false);
    });
  });

  it('are isolated between companies', async () => {
    const a = await world(), b = await world();
    const rfq = await as(a, async (tx) => { const r = await makeRfq(tx, { assignee: a.owner }); await setRfqParties(tx, a.actor, r, { consignee: { name: 'Secret Co' } }); return r; });
    await as(b, async (tx) => {
      expect(await getRfqParties(tx, rfq)).toEqual([]);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_party`)).rows[0].n).toBe(0);
      await expect(setRfqParties(tx, b.actor, rfq, { consignee: null })).rejects.toMatchObject({ code: 'not_found' });
    });
  });
});

describe('partners screened at CSV import', () => {
  const H = 'partner,email,kind,country,language,contact';
  it('screens every partner the import added, counts hits, does not re-ask a cleared one, and lists the open hits for review', async () => {
    const w = await world();
    await as(w, async (tx) => {
      await load(tx, w, [BAD]);
      const csv = [H, 'Zafar Shipping Holdings,z@zafar.example,agent,QA,en,', 'Clean Lines,c@clean.example,agent,CN,en,'].join('\n');
      const run = async (text: string) => importPartners(tx, parsePartnerCsv(text).rows, w.actor, 0, async (id) => screenPartner(tx, w.actor, id, 'create'));
      const first = await run(csv);
      expect(first).toMatchObject({ partners_added: 2, screened: 2, hits: 1 });
      const overview = await openHitsOverview(tx);
      expect(overview).toHaveLength(1);
      expect(overview[0]).toMatchObject({ subjectKind: 'partner', partyRole: 'partner', subjectName: 'Zafar Shipping Holdings', rfqId: null });
      await decideHit(tx, w.actor, overview[0]!.id, { decision: 'not_same', note: 'A different company entirely.' });
      const again = await run(csv);   // the same file again: nothing added, nothing screened, nothing asked
      expect(again).toMatchObject({ partners_added: 0, screened: 0, hits: 0 });
      expect(await openHitsOverview(tx)).toHaveLength(0);
      const second = await run([H, 'Zafar Shipping Holdings Ltd,z2@zafar.example,agent,QA,en,'].join('\n'));   // a new name, listed again: it is a new partner, asked
      expect(second).toMatchObject({ partners_added: 1, screened: 1, hits: 1 });
    });
  });
  it('without a hook an import screens nothing (the result has no counts)', async () => {
    const w = await world();
    await as(w, async (tx) => { const r = await importPartners(tx, parsePartnerCsv([H, 'Plain Co,p@plain.example,agent,CN,en,'].join('\n')).rows, w.actor); expect(r.screened).toBeUndefined(); });
  });
});
