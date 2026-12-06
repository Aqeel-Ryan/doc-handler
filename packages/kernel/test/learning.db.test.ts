// LEARNED ENTRIES AND THE SUGGESTED STAGE (round L2; docs/plans/LEARNING.md section 8 as it applies; decisions 15 and 46), at the level of the kernel: recordReview is the only writer.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser } from '../../../tools/dev/testkit.ts';
import { demoteIdle, isBlank, listEntries, markVia, recordReview, revokeEntry, reviewAccuracy, setKindTrusted, setPaused, suggestionFor, withVia, REVIEW_KINDS, WIRED_KINDS, type LearnInput } from '../src/index.ts';

let A = '', B = '', u1 = '', u2 = '', ub = '';
const act = (id: string) => `user:${id}`;
const inA = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), A, fn);
const target = 'lane1.origin';
const place = (phrase: string, value: string, extra: Partial<LearnInput> = {}): LearnInput => ({ phrase, value, scope: { type: 'company', ref: '' }, target, mode: 'sea', ...extra });

/** An RFQ whose blind check does NOT withhold this entry (so a suggestion can be tested), or one that does. */
async function rfqFor(tx: Tx, entryId: string | null, blank = false): Promise<string> {
  for (let i = 0; i < 200; i++) { const id = await makeRfq(tx); if (!entryId || isBlank(entryId, id) === blank) return id; }
  throw new Error('no rfq found');
}
async function review(tx: Tx, user: string, rfq: string, phrase: string, value: string, o: { kind?: 'place'; learn?: Partial<LearnInput> } = {}) {
  return recordReview(tx, { kind: 'place', actor: act(user), field: 'locode', rfqId: rfq, systemAnswer: null, personAnswer: value, learn: place(phrase, value, o.learn) });
}
const entries = (tx: Tx) => tx.query(`SELECT * FROM learned_entry ORDER BY created_at`).then((r) => r.rows as Array<Record<string, any>>);
const suggest = (tx: Tx, user: string, rfq: string, phrase: string, over: Record<string, unknown> = {}) =>   // READ-ONLY unless `as: 'show'` says the person's screen displayed it
  suggestionFor(tx, { kind: 'place', field: 'locode', scope: { type: 'company', ref: '' }, mode: 'sea', phrase, rfqId: rfq, actor: act(user), target, resolves: async () => true, ...over } as never);

beforeAll(async () => {
  A = await makeCompany(); B = await makeCompany();
  await withTenant(appDb(), A, async (tx) => { u1 = await makeUser(tx, 'coordinator'); u2 = await makeUser(tx, 'coordinator'); });
  await withTenant(appDb(), B, async (tx) => { ub = await makeUser(tx, 'coordinator'); });
});
afterAll(closeDbs);

describe('an entry is made only by recordReview, from a real person', () => {
  it('a system actor makes no entry and no log row; a person on an RFQ makes one', async () => {
    await inA(async (tx) => {
      const rfq = await makeRfq(tx);
      expect(await recordReview(tx, { kind: 'place', actor: 'system:starter', field: 'locode', rfqId: rfq, personAnswer: 'AEJEA', learn: place('Starter Port', 'AEJEA') })).toBe(false);
      expect(await recordReview(tx, { kind: 'place', actor: 'sara', field: 'locode', rfqId: rfq, personAnswer: 'AEJEA', learn: place('Starter Port', 'AEJEA') })).toBe(false);
      expect(await entries(tx)).toHaveLength(0);
      expect(await review(tx, u1, rfq, 'Jebel Ali Port', 'AEJEA')).toBe(true);
      const e = await entries(tx);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ kind: 'place', state: 'learning', streak: 1, agreements: 1, created_by: u1, mode: 'sea', ctx_type: 'company' });
      expect(e[0]!.key_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(e[0]!.key_display).toBe('Jebel Ali Port');
    });
  });
  it('the database itself refuses an entry with no real creator', async () => {
    await inA(async (tx) => {
      await tx.query('SAVEPOINT a');
      await expect(tx.query(`INSERT INTO learned_entry (tenant_id, kind, ctx_type, key_hash, value, created_by) VALUES (app_current_tenant(), 'place', 'company', $1, '"X"', NULL)`, ['a'.repeat(64)])).rejects.toThrow();
      await tx.query('ROLLBACK TO a');
      await tx.query('SAVEPOINT b');
      await expect(tx.query(`INSERT INTO learned_entry (tenant_id, kind, ctx_type, key_hash, value, created_by) VALUES (app_current_tenant(), 'place', 'company', $1, '"X"', $2)`, ['b'.repeat(64), randomUUID()])).rejects.toThrow();
      await tx.query('ROLLBACK TO b');
    });
  });
  it('a review with no RFQ, a review from an Aqeel card and a kind that is not wired make no entry and change none', async () => {
    await inA(async (tx) => {
      const before = (await entries(tx)).length;
      await recordReview(tx, { kind: 'place', actor: act(u1), field: 'locode', rfqId: null, personAnswer: 'QADOH', learn: place('No Rfq Port', 'QADOH') });
      await withVia(async () => { markVia('aqeel'); await review(tx, u1, await makeRfq(tx), 'Aqeel Port', 'QADOH'); });
      for (const kind of ['coverage', 'markup', 'send', 'sanctions_decision', 'image_figures', 'second_lane'] as const)
        await recordReview(tx, { kind, actor: act(u1), field: 'x', rfqId: await makeRfq(tx), personAnswer: 'v', learn: place('Anything Goes', 'v') });
      expect((await entries(tx)).length).toBe(before);
    });
  });
});

