import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotReady, releaseHold } from '@spot/intake/service';
import type { Mode } from '../src/contracts.ts';
import { closeSourcing, discardRequestDraft, editRequestDraft, extendSourcing, partnersStillHolding, startSourcing, suggestPartners, withdrawPartnerDrafts, SourcingError } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, CUSTOMER, CUSTOMER_STRINGS, H, LANES, markSent, mkPartner, mkRfq, NOW, route, withTenant, world, type World } from './service-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
const drafts = (tx: Parameters<Parameters<typeof withTenant<unknown>>[2]>[0], rfqId: string) => tx.query(`SELECT * FROM rfq_message WHERE rfq_id = $1 ORDER BY created_at, id`, [rfqId]).then((r) => r.rows);

const FIVE: Array<[Mode, string, string, ReturnType<typeof route>]> = [
  ['FCL', 'CN', 'QA', route('CN', 'QA', 'FCL')], ['LCL', 'CN', 'QA', route('CN', 'QA', 'LCL')], ['AIR', 'DE', 'QA', route('DE', 'QA', 'AIR')],
  ['FTL', 'TR', 'QA', route('TR', 'QA', 'FTL')], ['LTL', 'AE', 'QA', route('AE', 'QA', 'LTL')],
];

describe('starting sourcing drafts one request per partner, for every mode, and sends nothing', () => {
  for (const [mode, oc, dc, r] of FIVE) {
    it(`${mode}: the matched partner gets one draft; the RFQ moves to sourcing with a deadline; the assignee is told`, async () => {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const rfq = await mkRfq(tx, w, mode);
        const p = await mkPartner(tx, { name: `${mode} Partner`, emails: [`rates@${mode.toLowerCase()}.example`, `ops@${mode.toLowerCase()}.example`], language: 'en', routes: [r] });
        await mkPartner(tx, { name: 'Elsewhere', routes: [route(oc === 'CN' ? 'IN' : 'CN', dc)] });   // does not serve the lane
        const res = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
        expect(res.noPartners).toBe(false);
        expect(res.drafted).toHaveLength(1);
        expect(res.drafted[0]).toMatchObject({ partnerId: p, partnerName: `${mode} Partner` });
        expect(res.alreadyDrafted).toEqual([]);
        const rows = await drafts(tx, rfq.id);
        expect(rows).toHaveLength(1);
        const m = rows[0]!;
        expect(m).toMatchObject({ kind: 'partner_request', status: 'draft', recipient_basis: 'partner', partner_id: p, language: 'en', in_reply_to: null, mailbox_id: null, sent_at: null, created_by: `user:${w.user}` });
        expect(m.to_addrs).toEqual([`rates@${mode.toLowerCase()}.example`, `ops@${mode.toLowerCase()}.example`]);
        const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!;
        expect(m.lane_id).toBe(lane.id);
        expect(m.subject).toContain(`[${rfq.reference}]`);
        expect(m.subject).toContain(mode);
        expect(`${m.subject}\n${m.body}`).toContain(LANES[mode].originLocode);
        expect(`${m.subject}\n${m.body}`).toContain(LANES[mode].destLocode);
        for (const s of CUSTOMER_STRINGS) expect(`${m.subject}\n${m.body}`.toLowerCase(), s).not.toContain(s.toLowerCase());
        const row = (await tx.query(`SELECT stage, sourcing_started_at, rfq_deadline FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!;
        expect(row.stage).toBe('sourcing');
        expect(new Date(row.sourcing_started_at).toISOString()).toBe(NOW.toISOString());
        expect(new Date(row.rfq_deadline).toISOString()).toBe(new Date(NOW.getTime() + 48 * 3_600_000).toISOString());   // the company's wait: 48 hours by default
        expect(m.body).toContain('Qatar time');
        const tl = (await tx.query(`SELECT kind, data FROM timeline_event WHERE rfq_id = $1 AND kind = 'sourcing.started'`, [rfq.id])).rows;
        expect(tl).toHaveLength(1);
        expect(tl[0]!.data).toMatchObject({ drafts: 1, partners: [`${mode} Partner`] });
        expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action = 'sourcing.started' AND entity_id = $1`, [rfq.id])).rowCount).toBe(1);
        const al = (await tx.query(`SELECT user_id, kind, text FROM alert WHERE rfq_id = $1`, [rfq.id])).rows;
        expect(al).toEqual([{ user_id: w.user, kind: 'draft_ready', text: expect.stringContaining(rfq.reference) }]);
        // nothing was sent: no message other than a draft exists
        expect((await tx.query(`SELECT 1 FROM rfq_message WHERE status <> 'draft'`)).rowCount).toBe(0);
      });
    });
  }

  it('an Arabic partner gets an Arabic request; the RFQ\'s own mailbox is kept on the draft', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const mb = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2) RETURNING id`, [w.user, `sara@${w.t.slice(0, 8)}.test`])).rows[0]!.id;
      const rfq = await mkRfq(tx, w, 'FCL', { extra: { sourceMailboxId: mb } });
      await mkPartner(tx, { name: 'Al Noor', language: 'ar', routes: [route('CN', 'QA')] });
      await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      const m = (await drafts(tx, rfq.id))[0]!;
      expect(m).toMatchObject({ language: 'ar', mailbox_id: mb });
      expect(m.body).toMatch(/[؀-ۿ]{3,}/);
      expect(m.subject).toContain('طلب سعر');
    });
  });

  it('only the chosen partners are asked, and a near miss can be added by hand; a switched-off partner cannot', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const a = await mkPartner(tx, { name: 'A', routes: [route('CN', 'QA')] });
      const b = await mkPartner(tx, { name: 'B', routes: [route('CN', 'QA')] });
      const near = await mkPartner(tx, { name: 'Near', routes: [route('CN', 'QA', 'LCL')] });
      const off = await mkPartner(tx, { name: 'Off', routes: [route('CN', 'QA')], active: false });
      const sug = (await suggestPartners(tx, rfq.id))[0]!;
      expect(sug.matches.map((m) => m.name)).toEqual(['A', 'B']);
      expect(sug.nearMisses.map((m) => m.name)).toEqual(['Near']);
      await expect(startSourcing(tx, 'user:x', rfq.id, { partnerIds: [off] })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/switched off/) });
      await expect(startSourcing(tx, 'user:x', rfq.id, { partnerIds: ['00000000-0000-4000-8000-000000000000'] })).rejects.toMatchObject({ code: 'not_found' });
      expect(await drafts(tx, rfq.id)).toHaveLength(0);
      const r = await startSourcing(tx, 'user:x', rfq.id, { partnerIds: [b, near], now: NOW });
      expect(r.drafted.map((d) => d.partnerName).sort()).toEqual(['B', 'Near']);
      expect(a).toBeTruthy();
    });
  });

  it('no partner covers the lane: nothing is drafted, the RFQ stays new, the timeline says so', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const r = await startSourcing(tx, 'user:x', rfq.id, { now: NOW });
      expect(r).toMatchObject({ noPartners: true, drafted: [] });
      expect((await tx.query(`SELECT stage FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.stage).toBe('new');
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'sourcing.no_partners'`, [rfq.id])).rowCount).toBe(1);
    });
  });
});

describe('an RFQ that is not ready drafts nothing: NotReady first', () => {
  it('a blank lane, an unknown lane, an unconfirmed place, a duplicate hold, a customer still to pick', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await mkPartner(tx, { routes: [route('CN', 'QA')] });
      const blank = await mkRfq(tx, w, 'FCL', { lane: { mode: null, originText: null, originLocode: null, destText: null, destLocode: null, equipment: {} } });
      const unknown = await mkRfq(tx, w, 'FCL', { lane: { originLocode: null, destLocode: null, originText: 'Shanghai', destText: 'Doha port' } });
      const unconfirmed = await mkRfq(tx, w, 'FCL', { lane: { originLocode: null, originText: 'Shanghai' } });
      const first = await mkRfq(tx, w, 'FCL');
      const dup = await mkRfq(tx, w, 'FCL', { extra: { possibleDuplicateOf: first.id } });
      const pick = await mkRfq(tx, w, 'FCL', { extra: { customerPickNeeded: 'customer' } });
      for (const [name, r, re] of [['blank', blank, /where it ships from/], ['unknown', unknown, /not confirmed/], ['unconfirmed', unconfirmed, /origin \("Shanghai"\) is not confirmed/], ['duplicate', dup, /duplicate/], ['pick', pick, /Pick the customer/]] as const) {
        await expect(startSourcing(tx, 'user:x', r.id, { now: NOW }), name).rejects.toBeInstanceOf(NotReady);
        await expect(startSourcing(tx, 'user:x', r.id, { now: NOW }), name).rejects.toThrow(re);
      }
      expect(await tx.query(`SELECT 1 FROM rfq_message`).then((q) => q.rowCount)).toBe(0);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq WHERE stage <> 'new'`)).rows[0]!.n).toBe(0);
      // releasing the hold, with a note, is what lets it through
      await releaseHold(tx, dup.id, `user:${w.user}`, 'A different shipment.');
      expect((await startSourcing(tx, 'user:x', dup.id, { now: NOW })).drafted).toHaveLength(1);
    });
  });

  it('a paused or cancelled RFQ is not asked', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await mkPartner(tx, { routes: [route('CN', 'QA')] });
      const rfq = await mkRfq(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET status = 'paused' WHERE id = $1`, [rfq.id]);
      await expect(startSourcing(tx, 'user:x', rfq.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/paused/) });
      await tx.query(`UPDATE rfq SET status = 'cancelled' WHERE id = $1`, [rfq.id]);
      await expect(startSourcing(tx, 'user:x', rfq.id)).rejects.toMatchObject({ code: 'conflict' });
    });
  });
});

describe('one open request per partner and RFQ', () => {
  it('running it again reports alreadyDrafted and writes nothing; a partner added later is picked up; a discarded draft can be redone', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const a = await mkPartner(tx, { name: 'A', routes: [route('CN', 'QA')] });
      const first = await startSourcing(tx, 'user:x', rfq.id, { now: NOW });
      expect(first.drafted).toHaveLength(1);
      const second = await startSourcing(tx, 'user:x', rfq.id, { now: new Date(NOW.getTime() + H) });
      expect(second.drafted).toEqual([]);
      expect(second.alreadyDrafted).toEqual([{ partnerId: a, partnerName: 'A' }]);
      expect(await drafts(tx, rfq.id)).toHaveLength(1);
      // the deadline and the start time do not move on a second run
      const row = (await tx.query(`SELECT sourcing_started_at, rfq_deadline FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!;
      expect(new Date(row.sourcing_started_at).toISOString()).toBe(NOW.toISOString());
      expect(new Date(row.rfq_deadline).toISOString()).toBe(new Date(NOW.getTime() + 48 * H).toISOString());
      await mkPartner(tx, { name: 'B', routes: [route('CN', 'QA')] });
      const third = await startSourcing(tx, 'user:x', rfq.id, { now: new Date(NOW.getTime() + 2 * H) });
      expect(third.drafted.map((d) => d.partnerName)).toEqual(['B']);
      expect(third.alreadyDrafted.map((d) => d.partnerName)).toEqual(['A']);
      // a draft thrown away leaves room for a new one
      await discardRequestDraft(tx, 'user:x', first.drafted[0]!.messageId);
      const fourth = await startSourcing(tx, 'user:x', rfq.id, { now: new Date(NOW.getTime() + 3 * H) });
      expect(fourth.drafted.map((d) => d.partnerName)).toEqual(['A']);
      // the database says the same: the unique index is the last word
      await expect(tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, partner_id, created_by) VALUES (app_current_tenant(), $1, 'partner_request', $2, 'x')`, [rfq.id, a])).rejects.toMatchObject({ code: '23505' });
    });
  });
});

describe('editing a draft: the partner\'s own addresses, and never the customer', () => {
  it('refuses an edit that brings in the customer, the contact, the email, the reference, the requester, or our margin; allows a clean edit', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await mkPartner(tx, { name: 'A', emails: ['a@partner.example'], routes: [route('CN', 'QA')] });
      const [d] = (await startSourcing(tx, 'user:x', rfq.id, { now: NOW })).drafted;
      const id = d!.messageId;
      const before = (await drafts(tx, rfq.id))[0]!;
      const refused = (edit: Parameters<typeof editRequestDraft>[3], re: RegExp) => expect(editRequestDraft(tx, 'user:x', id, edit)).rejects.toMatchObject({ code: 'refused', message: expect.stringMatching(re) });
      await refused({ body: `${before.body}\nThis is for ${CUSTOMER.name}.` }, /names the customer/);
      await refused({ body: `${before.body}\nAttention ${CUSTOMER.contact}` }, /names the customer/);
      await refused({ subject: `${before.subject} / ${CUSTOMER.name.toUpperCase()}` }, /names the customer/);
      await refused({ body: `${before.body}\ncc ${CUSTOMER.email}` }, /email address/);
      await refused({ body: `${before.body}\nTheir PO: ${CUSTOMER.ref}` }, /reference/);
      await refused({ body: `${before.body}\nrequested by ${CUSTOMER.requester}` }, /names the customer or the person who asked/);
      await refused({ body: `${before.body}\nWe add a 12% margin.` }, /margin/);
      await refused({ to: [CUSTOMER.email], manual: true }, /customer's \(or the requester's\) address/);
      await refused({ to: ['someone@else.example'] }, /not an address of this partner/);
      expect((await drafts(tx, rfq.id))[0]).toEqual(before);   // nothing changed
      await editRequestDraft(tx, 'user:y', id, { body: `${before.body}\nPlease also quote 1 x 20GP.`, subject: before.subject });
      expect((await drafts(tx, rfq.id))[0]!.body).toContain('1 x 20GP');
      await editRequestDraft(tx, 'user:y', id, { to: ['a@partner.example', 'extra@else.example'], manual: true });
      expect((await drafts(tx, rfq.id))[0]).toMatchObject({ to_addrs: ['a@partner.example', 'extra@else.example'], recipient_basis: 'manual' });
      await editRequestDraft(tx, 'user:y', id, { to: ['a@partner.example'] });
      expect((await drafts(tx, rfq.id))[0]).toMatchObject({ to_addrs: ['a@partner.example'], recipient_basis: 'partner' });
      await expect(editRequestDraft(tx, 'user:y', id, { to: ['nope'] })).rejects.toMatchObject({ code: 'invalid' });
      await expect(editRequestDraft(tx, 'user:y', id, { subject: '  ' })).rejects.toMatchObject({ code: 'invalid' });
      // only a draft: once a person has sent it, it is not editable or discardable
      await markSent(tx, id, NOW);
      await expect(editRequestDraft(tx, 'user:y', id, { body: 'x' })).rejects.toMatchObject({ code: 'conflict' });
      await expect(discardRequestDraft(tx, 'user:y', id)).rejects.toMatchObject({ code: 'conflict' });
      await expect(editRequestDraft(tx, 'user:y', '00000000-0000-4000-8000-000000000000', { body: 'x' })).rejects.toMatchObject({ code: 'not_found' });
    });
  });
});

describe('extending and closing sourcing', () => {
  it('extend moves the deadline; close needs a quote or the deadline; closing withdraws unsent drafts and moves to compare', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await mkPartner(tx, { name: 'A', routes: [route('CN', 'QA')] });
      await mkPartner(tx, { name: 'B', routes: [route('CN', 'QA')] });
      const [a] = (await startSourcing(tx, 'user:x', rfq.id, { now: NOW })).drafted;
      await markSent(tx, a!.messageId, NOW);                        // A's request went out; B's is still a draft
      await expect(closeSourcing(tx, 'user:x', rfq.id, { now: new Date(NOW.getTime() + H) })).rejects.toMatchObject({ code: 'not_ready', message: expect.stringMatching(/No quote is in yet/) });
      const ext = await extendSourcing(tx, 'user:x', rfq.id, { hours: 24, now: new Date(NOW.getTime() + H) });
      expect(ext.deadline.toISOString()).toBe(new Date(NOW.getTime() + 48 * H + 24 * H).toISOString());
      await expect(extendSourcing(tx, 'user:x', rfq.id, { hours: 0 })).rejects.toMatchObject({ code: 'invalid' });
      const late = new Date(NOW.getTime() + 100 * H);
      const closed = await closeSourcing(tx, 'user:x', rfq.id, { now: late });
      expect(closed).toMatchObject({ stage: 'compare', reason: 'deadline', quotes: 0, withdrawn: 1 });
      expect((await tx.query(`SELECT stage FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.stage).toBe('compare');
      expect((await drafts(tx, rfq.id)).map((r) => r.status).sort()).toEqual(['cancelled', 'sent']);
      await expect(closeSourcing(tx, 'user:x', rfq.id, { now: late })).rejects.toMatchObject({ code: 'conflict' });
      // waiting longer brings it back to sourcing
      await extendSourcing(tx, 'user:x', rfq.id, { hours: 12, now: late });
      expect((await tx.query(`SELECT stage FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.stage).toBe('sourcing');
    });
  });

  it('a received quote lets it close before the deadline', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const p = await mkPartner(tx, { routes: [route('CN', 'QA')] });
      await startSourcing(tx, 'user:x', rfq.id, { now: NOW });
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!.id;
      await tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit) VALUES (app_current_tenant(), $1, $2, $3, 'USD', 100, 'lump_sum')`, [rfq.id, lane, p]);
      expect(await closeSourcing(tx, 'user:x', rfq.id, { now: NOW })).toMatchObject({ reason: 'quotes_in', quotes: 1 });
    });
  });

  it('a paused RFQ withdraws its drafts; what was already sent is listed as still held', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await mkPartner(tx, { name: 'A', routes: [route('CN', 'QA')] });
      await mkPartner(tx, { name: 'B', routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, 'user:x', rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      expect((await partnersStillHolding(tx, rfq.id)).map((p) => p.name)).toEqual(['A']);
      expect(await withdrawPartnerDrafts(tx, rfq.id, 'system:test')).toBe(1);
      expect(await withdrawPartnerDrafts(tx, rfq.id, 'system:test')).toBe(0);
      expect((await drafts(tx, rfq.id)).map((r) => r.status).sort()).toEqual(['cancelled', 'sent']);
    });
  });
});

