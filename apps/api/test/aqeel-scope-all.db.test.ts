import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOLS } from '@spot/aqeel';
import { EXECUTORS, runIn, type AqeelUser } from '@spot/aqeel/service';
import { withTenant, type Tx } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser } from '../../../tools/dev/testkit.ts';

// Aqeel's find_rfqs takes a scope; the planner may still say 'all' (its prompt and cassettes are not touched: docs/DECISIONS.md "Accepted details").
// 'all' is read as "no extra narrowing". It must never widen what the asker may see: there is no "all RFQs" for anybody.
let T = '';
const db = <R>(fn: (tx: Tx) => Promise<R>) => withTenant(appDb(), T, fn);
let sara: AqeelUser, omar: AqeelUser, olga: AqeelUser, mina: AqeelUser, adam: AqeelUser, boss: AqeelUser;
const REF = { saras: 'RFQ-2026-6101', omars: 'RFQ-2026-6102', loose: 'RFQ-2026-6103', passedFromSara: 'RFQ-2026-6104', minasTeam: 'RFQ-2026-6105', olgas: 'RFQ-2026-6106', bossOwn: 'RFQ-2026-6107' };

const person = async (tx: Tx, role: AqeelUser['role'], name: string, extra = ''): Promise<AqeelUser> => {
  const id = await makeUser(tx, role);
  await tx.query(`UPDATE app_user SET display_name = $2 ${extra} WHERE id = $1`, [id, name]);
  return { id, role, language: 'en', alsoCoordinator: /also_coordinator/.test(extra) };
};

beforeAll(async () => {
  T = await makeCompany('Scope All Co');
  await db(async (tx) => {
    sara = await person(tx, 'coordinator', 'Sara Scope');
    omar = await person(tx, 'coordinator', 'Omar Scope');
    olga = await person(tx, 'owner', 'Olga Scope', ', also_coordinator = true');
    boss = await person(tx, 'owner', 'Boss Scope');
    adam = await person(tx, 'admin', 'Adam Scope');
    mina = await person(tx, 'manager', 'Mina Scope');
    await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [sara.id, mina.id]);
    await tx.query(`UPDATE company_setting SET managers_enabled = true`);
    await makeRfq(tx, { assignee: sara.id, createdBy: sara.id, reference: REF.saras });
    await makeRfq(tx, { assignee: omar.id, createdBy: omar.id, reference: REF.omars });
    await makeRfq(tx, { assignee: null, reference: REF.loose });
    await makeRfq(tx, { assignee: omar.id, createdBy: omar.id, reference: REF.passedFromSara });
    await tx.query(`UPDATE rfq SET passed_from_id = $2 WHERE reference = $1`, [REF.passedFromSara, sara.id]);
    await makeRfq(tx, { assignee: sara.id, createdBy: omar.id, reference: REF.minasTeam });
    await makeRfq(tx, { assignee: olga.id, createdBy: olga.id, reference: REF.olgas });
    await makeRfq(tx, { assignee: boss.id, createdBy: boss.id, reference: REF.bossOwn });   // an RFQ held by a plain Owner (not possible in the product; the rule must still hide it)
  });
});
afterAll(async () => { await closeDbs(); });

async function find(who: AqeelUser, args: Record<string, unknown>): Promise<string[]> {
  const parsed = TOOLS.find_rfqs.args.parse(args);
  const ctx = { tenantId: T, run: runIn(appDb(), T), user: who, lang: 'en' as const, now: new Date(), own: '', pasted: null, conversationId: '00000000-0000-4000-8000-000000000000', reader: null };
  const out = await EXECUTORS.find_rfqs(ctx, parsed);
  return ((out.data as { rfqs: Array<{ reference: string }> }).rfqs).map((r) => r.reference).sort();
}
const ALL = Object.values(REF);

describe('find_rfqs with scope "all": never an RFQ the asker may not see', () => {
  it('"all" is accepted as the planner may emit it, and is the same as no scope', async () => {
    expect(TOOLS.find_rfqs.args.parse({ scope: 'all' })).toEqual(TOOLS.find_rfqs.args.parse({}));
    expect(await find(sara, { scope: 'all' })).toEqual(await find(sara, {}));
  });
  it('a coordinator gets her own, the ones she passed on or created, and the unassigned: not a colleague\'s', async () => {
    const seen = await find(sara, { scope: 'all', limit: '10' });
    expect(seen).toEqual([REF.saras, REF.loose, REF.passedFromSara, REF.minasTeam].sort());
    for (const hidden of [REF.omars, REF.olgas, REF.bossOwn]) expect(seen).not.toContain(hidden);
    expect(await find(omar, { scope: 'all', limit: '10' })).not.toContain(REF.saras);
  });
  it('an Owner who is also a coordinator gets the coordinator view, not the company\'s RFQs', async () => {
    const seen = await find(olga, { scope: 'all', limit: '10' });
    expect(seen).toEqual([REF.olgas, REF.loose].sort());
    for (const hidden of [REF.saras, REF.omars, REF.passedFromSara, REF.minasTeam, REF.bossOwn]) expect(seen).not.toContain(hidden);
  });
  it('a manager gets only the RFQs of the coordinators they manage (not the unassigned, not another team\'s), and none when the Managers switch is off', async () => {
    expect(await find(mina, { scope: 'all', limit: '10' })).toEqual([REF.saras, REF.minasTeam].sort());
    await db((tx) => tx.query(`UPDATE company_setting SET managers_enabled = false`));
    try { expect(await find(mina, { scope: 'all', limit: '10' })).toEqual([]); }
    finally { await db((tx) => tx.query(`UPDATE company_setting SET managers_enabled = true`)); }
  });
  it('the Owner and the Admin get no RFQs at all', async () => {
    for (const who of [boss, adam]) {
      for (const args of [{ scope: 'all', limit: '10' }, { scope: 'all', status: 'open', limit: '10' }, { scope: 'all', text: 'RFQ', limit: '10' }]) {
        expect(await find(who, args), `${who.role} ${JSON.stringify(args)}`).toEqual([]);
      }
    }
    for (const r of ALL) expect(await find(boss, { scope: 'all', text: r })).toEqual([]);
  });
});
