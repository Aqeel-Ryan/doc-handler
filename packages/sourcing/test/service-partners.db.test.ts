import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addRoute, createPartner, getPartner, importPartners, listPartners, loadPortResolver, matchPartners, parsePartnerCsv, removeRoute, SourcingError, updatePartner } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, mkPartner, route, type World, withTenant, world } from './service-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
const H = 'partner,email,kind,country,language,contact,origin_country,origin_port,destination_country,destination_port,mode';

describe('importing partners', () => {
  it('reads port names through the company\'s port list, imports, and is idempotent: running the same file again changes nothing', async () => {
    const w = await world(worlds);
    const csv = [H,
      'Sino Lines,a@sino.example,shipping line,CN,ar,Mr Li,CN,Shanghai,QA,QAHMD,FCL',
      'Sino Lines,b@sino.example,shipping line,CN,ar,Mr Li,CN,CNSGH,QA,QAHMD,LCL',
      'Sky Cargo,s@sky.example,airline,DE,en,,DE,Frankfurt,QA,Doha,AIR',
      'Trucks R Us,t@trucks.example,trucker,TR,en,,TR,,QA,,FTL/LTL',
      'Bad Port,x@x.example,agent,,,,CN,Atlantis,QA,,FCL'].join('\n');
    const first = await as(w, async (tx) => {
      const parsed = parsePartnerCsv(csv, await loadPortResolver(tx));
      expect(parsed.problems.map((p) => p.line)).toEqual([6]);
      expect(parsed.rows.find((r) => r.name === 'Sky Cargo')).toMatchObject({ origin_locode: 'DEFRA', destination_locode: 'QADOH' });
      return importPartners(tx, parsed.rows, 'user:test', parsed.problems.length);
    });
    expect(first).toMatchObject({ partners_added: 3, partners_updated: 0, routes_added: 5, rows_skipped: 1 });
    const again = await as(w, async (tx) => importPartners(tx, parsePartnerCsv(csv, await loadPortResolver(tx)).rows, 'user:test', 1));
    expect(again).toMatchObject({ partners_added: 0, partners_updated: 0, routes_added: 0 });
    await as(w, async (tx) => {
      const list = await listPartners(tx);
      expect(list.map((p) => p.name)).toEqual(['Sino Lines', 'Sky Cargo', 'Trucks R Us']);
      const sino = list.find((p) => p.name === 'Sino Lines')!;
      expect(sino.emails.sort()).toEqual(['a@sino.example', 'b@sino.example']);   // merged into the one partner of that name
      expect(sino.language).toBe('ar');
      expect(sino.routes).toHaveLength(2);
      expect(list.find((p) => p.name === 'Trucks R Us')!.routes.map((r) => r.mode).sort()).toEqual(['FTL', 'LTL']);
      const audit = (await tx.query(`SELECT data FROM audit_entry WHERE action = 'partners.imported' ORDER BY id`)).rows;
      expect(audit).toHaveLength(2);
      expect(audit[0]!.data).toMatchObject({ partners_added: 3, routes_added: 5 });
    });
  });

  it('an existing partner of the same name (any case, any spacing) takes the new email and routes; a place that is not in the list is reported, not written', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await mkPartner(tx, { name: 'Gulf  Line', emails: ['old@gulf.example'] });
      const rows = parsePartnerCsv([H, 'gulf line,new@gulf.example,shipping line,AE,en,,CN,CNSGH,QA,,FCL'].join('\n')).rows;
      const r = await importPartners(tx, rows, 'user:test');
      expect(r).toMatchObject({ partners_added: 0, partners_updated: 1, routes_added: 1 });
      expect((await listPartners(tx))[0]!.emails.sort()).toEqual(['new@gulf.example', 'old@gulf.example']);
      const ghost = parsePartnerCsv([H, 'Ghost,g@x.example,agent,,,,CN,CNZZZ,QA,,FCL'].join('\n')).rows;
      const g = await importPartners(tx, ghost, 'user:test');
      expect(g).toMatchObject({ partners_added: 0, rows_skipped: 1 });
      expect(g.problems[0]).toMatchObject({ line: 2 });
      expect(await listPartners(tx)).toHaveLength(1);
    });
  });
});