describe('a second company cannot start, see or edit another\'s sourcing', () => {
  it('another company\'s RFQ and drafts do not exist for it', async () => {
    const a = await world(worlds, 'Company A'), b = await world(worlds, 'Company B');
    const { rfq, msg } = await as(a, async (tx) => {
      const rfq = await mkRfq(tx, a, 'FCL');
      await mkPartner(tx, { routes: [route('CN', 'QA')] });
      return { rfq, msg: (await startSourcing(tx, 'user:x', rfq.id, { now: NOW })).drafted[0]!.messageId };
    });
    await as(b, async (tx) => {
      await expect(startSourcing(tx, 'user:x', rfq.id)).rejects.toBeInstanceOf(NotReady);   // "could not be found" reads as not ready
      await expect(suggestPartners(tx, rfq.id)).rejects.toBeInstanceOf(SourcingError);
      await expect(editRequestDraft(tx, 'user:x', msg, { body: 'hi' })).rejects.toMatchObject({ code: 'not_found' });
      await expect(discardRequestDraft(tx, 'user:x', msg)).rejects.toMatchObject({ code: 'not_found' });
      await expect(extendSourcing(tx, 'user:x', rfq.id)).rejects.toMatchObject({ code: 'not_found' });
      expect(await drafts(tx, rfq.id)).toEqual([]);
    });
  });
});
