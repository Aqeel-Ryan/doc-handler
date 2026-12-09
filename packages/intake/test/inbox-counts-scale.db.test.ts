import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { legStatesMany, rfqVisibleSql, stateOfRow, viewerWorks, type LegRow, type LegState, type Viewer } from '@spot/kernel';
import { appDb, closeDbs, makeCompany, makeUser } from '../../../tools/dev/testkit.ts';
import { seedBulkRfqs } from '../../../tools/dev/bulk-rfqs.ts';
import { FACTS_SQL, QUOTATION_LAPSE_DAYS, SMART_FOLDERS, inSmartFolder, loadWorkList, rfqWork, workOf, type Work, type WorkFacts } from '../src/inbox/index.ts';
import { rfqReadiness, rfqReadinessMany } from '../src/service/readiness.ts';
import { colleagueCounts } from '../src/service/colleague.ts';

/**
 * Round 6.0: the folder counts (`GET /inbox/rfqs`, `counts`) are worked out in a handful of set-based reads, not several queries per RFQ (decision 61 is unchanged: the same facts, the same `workOf`).
 * 1. SCOPE EQUALITY: on a small seed the new `rfqWork` / `loadWorkList` give exactly what the old per-RFQ logic (kept below as the reference) gives, for a coordinator, a colleague, a manager and a plain
 *    owner: the same RFQs (decision 12: own and unassigned; a manager is shown nothing of the folders; nothing outside a person's scope) and the same work for each.
 * 2. TIMING GUARD: at 1,000 and 5,000 RFQs no count takes 2 s (the bound here is generous; the measured numbers are in docs/records/SPEED-5.4.md).
 */
afterAll(async () => { await closeDbs(); });

/** THE OLD LOGIC (before round 6.0), word for word: readiness and the booking legs asked once per RFQ. */
async function oldRfqWork(tx: any, viewer: Viewer, rfqIds: string[], now: Date): Promise<Map<string, Work>> {
  const out = new Map<string, Work>();
  const ids = [...new Set(rfqIds.map((x) => x.toLowerCase()))];
  if (!ids.length) return out;
  const visible = (await tx.query(`SELECT r.id FROM rfq r WHERE r.id = ANY($2::uuid[]) AND ${rfqVisibleSql(viewer, 1)}`, [viewer.userId, ids])).rows.map((r: any) => r.id as string);
  if (!visible.length) return out;
  const rows = (await tx.query(FACTS_SQL, [visible, now, QUOTATION_LAPSE_DAYS])).rows;
  const colleague = await colleagueCounts(tx, visible);
  const works = viewerWorks(viewer);
  for (const r of rows) {
    let needsCheck = false;
    if ((r.status === 'open' || r.status === 'paused') && !r.stands) {
      const readiness = await rfqReadiness(tx, r.id);
      needsCheck = !readiness.quotation.ok || r.reviews_open > 0 || r.email_unconfirmed === true;
    }
    const legs: LegState[] = [];
    if (r.status === 'won') for (const l of (await tx.query(`SELECT * FROM booking_leg WHERE rfq_id = $1 AND cancelled_at IS NULL AND generation = (SELECT max(generation) FROM booking_leg WHERE rfq_id = $1) ORDER BY created_at, id`, [r.id])).rows as LegRow[]) legs.push((await stateOfRow(tx, l)).state);
    const col = colleague.get(r.id);
    out.set(r.id, workOf({
      status: r.status, stage: r.stage, assigneeId: r.assignee_id ?? null, viewerId: viewer.userId, viewerWorks: works, passedOn: r.passed_on === true, needsCheck,
      quoteStands: r.stands === true, quoteEverSent: r.ever_sent === true,
      partnerDrafts: r.partner_drafts, partnerReminderDrafts: r.partner_reminders, customerReminderDrafts: r.customer_reminders,
      asked: r.asked, replied: Math.min(r.replied, r.asked), quotesIn: r.quotes_in, repliesNeedPerson: r.replies_need_person, imagesToConfirm: r.images_to_confirm, deadlinePassed: r.deadline_passed === true,
      chosen: r.chosen === true, quotationDraft: r.quotation_draft === true, approval: (r.approval ?? 'none') as WorkFacts['approval'], lapsesOn: r.lapses_on ?? null,
      customerAnswerOpen: r.answer_open === true, colleague: { waiting: col?.waiting ?? 0, replied: col?.replied ?? 0 }, legs, handoverDone: Number(r.handover_kinds) >= 2,
    }));
  }
  return out;
}
/** The old counts: the same row filter as loadWorkList, then the old work, then the five tests. */
async function oldCounts(tx: any, viewer: Viewer, now: Date): Promise<Record<string, number>> {
  const me = viewer.userId;
  const rows = (await tx.query(
    `SELECT r.id FROM rfq r WHERE ${rfqVisibleSql(viewer, 1)} AND (r.assignee_id IS NULL OR r.assignee_id = $1::uuid)
        AND (r.status IN ('open', 'paused') OR (r.status = 'won' AND r.passed_on_at IS NULL AND r.won_at > $2::timestamptz - interval '90 days')
          OR (r.status = 'won' AND r.assignee_id = $1::uuid AND r.passed_on_at > $2::timestamptz - interval '90 days'))`, [me, now])).rows;
  const work = await oldRfqWork(tx, viewer, rows.map((r: any) => r.id), now);
  const counts: Record<string, number> = Object.fromEntries(SMART_FOLDERS.map((f) => [f, 0]));
  for (const r of rows) { const w = work.get(r.id); if (w) for (const f of SMART_FOLDERS) if (inSmartFolder(w, f)) counts[f]!++; }
  return counts;
}