describe('the suggested stage: exactly 3 agreeing reviews from 2 different RFQs, no correction', () => {
  const phrase = 'Khalifa Terminal';
  it('one RFQ counts ONCE toward agreeing reviews: three reviews of one RFQ are a streak of 1; the third different RFQ makes 3 and the value is suggested', async () => {
    await inA(async (tx) => {
      const one = await makeRfq(tx);
      for (let i = 0; i < 3; i++) await review(tx, u1, one, phrase, 'AEKHL');
      let e = (await entries(tx)).find((x) => x.key_display === phrase)!;
      expect(e).toMatchObject({ streak: 1, agreements: 1 });
      const probe = await rfqFor(tx, e.id);
      expect(await suggest(tx, u2, probe, phrase)).toBeNull();
      await review(tx, u1, await makeRfq(tx), phrase, 'AEKHL');
      e = (await entries(tx)).find((x) => x.key_display === phrase)!;
      expect(e.streak).toBe(2);
      expect(await suggest(tx, u2, probe, phrase)).toBeNull();
      await review(tx, u2, await makeRfq(tx), phrase, 'AEKHL');
      e = (await entries(tx)).find((x) => x.key_display === phrase)!;
      expect(e.streak).toBe(3);
      expect(new Set(e.streak_rfqs).size).toBe(3);
      expect(await suggest(tx, u2, probe, phrase)).toMatchObject({ value: 'AEKHL', recommended: true, from: 3 });
      await review(tx, u1, await makeRfq(tx), phrase, 'AEKHL');   // a fourth RFQ, so the later tests have a margin
    });
  });
  it('after exactly 3 agreeing reviews (3 different RFQs) the value is suggested; after 2 it is not', async () => {
    await inA(async (tx) => {
      const p = 'Sohar Harbour';
      await review(tx, u1, await makeRfq(tx), p, 'OMSOH');
      await review(tx, u1, await makeRfq(tx), p, 'OMSOH');
      let e = (await entries(tx)).find((x) => x.key_display === p)!;
      const probe = await rfqFor(tx, e.id);
      expect(await suggest(tx, u1, probe, p)).toBeNull();
      await review(tx, u2, await makeRfq(tx), p, 'OMSOH');
      e = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(e.streak).toBe(3);
      expect(await suggest(tx, u1, probe, p)).toMatchObject({ value: 'OMSOH', recommended: true, from: 3 });
    });
  });
  it('a correction resets the entry: streak 0, back to learning, not suggested until agreed again', async () => {
    await inA(async (tx) => {
      const p = 'Sohar Harbour';
      let e = (await entries(tx)).find((x) => x.key_display === p)!;
      await review(tx, u1, await makeRfq(tx), p, 'OMSLL');
      e = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(e).toMatchObject({ streak: 0, state: 'learning', corrections: 1, value: 'OMSLL' });
      expect(await suggest(tx, u1, await rfqFor(tx, e.id), p)).toBeNull();
    });
  });
  it('a value that was SHOWN and accepted is logged as accepted_as_shown, counts as accepted, and does not measure accuracy', async () => {
    await inA(async (tx) => {
      const p = 'Khalifa Terminal';
      const e0 = (await entries(tx)).find((x) => x.key_display === p)!;
      const rfq = await rfqFor(tx, e0.id);
      expect(await suggest(tx, u2, rfq, p)).not.toBeNull();   // a request for the list alone records nothing
      expect((await tx.query(`SELECT 1 FROM entry_use WHERE rfq_id = $1`, [rfq])).rowCount).toBe(0);
      const s = await suggest(tx, u2, rfq, p, { as: 'show' });   // the screen reports it drew it
      expect(s).not.toBeNull();
      const logBefore = Number((await tx.query(`SELECT max(id) AS m FROM review_log`)).rows[0].m ?? 0);
      await review(tx, u2, rfq, p, 'AEKHL');
      const row = (await tx.query(`SELECT basis, agreed, seen FROM review_log WHERE id > $1`, [logBefore])).rows[0]!;
      expect(row).toMatchObject({ basis: 'accepted_as_shown', agreed: null, seen: true });
      const e = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(e).toMatchObject({ accepted: e0.accepted + 1, measured_streak: e0.measured_streak, streak: e0.streak + 1 });
      expect((await tx.query(`SELECT status FROM entry_use WHERE entry_id = $1 AND rfq_id = $2`, [e.id, rfq])).rows[0]!.status).toBe('accepted');
      const acc = (await reviewAccuracy(tx)).find((r) => r.kind === 'place')!;
      expect(acc.acceptedAsShown).toBeGreaterThanOrEqual(1);
    });
  });
  it('editing a SHOWN value is a correction of the entry and of that use; it is never shown again on that RFQ', async () => {
    await inA(async (tx) => {
      const p = 'Khalifa Terminal';
      const e0 = (await entries(tx)).find((x) => x.key_display === p)!;
      const rfq = await rfqFor(tx, e0.id);
      expect(await suggest(tx, u1, rfq, p, { as: 'show' })).not.toBeNull();
      await review(tx, u1, rfq, p, 'AEAUH');
      const e = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(e).toMatchObject({ streak: 0, state: 'learning', corrections: e0.corrections + 1, value: 'AEAUH' });
      expect((await tx.query(`SELECT status FROM entry_use WHERE entry_id = $1 AND rfq_id = $2`, [e.id, rfq])).rows[0]!.status).toBe('corrected');
      await review(tx, u1, await makeRfq(tx), p, 'AEAUH'); await review(tx, u1, await makeRfq(tx), p, 'AEAUH'); await review(tx, u1, await makeRfq(tx), p, 'AEAUH');
      expect(await suggest(tx, u1, rfq, p)).toBeNull();      // corrected on this RFQ: not again here
    });
  });
});

