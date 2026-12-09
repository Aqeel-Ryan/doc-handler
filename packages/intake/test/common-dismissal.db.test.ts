import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany } from '../../../tools/dev/testkit.ts';
import { commonDismissalsOf, dismissCommon, loadWorkList, marksForPage, undismissCommon } from '../src/inbox/index.ts';

/** DECISION 40: in the COMMON mailbox "Not for us" removes the Possible RFQ for every coordinator, shows who dismissed it, and any coordinator can undo it for 12 hours (11 yes, 13 no). Stored: a keyed hash, who, when. */
afterAll(async () => { await closeDbs(); });

async function world() {
  const t = await makeCompany('Common Dismissal Co');
  const dom = `cd${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const user = async (email: string, name: string) => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES (app_current_tenant(), $1, $2, 'coordinator') RETURNING id`, [email, name])).rows[0].id as string;
    const sara = await user(`sara@${dom}`, 'Sara Khan'), omar = await user(`omar@${dom}`, 'Omar Ali');
    const common = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'common', 'imap', $2) RETURNING id`, [sara, `rfq@${dom}`])).rows[0].id as string;
    return { t, dom, sara, omar, common };
  });
}
const viewer = (id: string) => ({ userId: id, role: 'coordinator' as const, alsoCoordinator: false });
const PID = '5:9';

describe('the common mailbox: a shared "Not for us"', () => {
  it('before: both coordinators see the Possible RFQ; after Sara dismisses it neither does, and the row says who; Omar can undo it at 11 hours and nobody can at 13', async () => {
    const w = await world();
    const t0 = new Date();
    // a lane question from a stranger is a live Possible RFQ (a sign of a request the rules do not settle)
    const itemSubject = 'Do you ship to Dar es Salaam?';
    const list = (who: string, now: Date) => withTenant(appDb(), w.t, (tx) => marksForPage(tx, { now, userId: who, viewer: viewer(who), mailboxId: w.common, provider: 'imap', mailboxKind: 'common', mailboxAddress: `rfq@${w.dom}`, items: [{ id: 'aW5ib3g.5.9', threadId: null, subject: itemSubject, from: 'x@elsewhere.test' }] }));
    expect((await list(w.sara, t0)).get('aW5ib3g.5.9')?.possible).toBeTruthy();
    expect((await list(w.omar, t0)).get('aW5ib3g.5.9')?.possible).toBeTruthy();
    await withTenant(appDb(), w.t, (tx) => dismissCommon(tx, w.sara, w.common, PID));
    for (const who of [w.sara, w.omar]) {
      const m = (await list(who, t0)).get('aW5ib3g.5.9');
      expect(m?.possible, 'removed for everyone').toBeUndefined();
      expect(m?.dismissed).toMatchObject({ by: 'Sara Khan', canUndo: true });
    }
    // what is stored: a keyed hash, who and when: no sender, subject or text
    await withTenant(appDb(), w.t, async (tx) => {
      const rows = (await tx.query(`SELECT * FROM common_dismissal`)).rows;
      expect(rows).toHaveLength(1);
      expect(Object.keys(rows[0]).sort()).toEqual(['dismissed_at', 'dismissed_by', 'key_hash', 'tenant_id']);
      expect(rows[0].key_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(rows)).not.toMatch(/Shanghai|elsewhere/);
    });
    const at = (h: number) => new Date(t0.getTime() + h * 3_600_000);
    expect((await withTenant(appDb(), w.t, (tx) => commonDismissalsOf(tx, w.common, [PID], at(11)))).get(PID)?.canUndo).toBe(true);
    expect((await withTenant(appDb(), w.t, (tx) => commonDismissalsOf(tx, w.common, [PID], at(13)))).get(PID)?.canUndo).toBe(false);
    expect(await withTenant(appDb(), w.t, (tx) => undismissCommon(tx, w.common, PID, at(13)))).toBe('expired');   // the Undo is gone
    expect(await withTenant(appDb(), w.t, (tx) => undismissCommon(tx, w.common, PID, at(11)))).toBe('undone');   // a second coordinator's undo at 11 hours (any coordinator may)
    expect((await list(w.omar, t0)).get('aW5ib3g.5.9')?.possible).toBeTruthy();
  });
});

describe('the count on the Possible RFQs button (round 5.4, P4)', () => {
  it('a stored mark in the common mailbox that somebody said "Not for us" to is counted for nobody; Undo brings it back into the count', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, (tx) => tx.query(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, reason, signs) VALUES (app_current_tenant(), $1, 'cnt-1', 'other', 'x', '{route,price_ask}')`, [w.common]));
    const count = (who: string) => withTenant(appDb(), w.t, async (tx) => (await loadWorkList(tx, viewer(who), { folder: 'needs_me' })).possible);
    expect(await count(w.sara)).toEqual({ strong: 1, other: 0 });
    expect(await count(w.omar)).toEqual({ strong: 1, other: 0 });
    await withTenant(appDb(), w.t, (tx) => dismissCommon(tx, w.sara, w.common, 'cnt-1'));
    expect(await count(w.sara)).toEqual({ strong: 0, other: 0 });
    expect(await count(w.omar)).toEqual({ strong: 0, other: 0 });   // the dismissal is everybody's
    expect(await withTenant(appDb(), w.t, (tx) => undismissCommon(tx, w.common, 'cnt-1', new Date()))).toBe('undone');
    expect(await count(w.omar)).toEqual({ strong: 1, other: 0 });
  });
});