describe('the folder counts are set-based and equal the old per-RFQ logic', () => {
  it('on a seeded company: the same work for every RFQ and the same five counts, for a coordinator, a colleague, a manager and an owner', async () => {
    const t = await makeCompany('Counts Equality Co');
    const now = new Date();
    // ONE transaction, rolled back at the end: the seed (thousands of partner quotes and messages) must not stay in the database every other test file shares (it slowed the unlocode hook past its timeout, round 6.0)
    const ROLLBACK = new Error('rollback');
    await expect(withTenant(appDb(), t, async (tx) => {
      const sara = await makeUser(tx), omar = await makeUser(tx), manager = await makeUser(tx, 'manager'), owner = await makeUser(tx, 'owner');
      await seedBulkRfqs(tx, 240, { holder: sara, colleague: omar });
      // readiness variety: some RFQs lose their lane, some customer names are unconfirmed, some are paused
      await tx.query(`DELETE FROM rfq_lane WHERE rfq_id IN (SELECT id FROM rfq WHERE reference IN ('RFQ-2026-'||(100000+0), 'RFQ-2026-'||(100000+8), 'RFQ-2026-'||(100000+16), 'RFQ-2026-'||(100000+24)))`);
      await tx.query(`UPDATE customer SET name_confirmed = false WHERE name IN ('Bulk Customer 1', 'Bulk Customer 2')`);
      // hand-over variety (won RFQs): both documents done, one done, one done BEFORE the RFQ was won (does not count)
      await tx.query(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, at) SELECT app_current_tenant(), r.id, 'system:test', k, now() FROM rfq r, unnest(ARRAY['handover.operations', 'handover.accounts']) k WHERE r.status = 'won' AND r.reference IN (SELECT reference FROM rfq WHERE status = 'won' ORDER BY reference LIMIT 2)`);
      await tx.query(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, at) SELECT app_current_tenant(), r.id, 'system:test', 'handover.accounts', now() FROM rfq r WHERE r.status = 'won' ORDER BY r.reference DESC LIMIT 3`);
      await tx.query(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, at) SELECT app_current_tenant(), r.id, 'system:test', 'handover.operations', now() - interval '30 days' FROM rfq r WHERE r.status = 'won' ORDER BY r.reference DESC LIMIT 3`);
      await tx.query(`UPDATE rfq SET status = 'paused' WHERE reference IN ('RFQ-2026-'||(100000+9), 'RFQ-2026-'||(100000+17), 'RFQ-2026-'||(100000+33))`);
    const viewers: Array<[string, Viewer]> = [
      ['coordinator', { userId: sara, role: 'coordinator' }], ['colleague', { userId: omar, role: 'coordinator' }],
      ['manager', { userId: manager, role: 'manager' }], ['owner', { userId: owner, role: 'owner' }], ['owner also coordinator', { userId: owner, role: 'owner', alsoCoordinator: true }],
    ];
    for (const [label, v] of viewers) {
      {
        const all = (await tx.query(`SELECT id FROM rfq`)).rows.map((r) => r.id as string);
        const was = await oldRfqWork(tx, v, all, now);
        const is = await rfqWork(tx, v, all, { now });
        expect([...is.keys()].sort(), `${label}: the same RFQs in scope`).toEqual([...was.keys()].sort());
        for (const [id, w] of was) expect(is.get(id), `${label}: work of ${id}`).toEqual(w);
        const list = await loadWorkList(tx, v, { folder: 'needs_me', now });
        expect(list.counts, `${label}: counts`).toEqual(await oldCounts(tx, v, now));
        if (label === 'coordinator') expect(Object.values(list.counts).every((n) => n > 0)).toBe(true);   // the seed reaches every folder
        if (label === 'colleague') expect(list.counts.needs_me).toBeGreaterThan(0);
        if (label === 'manager' || label === 'owner') expect(Object.values(list.counts).reduce((a, b) => a + b, 0)).toBe(0);
        // a row's mails and chats are read for the page only, and are right
        for (const i of list.items) expect(i.mails).toBe(0);   // the bulk seed has no mail refs
      }
    }
    // the hand-over count of the set-based facts is the old per-RFQ sub-select's, for every RFQ
    {
      const ids = (await tx.query(`SELECT id FROM rfq`)).rows.map((r) => r.id as string);
      const facts = (await tx.query(FACTS_SQL, [ids, now, QUOTATION_LAPSE_DAYS])).rows;
      let some = 0;
      for (const r of facts) {
        const old = (await tx.query(`SELECT (SELECT count(DISTINCT x.k)::int FROM (
             SELECT f.handover_kind AS k FROM rfq_message m JOIN message_file f ON f.message_id = m.id AND f.tenant_id = m.tenant_id
              WHERE m.rfq_id = r.id AND m.kind = 'handover' AND m.status = 'sent' AND m.sent_at >= coalesce(r.won_at, '-infinity'::timestamptz) AND f.handover_kind IS NOT NULL
             UNION SELECT substr(e.kind, 10) FROM timeline_event e WHERE e.rfq_id = r.id AND e.kind IN ('handover.operations', 'handover.accounts') AND e.at >= coalesce(r.won_at, '-infinity'::timestamptz)) x) AS n FROM rfq r WHERE r.id = $1`, [r.id])).rows[0].n;
        expect(Number(r.handover_kinds)).toBe(Number(old));
        if (Number(old) > 0) some++;
      }
      expect(some).toBeGreaterThan(0);
    }
    // the batch readiness and leg readers answer exactly as the single ones, one RFQ at a time
    {
      const ids = (await tx.query(`SELECT id FROM rfq`)).rows.map((r) => r.id as string);
      const many = await rfqReadinessMany(tx, ids);
      for (const id of ids) expect(many.get(id)).toEqual(await rfqReadiness(tx, id));
      const legs = (await tx.query(`SELECT * FROM booking_leg`)).rows as LegRow[];
      expect(legs.length).toBeGreaterThan(0);
      const states = await legStatesMany(tx, legs);
      for (const l of legs) expect(states.get(l.id)).toBe((await stateOfRow(tx, l)).state);
    }
    throw ROLLBACK;
    })).rejects.toBe(ROLLBACK);
  }, 300_000);
});

// Opt-in (SCALE_TEST=1): 5,000 backdated RFQs in the database every other test file shares slows them and caused timeouts in the pipeline's database step (round 6.0). Run it by hand: SCALE_TEST=1 pnpm exec vitest run --project db packages/intake/test/inbox-counts-scale.db.test.ts
describe.skipIf(!process.env.SCALE_TEST)('timing guard: no count over the guard at 1,000 and 5,000 RFQs', () => {
  const GUARD_MS = 3000;   // generous: the target is 2 s and the measured numbers are well under it (a shared laptop, planner statistics of a fresh load); see SPEED-5.4.md
  for (const total of [1000, 5000]) {
    it(`${total} RFQs: all five counts (one loadWorkList per folder) and the work of a page`, async () => {
      const t = await makeCompany(`Counts Scale Co ${total}`);
      const { sara, omar } = await withTenant(appDb(), t, async (tx) => {
        const sara = await makeUser(tx), omar = await makeUser(tx);
        await seedBulkRfqs(tx, total, { holder: sara, colleague: omar });
        return { sara, omar };
      });
      const v: Viewer = { userId: sara, role: 'coordinator' };
      const timed = async <T>(f: () => Promise<T>): Promise<[T, number]> => { const a = performance.now(); const r = await f(); return [r, Math.round(performance.now() - a)]; };
      await withTenant(appDb(), t, (tx) => loadWorkList(tx, v, { folder: 'needs_me' }));   // warm-up, thrown away
      const lines: string[] = [];
      for (const folder of SMART_FOLDERS) {
        const [list, ms] = await timed(() => withTenant(appDb(), t, (tx) => loadWorkList(tx, v, { folder })));
        lines.push(`${folder} ${ms} ms (${list.items.length} rows, counts ${JSON.stringify(list.counts)})`);
        expect(ms, `/inbox/rfqs folder ${folder} at ${total}`).toBeLessThan(GUARD_MS);
        expect(Object.values(list.counts).reduce((a, b) => a + b, 0)).toBeGreaterThan(total * 0.5);
      }
      const ids = (await withTenant(appDb(), t, (tx) => tx.query(`SELECT id FROM rfq WHERE assignee_id = $1 ORDER BY created_at DESC LIMIT 100`, [sara]))).rows.map((r) => r.id as string);
      const [got, msWork] = await timed(() => withTenant(appDb(), t, (tx) => rfqWork(tx, v, ids)));
      lines.push(`work of 100 ids ${msWork} ms`);
      expect(got.size).toBe(100); expect(msWork).toBeLessThan(GUARD_MS);
      const [other, msOther] = await timed(() => withTenant(appDb(), t, (tx) => loadWorkList(tx, { userId: omar, role: 'coordinator' }, { folder: 'needs_me' })));
      lines.push(`colleague needs_me ${msOther} ms (counts ${JSON.stringify(other.counts)})`);
      expect(msOther).toBeLessThan(GUARD_MS);
      const [, msOld] = await timed(() => withTenant(appDb(), t, (tx) => oldCounts(tx, v, new Date())));   // for the record only: the old per-RFQ logic over the same data (no bound)
      lines.push(`(old per-RFQ logic, same data: ${msOld} ms)`);
      console.log(`COUNT TIMINGS ${total} RFQs:\n  ${lines.join('\n  ')}`);
    }, 600_000);
  }
});