describe('the blind check: one use in ten the field is left empty and the answer measures', () => {
  it('isBlank is deterministic from the entry id and the RFQ id, about one in ten; a blank use gets no suggestion and an agreeing answer is unseen', async () => {
    const ids = Array.from({ length: 2000 }, () => randomUUID());
    const e = randomUUID();
    const n = ids.filter((r) => isBlank(e, r)).length;
    expect(n).toBeGreaterThan(120); expect(n).toBeLessThan(290);
    expect(isBlank(e, ids[0]!)).toBe(isBlank(e, ids[0]!));
    await inA(async (tx) => {
      const p = 'Blind Bay';
      for (let i = 0; i < 3; i++) await review(tx, u1, await makeRfq(tx), p, 'KWSWK');
      const en = (await entries(tx)).find((x) => x.key_display === p)!;
      const blank = await rfqFor(tx, en.id, true);
      expect(await suggest(tx, u1, blank, p)).toBeNull();
      expect((await tx.query(`SELECT 1 FROM entry_use WHERE rfq_id = $1`, [blank])).rowCount).toBe(0);   // nothing was shown, so nothing is "seen"
      await review(tx, u1, blank, p, 'KWSWK');
      const after = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(after).toMatchObject({ measured_streak: en.measured_streak + 1, agreements_unseen: en.agreements_unseen + 1, accepted: 0 });
    });
  });
  it('a blind-check miss demotes a trusted entry', async () => {
    await inA(async (tx) => {
      await setKindTrusted(tx, { userId: u1 }, 'place', true);
      const p = 'Miss Marina';
      for (let i = 0; i < 25; i++) await review(tx, u1, await makeRfq(tx), p, 'OMMSQ');
      const en = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(en.state).toBe('trusted');
      const blank = await rfqFor(tx, en.id, true);
      await review(tx, u1, blank, p, 'OMSLL');
      expect((await entries(tx)).find((x) => x.key_display === p)).toMatchObject({ state: 'learning', streak: 0, measured_streak: 0, corrections: 1 });
      await setKindTrusted(tx, { userId: u1 }, 'place', false);
    });
  });
});