describe('the partner list: create, change, routes', () => {
  it('validates, refuses a name that is taken (any case or spacing), and records who did what', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const p = await createPartner(tx, 'user:a', { name: ' Han   River ', emails: ['Rates@Han.example'], kind: 'agent', language: 'ar', country: 'korea' });
      expect(p).toMatchObject({ name: 'Han River', emails: ['rates@han.example'], language: 'ar', country: 'KR', active: true });
      const bad = (fn: () => Promise<unknown>, code: string, re: RegExp) => expect(fn()).rejects.toMatchObject({ code, message: expect.stringMatching(re) });
      await bad(() => createPartner(tx, 'user:a', { name: 'han river', emails: ['x@x.example'] }), 'conflict', /already has that name/);
      await bad(() => createPartner(tx, 'user:a', { name: 'X', emails: [] }), 'invalid', /at least one valid email/);
      await bad(() => createPartner(tx, 'user:a', { name: 'X', emails: ['nope'] }), 'invalid', /valid email/);
      await bad(() => createPartner(tx, 'user:a', { name: '  ', emails: ['x@x.example'] }), 'invalid', /needs a name/);
      await bad(() => createPartner(tx, 'user:a', { name: 'Y', emails: ['y@x.example'], language: 'fr' as never }), 'invalid', /en or ar/);
      await bad(() => createPartner(tx, 'user:a', { name: 'Y', emails: ['y@x.example'], kind: 'boat' as never }), 'invalid', /kind must be/);
      const other = await createPartner(tx, 'user:a', { name: 'Other', emails: ['o@x.example'] });
      await bad(() => updatePartner(tx, 'user:a', other.id, { name: 'HAN RIVER' }), 'conflict', /already has that name/);
      await bad(() => updatePartner(tx, 'user:a', other.id, { emails: [] }), 'invalid', /valid email/);
      await bad(() => updatePartner(tx, 'user:a', '00000000-0000-4000-8000-000000000000', { notes: 'x' }), 'not_found', /could not be found/);
      const upd = await updatePartner(tx, 'user:b', other.id, { name: 'Other Co', emails: ['a@o.example', 'b@o.example'], kind: 'co_loader', language: 'ar', contact_name: 'Zed', notes: 'slow in August', active: false });
      expect(upd).toMatchObject({ name: 'Other Co', kind: 'co_loader', language: 'ar', contact_name: 'Zed', active: false, emails: ['a@o.example', 'b@o.example'] });
      expect(await getPartner(tx, other.id)).toMatchObject({ name: 'Other Co' });
      const acts = (await tx.query(`SELECT actor, action FROM audit_entry WHERE entity = 'partner' ORDER BY id`)).rows.map((r) => `${r.actor} ${r.action}`);
      expect(acts).toEqual(['user:a partner.created', 'user:a partner.created', 'user:b partner.updated']);
    });
  });

  it('a route is never duplicated, a port must exist and lie in its country, and a route can be removed', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const id = await mkPartner(tx, {});
      const r = await addRoute(tx, 'user:a', id, route('CN', 'QA', 'FCL', 'CNSGH', 'QAHMD'));
      await expect(addRoute(tx, 'user:a', id, route('CN', 'QA', 'FCL', 'CNSGH', 'QAHMD'))).rejects.toMatchObject({ code: 'conflict' });
      await addRoute(tx, 'user:a', id, route('CN', 'QA', null));
      await expect(addRoute(tx, 'user:a', id, route('CN', 'QA', null))).rejects.toMatchObject({ code: 'conflict' });
      await expect(addRoute(tx, 'user:a', id, route('CN', 'QA', null, 'QAHMD'))).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/not in CN/) });
      await expect(addRoute(tx, 'user:a', id, route('CN', 'QA', null, 'CNZZZ'))).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/not in the places list/) });
      await expect(addRoute(tx, 'user:a', id, route('Narnia', 'QA'))).rejects.toMatchObject({ code: 'invalid' });
      await expect(addRoute(tx, 'user:a', id, { ...route('CN', 'QA'), mode: 'RAIL' as never })).rejects.toMatchObject({ code: 'invalid' });
      expect((await getPartner(tx, id))!.routes).toHaveLength(2);
      await removeRoute(tx, 'user:a', r.id);
      await expect(removeRoute(tx, 'user:a', r.id)).rejects.toBeInstanceOf(SourcingError);
      expect((await getPartner(tx, id))!.routes).toHaveLength(1);
    });
  });
});