describe('the strict threshold only drops the mark, and only when the Owner has switched the kind on', () => {
  it('OFF by default: 40 measured agreements stay "recommended"; switched on they become trusted (no mark); switched off they go back', async () => {
    await inA(async (tx) => {
      const p = 'Strict Strait';
      // 1 creating review, then agreements the person did not see (the stage was reached but the screen showed nothing: a different screen)
      for (let i = 0; i < 25; i++) await review(tx, i % 2 ? u1 : u2, await makeRfq(tx), p, 'QAHMD');
      let e = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(e).toMatchObject({ state: 'learning', measured_streak: 24 });
      expect((await tx.query(`SELECT learning_trusted_kinds AS k FROM company_setting`)).rows[0]!.k).toEqual([]);
      await setKindTrusted(tx, { userId: u1 }, 'place', true);
      e = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(e.state).toBe('trusted');
      const s = await suggest(tx, u1, await rfqFor(tx, e.id), p);
      expect(s).toMatchObject({ recommended: false, value: 'QAHMD' });
      await setKindTrusted(tx, { userId: u1 }, 'place', false);
      expect((await entries(tx)).find((x) => x.key_display === p)!.state).toBe('learning');
      await expect(setKindTrusted(tx, { userId: u1 }, 'coverage', true)).rejects.toThrow();
      await expect(setKindTrusted(tx, { userId: u1 }, 'markup', true)).rejects.toThrow();
    });
  });
});

describe('guards at apply time', () => {
  it('limiting words block; an unresolved value is skipped and counted; a different context does not apply; company-wide place words apply for any person', async () => {
    await inA(async (tx) => {
      const lim = 'Dammam Port only';
      for (let i = 0; i < 4; i++) await review(tx, u1, await makeRfq(tx), lim, 'SADMM');
      const el = (await entries(tx)).find((x) => x.key_display === lim)!;
      expect(await suggest(tx, u1, await rfqFor(tx, el.id), lim)).toBeNull();
      const p = 'Fujairah Anchorage';
      for (let i = 0; i < 4; i++) await review(tx, u1, await makeRfq(tx), p, 'AEFJR');
      const e = (await entries(tx)).find((x) => x.key_display === p)!;
      const rfq = await rfqFor(tx, e.id);
      expect(await suggest(tx, u1, rfq, p, { resolves: async () => false })).toBeNull();
      expect((await entries(tx)).find((x) => x.key_display === p)!.unresolved).toBe(0);   // a read-only request counts nothing
      expect(await suggest(tx, u1, rfq, p, { resolves: async () => false, as: 'show' })).toBeNull();
      expect((await entries(tx)).find((x) => x.key_display === p)!.unresolved).toBe(1);
      expect(await suggest(tx, u2, rfq, p)).toMatchObject({ value: 'AEFJR' });            // another person: place words are company-wide
      expect(await suggest(tx, u2, rfq, p, { mode: 'air' })).toBeNull();                  // another mode: another key
      expect(await suggest(tx, u2, rfq, 'Fujairah  anchorage ')).toMatchObject({ value: 'AEFJR' });   // case and spacing are not a different phrase
      expect(await suggest(tx, u2, rfq, 'Fujairah Anchorages')).toBeNull();               // no fuzzy match
    });
  });
  it('a word is tied to ITS customer: the same phrase for another customer is not applied', async () => {
    await inA(async (tx) => {
      const cx = randomUUID(), cy = randomUUID();
      const p = 'Tiles';
      const learnFor = (ref: string) => ({ phrase: p, value: 'Ceramic tiles', scope: { type: 'customer' as const, ref }, target: 'image.goods' });
      for (let i = 0; i < 4; i++) await recordReview(tx, { kind: 'image_words', actor: act(u1), field: 'goods', rfqId: await makeRfq(tx), systemAnswer: 'Tiles', personAnswer: 'Ceramic tiles', learn: learnFor(cx) });
      const e = (await entries(tx)).find((x) => x.kind === 'image_words')!;
      expect(e.key_display).toBeNull();   // the words a customer's image gave are not shown in Settings: the hash and a value label only
      const q = { kind: 'image_words', field: 'goods', phrase: p, rfqId: await rfqFor(tx, e.id), actor: act(u2), target: 'image.goods', resolves: async () => true };
      expect(await suggestionFor(tx, { ...q, scope: { type: 'customer', ref: cx } })).toMatchObject({ value: 'Ceramic tiles' });
      expect(await suggestionFor(tx, { ...q, scope: { type: 'customer', ref: cy } })).toBeNull();
    });
  });
  it('the two-person rule: a higher-impact kind needs two different people when there is more than one coordinator; one coordinator is enough alone', async () => {
    await inA(async (tx) => {
      const sender = 'a'.repeat(32);
      const learn = { phrase: 'abc trading', value: 'ABC Trading LLC', scope: { type: 'sender' as const, ref: sender }, target: 'customer_name' };
      for (let i = 0; i < 4; i++) await recordReview(tx, { kind: 'customer_name', actor: act(u1), field: 'name', rfqId: await makeRfq(tx), systemAnswer: 'abc trading', personAnswer: 'ABC Trading LLC', learn });
      const e = (await entries(tx)).find((x) => x.kind === 'customer_name')!;
      const q = { kind: 'customer_name', field: 'name', scope: { type: 'sender' as const, ref: sender }, phrase: 'abc trading', rfqId: await rfqFor(tx, e.id), actor: act(u1), target: 'customer_name', resolves: async () => true };
      expect(await suggestionFor(tx, q)).toBeNull();                                         // two coordinators, one person agreed
      await recordReview(tx, { kind: 'customer_name', actor: act(u2), field: 'name', rfqId: await makeRfq(tx), personAnswer: 'ABC Trading LLC', learn });
      expect(await suggestionFor(tx, q)).toMatchObject({ value: 'ABC Trading LLC' });
      await tx.query(`UPDATE app_user SET status = 'deactivated' WHERE id = $1`, [u2]);
      await tx.query(`UPDATE learned_entry SET agreed_by = $2 WHERE id = $1`, [e.id, [u1]]);
      expect(await suggestionFor(tx, { ...q, rfqId: await rfqFor(tx, e.id) })).toMatchObject({ value: 'ABC Trading LLC' });   // one active coordinator: exempt
      await tx.query(`UPDATE app_user SET status = 'active' WHERE id = $1`, [u2]);
    });
  });
  it('an entry learned from a personal mailbox stays private to that person until a second user agrees', async () => {
    await inA(async (tx) => {
      const mb = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'google', $2) RETURNING id`, [u1, `private-${Date.now()}@kernel.test`])).rows[0].id as string;
      const p = 'Private Pier';
      const mine = async () => { const id = await makeRfq(tx); await tx.query(`UPDATE rfq SET source = 'own_mailbox', source_mailbox_id = $2 WHERE id = $1`, [id, mb]); return id; };
      for (let i = 0; i < 4; i++) await review(tx, u1, await mine(), p, 'BHBAH');
      const e = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(e.private_to).toBe(u1);
      const rfq = await rfqFor(tx, e.id);
      expect(await suggest(tx, u2, rfq, p)).toBeNull();
      expect(await suggest(tx, u1, rfq, p)).toMatchObject({ value: 'BHBAH' });
      expect((await listEntries(tx, { userId: u2, owner: false })).some((x) => x.id === e.id)).toBe(false);
      expect((await listEntries(tx, { userId: u2, owner: true })).some((x) => x.id === e.id)).toBe(true);
      await expect(revokeEntry(tx, e.id, { userId: u2, owner: false })).rejects.toThrow(/could not be found/);
      await review(tx, u2, await makeRfq(tx), p, 'BHBAH');
      expect((await entries(tx)).find((x) => x.key_display === p)!.private_to).toBeNull();
      expect(await suggest(tx, u2, await rfqFor(tx, e.id), p)).toMatchObject({ value: 'BHBAH' });
    });
  });
  it('a table over every review kind: only a wired kind can ever be suggested, even with a ready entry in the table', async () => {
    await inA(async (tx) => {
      for (const kind of REVIEW_KINDS) {
        const hash = kind.padEnd(64, 'f').replace(/[^0-9a-f]/g, 'e');
        await tx.query(`INSERT INTO learned_entry (tenant_id, kind, field, ctx_type, ctx_ref, mode, key_hash, value, state, streak, streak_rfqs, agreed_by, created_by) VALUES (app_current_tenant(), $1, 'x', 'company', '', '', $2, '"V"', 'trusted', 9, $3, $4, $5)`,
          [kind, hash, [randomUUID(), randomUUID()], [u1, u2], u1]);
      }
      for (const kind of REVIEW_KINDS) {
        const e = (await tx.query(`SELECT id, key_hash FROM learned_entry WHERE kind = $1 AND field = 'x'`, [kind])).rows[0]!;
        // the phrase cannot be reversed from the hash, so ask the way a screen would: through the same function with a hash that cannot match, and directly through the guard
        const { guardEntry } = await import('../src/index.ts');
        const g = guardEntry({ id: e.id, kind, state: 'trusted', streak: 9, streak_rfqs: [randomUUID(), randomUUID()], agreed_by: [u1, u2], private_to: null }, { paused: false, userId: u1, coordinators: 2, text: 'plain', resolves: true, rfqId: await rfqFor(tx, e.id) });
        if (WIRED_KINDS.includes(kind)) expect(g, kind).toBeNull(); else expect(g, kind).toBe('not_learnable');
        const direct = await suggestionFor(tx, { kind, field: 'x', scope: { type: 'company', ref: '' }, phrase: 'anything', rfqId: await makeRfq(tx), actor: act(u1), target: 't', resolves: async () => true });
        expect(direct, kind).toBeNull();
      }
    });
  });
});

describe('pause, revoke, the 180-day job, tenancy', () => {
  it('a paused company applies and suggests nothing, changes no entry, and the review log keeps recording', async () => {
    await inA(async (tx) => {
      const p = 'Paused Port';
      for (let i = 0; i < 4; i++) await review(tx, u1, await makeRfq(tx), p, 'KWKWI');
      const e0 = (await entries(tx)).find((x) => x.key_display === p)!;
      const probe = await rfqFor(tx, e0.id);
      await setPaused(tx, { userId: u1 }, true);
      expect(await suggest(tx, u1, probe, p)).toBeNull();
      const logBefore = Number((await tx.query(`SELECT count(*) AS n FROM review_log`)).rows[0].n);
      await review(tx, u1, await makeRfq(tx), p, 'KWKWI');
      await review(tx, u1, await makeRfq(tx), p, 'AEAUH');   // even a correction changes nothing
      expect(Number((await tx.query(`SELECT count(*) AS n FROM review_log`)).rows[0].n)).toBe(logBefore + 2);
      expect((await entries(tx)).find((x) => x.key_display === p)).toMatchObject({ streak: e0.streak, corrections: e0.corrections, agreements: e0.agreements, value: e0.value });
      expect(await demoteIdle(tx, new Date(Date.now() + 400 * 86_400_000))).toBe(0);
      await setPaused(tx, { userId: u1 }, false);
      expect(await suggest(tx, u1, probe, p)).toMatchObject({ value: 'KWKWI' });
      expect((await tx.query(`SELECT action FROM audit_entry WHERE action IN ('learning.paused', 'learning.resumed') ORDER BY id`)).rows.map((r) => r.action)).toEqual(['learning.paused', 'learning.resumed']);
    });
  });
  it('revoke stops an entry for good, is audited, and a later review does not bring it back', async () => {
    await inA(async (tx) => {
      const p = 'Revoked Roads';
      for (let i = 0; i < 4; i++) await review(tx, u1, await makeRfq(tx), p, 'JOAQJ');
      const e = (await entries(tx)).find((x) => x.key_display === p)!;
      const probe = await rfqFor(tx, e.id);
      expect(await suggest(tx, u2, probe, p)).not.toBeNull();
      await revokeEntry(tx, e.id, { userId: u2, owner: false });
      expect(await suggest(tx, u2, probe, p)).toBeNull();
      await review(tx, u1, await makeRfq(tx), p, 'JOAQJ');
      expect((await entries(tx)).find((x) => x.key_display === p)).toMatchObject({ state: 'revoked', streak: e.streak });
      const a = (await tx.query(`SELECT actor, data FROM audit_entry WHERE action = 'learning.entry_revoked' AND entity_id = $1`, [e.id])).rows;
      expect(a).toHaveLength(1); expect(a[0]!.actor).toBe(act(u2));
    });
  });
  it('180 days unused demotes a recommended or trusted entry back to learning (streak reset)', async () => {
    await inA(async (tx) => {
      const p = 'Idle Island';
      for (let i = 0; i < 4; i++) await review(tx, u1, await makeRfq(tx), p, 'AEIDL');
      const e = (await entries(tx)).find((x) => x.key_display === p)!;
      expect(await demoteIdle(tx, new Date(Date.now() + 179 * 86_400_000))).toBe(0);
      const n = await demoteIdle(tx, new Date(Date.now() + 181 * 86_400_000));
      expect(n).toBeGreaterThanOrEqual(1);
      expect((await entries(tx)).find((x) => x.id === e.id)).toMatchObject({ state: 'learning', streak: 0, demoted_reason: 'idle_180' });
      expect(await suggest(tx, u1, await rfqFor(tx, e.id), p)).toBeNull();
    });
  });
  it("company B never reads or uses company A's entries, and the same words hash differently there", async () => {
    await inA(async (tx) => { await review(tx, u1, await makeRfq(tx), 'Shared Words', 'AEXXX'.slice(0, 5)); });
    await withTenant(appDb(), B, async (tx) => {
      expect(await entries(tx)).toHaveLength(0);
      expect((await tx.query(`SELECT count(*) AS n FROM entry_review`)).rows[0].n).toBe('0');
      expect(await listEntries(tx, { userId: ub, owner: true })).toEqual([]);
      const rfq = await makeRfq(tx);
      for (let i = 0; i < 4; i++) await review(tx, ub, await makeRfq(tx), 'Shared Words', 'QAHMD');
      const mine = (await entries(tx))[0]!;
      const a = await inA((t) => entries(t).then((r) => r.find((x) => x.key_display === 'Shared Words')!));
      expect(mine.key_hash).not.toBe(a.key_hash);
      expect(await suggest(tx, ub, await rfqFor(tx, mine.id), 'Shared Words')).toMatchObject({ value: 'QAHMD' });
      expect(rfq).toBeTruthy();
    });
    await inA(async (tx) => { expect((await entries(tx)).filter((x) => x.key_display === 'Shared Words').map((x) => x.value)).toEqual(['AEXXX']); });
  });
});

describe('what a screen\'s request may and may not do', () => {
  it('building the suggestions is READ-ONLY: no shown record, no counter, and no secret is made for a company that has none', async () => {
    const C = await makeCompany();
    await withTenant(appDb(), C, async (tx) => {
      const u = await makeUser(tx, 'coordinator');
      const rfq = await makeRfq(tx);
      expect(await suggest(tx, u, rfq, 'Nowhere Quay')).toBeNull();
      expect((await tx.query(`SELECT count(*)::int AS n FROM learning_secret`)).rows[0]!.n).toBe(0);
      expect((await tx.query(`SELECT count(*)::int AS n FROM entry_use`)).rows[0]!.n).toBe(0);
      await review(tx, u, rfq, 'Nowhere Quay', 'QAHMD');
      expect((await tx.query(`SELECT count(*)::int AS n FROM learning_secret`)).rows[0]!.n).toBe(1);   // only a review makes it
    });
  });
  it('"shown" belongs to the PERSON it was shown to: another person\'s button cannot accept it, and their review is not of a value they saw', async () => {
    await inA(async (tx) => {
      const p = `Personal Pier ${randomUUID().slice(0, 4)}`;
      for (let i = 0; i < 4; i++) await review(tx, u1, await makeRfq(tx), p, 'AEJEA');
      const e = (await entries(tx)).find((x) => x.key_display === p)!;
      const rfq = await rfqFor(tx, e.id);
      expect(await suggest(tx, u1, rfq, p, { as: 'show' })).not.toBeNull();
      expect(await suggest(tx, u2, rfq, p, { as: 'accept' })).toBeNull();                 // u2 was shown nothing
      expect(await suggest(tx, u1, rfq, p, { as: 'accept' })).toMatchObject({ value: 'AEJEA' });
      const log0 = Number((await tx.query(`SELECT max(id) AS m FROM review_log`)).rows[0].m);
      await review(tx, u2, rfq, p, 'AEJEA');                                                // u2 answers the same value without having seen it
      expect((await tx.query(`SELECT basis, seen FROM review_log WHERE id > $1`, [log0])).rows[0]).toMatchObject({ basis: 'person', seen: false });
    });
  });
  it('accepted_as_shown compares with the value that was SHOWN, not with what the entry says now', async () => {
    await inA(async (tx) => {
      const p = `Shifted Shore ${randomUUID().slice(0, 4)}`;
      for (let i = 0; i < 4; i++) await review(tx, u1, await makeRfq(tx), p, 'AEJEA');
      const e = (await entries(tx)).find((x) => x.key_display === p)!;
      const rfq = await rfqFor(tx, e.id);
      expect(await suggest(tx, u1, rfq, p, { as: 'show' })).toMatchObject({ value: 'AEJEA' });
      await review(tx, u2, await makeRfq(tx), p, 'QADOH');                                  // somebody corrects the entry meanwhile
      expect(await suggest(tx, u1, rfq, p, { as: 'accept' })).toBeNull();                   // the shown value is no longer the entry's: not applied
      const log0 = Number((await tx.query(`SELECT max(id) AS m FROM review_log`)).rows[0].m);
      await review(tx, u1, rfq, p, 'QADOH');                                                // u1 answers what the entry now says, not what they saw
      expect((await tx.query(`SELECT basis FROM review_log WHERE id > $1`, [log0])).rows[0]!.basis).toBe('person');
      expect((await tx.query(`SELECT status FROM entry_use WHERE rfq_id = $1`, [rfq])).rows[0]!.status).toBe('corrected');
    });
  });
  it('learning fails SOFT: with no learning key a review is still logged and nothing is learned or suggested; the key has its own purpose', async () => {
    const was = process.env.LEARNING_KEY;
    delete process.env.LEARNING_KEY;
    const C = await makeCompany();
    try {
      await withTenant(appDb(), C, async (tx) => {
        const u = await makeUser(tx, 'coordinator');
        const rfq = await makeRfq(tx);
        expect(await review(tx, u, rfq, 'Keyless Quay', 'QAHMD')).toBe(true);
        expect((await tx.query(`SELECT count(*)::int AS n FROM review_log WHERE rfq_id = $1`, [rfq])).rows[0]!.n).toBe(1);
        expect((await tx.query(`SELECT count(*)::int AS n FROM learned_entry`)).rows[0]!.n).toBe(0);
        expect(await suggest(tx, u, await makeRfq(tx), 'Keyless Quay')).toBeNull();
        expect((await tx.query(`SELECT count(*)::int AS n FROM learning_secret`)).rows[0]!.n).toBe(0);
      });
    } finally { if (was) process.env.LEARNING_KEY = was; }
  });
  it('a database error inside the learning step is rolled back to a savepoint and the review goes on', async () => {
    await inA(async (tx) => {
      const rfq = await makeRfq(tx);
      // a value too big for the entry table makes the writer fail inside its step
      expect(await recordReview(tx, { kind: 'place', actor: act(u1), field: 'locode', rfqId: rfq, personAnswer: 'QAHMD', learn: place(`Huge Harbour ${randomUUID().slice(0, 4)}`, 'x'.repeat(5000)) })).toBe(true);
      expect((await tx.query(`SELECT 1 FROM review_log WHERE rfq_id = $1`, [rfq])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1`)).rowCount).toBe(1);   // the transaction is still usable
    });
  });
  it('the Owner\'s per-kind switch is refused while learning is paused', async () => {
    await inA(async (tx) => {
      await setPaused(tx, { userId: u1 }, true);
      await expect(setKindTrusted(tx, { userId: u1 }, 'place', true)).rejects.toThrow(/paused/);
      await setPaused(tx, { userId: u1 }, false);
      await setKindTrusted(tx, { userId: u1 }, 'place', true);
      await setKindTrusted(tx, { userId: u1 }, 'place', false);
    });
  });
});