describe('matching a lane to partners', () => {
  const lane = { mode: 'FCL' as const, originLocode: 'CNSGH', destLocode: 'QAHMD' };

  it('country match, port match, port mismatch, mode mismatch, null mode, inactive: each with its reason', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const byCountry = await mkPartner(tx, { name: 'By Country', routes: [route('CN', 'QA')] });
      const portOk = await mkPartner(tx, { name: 'Port Ok', routes: [route('CN', 'QA', 'FCL', 'CNSGH', 'QAHMD')] });
      const portBad = await mkPartner(tx, { name: 'Port Bad', routes: [route('CN', 'QA', 'FCL', 'CNNGB', null)] });
      const modeBad = await mkPartner(tx, { name: 'Mode Bad', routes: [route('CN', 'QA', 'LCL')] });
      const nullMode = await mkPartner(tx, { name: 'Null Mode', routes: [route('CN', 'QA', null, null, 'QAHMD')] });
      const wrongCountry = await mkPartner(tx, { name: 'Wrong Country', routes: [route('CN', 'AE')] });
      const off = await mkPartner(tx, { name: 'Switched Off', routes: [route('CN', 'QA')], active: false });
      const m = await matchPartners(tx, lane);
      expect(m.problem).toBeNull();
      expect(m.lane).toMatchObject({ origin: 'Shanghai', destination: 'Hamad', originCountry: 'CN', destCountry: 'QA' });
      expect(m.matches.map((x) => x.name)).toEqual(['By Country', 'Null Mode', 'Port Ok']);
      const reason = (id: string) => m.matches.find((x) => x.partnerId === id)!.reason;
      expect(reason(byCountry)).toBe('FCL Shanghai->Hamad: route CN->QA, any port, every mode');
      expect(reason(portOk)).toBe('FCL Shanghai->Hamad: route CN->QA, ports match at both ends, FCL only');
      expect(reason(nullMode)).toMatch(/destination port match, every mode/);
      expect(m.nearMisses.map((x) => x.name)).toEqual(['Mode Bad', 'Port Bad']);
      expect(m.nearMisses.find((x) => x.partnerId === modeBad)!.why).toBe('serves the countries (CN->QA) but serves CN->QA for LCL, not FCL');
      expect(m.nearMisses.find((x) => x.partnerId === portBad)!.why).toMatch(/its origin port is CNNGB, not CNSGH/);
      for (const id of [wrongCountry, off]) expect([...m.matches, ...m.nearMisses].some((x) => x.partnerId === id)).toBe(false);
    });
  });

  it('the best route is the one that says the most; a partner with a good route and a bad one is a match, not a near miss', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await mkPartner(tx, { name: 'Two Routes', routes: [route('CN', 'QA', 'LCL'), route('CN', 'QA', 'FCL', 'CNSGH'), route('CN', 'QA')] });
      const m = await matchPartners(tx, lane);
      expect(m.matches).toHaveLength(1);
      expect(m.matches[0]!.reason).toMatch(/origin port match, FCL only/);
      expect(m.nearMisses).toEqual([]);
    });
  });

  it('every mode has its own match: a partner for AIR is not offered an FCL lane', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await mkPartner(tx, { name: 'Airline', kind: 'airline', routes: [route('DE', 'QA', 'AIR')] });
      await mkPartner(tx, { name: 'Trucker', kind: 'haulier', routes: [route('TR', 'QA', 'FTL')] });
      expect((await matchPartners(tx, { mode: 'AIR', originLocode: 'DEFRA', destLocode: 'QADOH' })).matches.map((x) => x.name)).toEqual(['Airline']);
      expect((await matchPartners(tx, { mode: 'FTL', originLocode: 'TRIST', destLocode: 'QADOH' })).matches.map((x) => x.name)).toEqual(['Trucker']);
      const ltl = await matchPartners(tx, { mode: 'LTL', originLocode: 'TRIST', destLocode: 'QADOH' });
      expect(ltl.matches).toEqual([]);
      expect(ltl.nearMisses.map((x) => x.name)).toEqual(['Trucker']);
    });
  });

  it('a place that is not confirmed gives no match and says which place', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await mkPartner(tx, { routes: [route('CN', 'QA')] });
      const a = await matchPartners(tx, { ...lane, originLocode: null, originText: 'Shanghai' });
      expect(a.matches).toEqual([]);
      expect(a.problem).toBe('the origin (“Shanghai”) is not confirmed, so no partner can be matched: pick the place first.');
      const b = await matchPartners(tx, { ...lane, originLocode: null, destLocode: null, originText: 'x', destText: 'Doha port' });
      expect(b.problem).toMatch(/origin.*and the destination.*are not confirmed/);
    });
  });
});

describe('one company cannot see or touch another\'s partners', () => {
  it('lists, gets, matches, updates and routes of the first company are invisible to the second', async () => {
    const a = await world(worlds, 'Company A'), b = await world(worlds, 'Company B');
    const id = await as(a, (tx) => mkPartner(tx, { name: 'Shared Name', emails: ['x@shared.example'], routes: [route('CN', 'QA')] }));
    await as(b, async (tx) => {
      expect(await listPartners(tx)).toEqual([]);
      expect(await getPartner(tx, id)).toBeNull();
      expect((await matchPartners(tx, { mode: 'FCL', originLocode: 'CNSGH', destLocode: 'QAHMD' })).matches).toEqual([]);
      await expect(updatePartner(tx, 'user:b', id, { active: false })).rejects.toMatchObject({ code: 'not_found' });
      await expect(addRoute(tx, 'user:b', id, route('CN', 'QA', 'FCL'))).rejects.toMatchObject({ code: 'not_found' });
      // the same name is free in the other company
      expect((await createPartner(tx, 'user:b', { name: 'Shared Name', emails: ['y@shared.example'] })).id).not.toBe(id);
    });
    await as(a, async (tx) => { expect((await getPartner(tx, id))!.active).toBe(true); expect(await listPartners(tx)).toHaveLength(1); });
  });
});
