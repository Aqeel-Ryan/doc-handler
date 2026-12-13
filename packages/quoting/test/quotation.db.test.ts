import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryObjectStore } from '@spot/storage';
import type { Tx } from '@spot/db';
import { addPlaces, appDb, cleanup, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { draftQuotation, getQuotation, quotationHtml, QuotingError, reviseQuotation, saveTemplate, withdrawQuotation, quotationPdf } from '../src/service/index.ts';
import { extractText } from '@spot/filetext';
import { chromePath, pdfEngineAvailable, renderQuotePdf, closePdfEngine } from '../src/pdf/index.ts';
import { messageHash, addSignatureForSend, draftView } from '../src/send/index.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => { await cleanup(worlds); });
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const PARTNER = 'Quetzalcoatl Shipping Partner';
const store = new MemoryObjectStore();
const render = async () => new TextEncoder().encode('%PDF-1.4 test pdf');
const deps = { store, render, now: NOW };

async function chosen(tx: Tx, rfqId: string, o: { price?: number; valid?: string | null; complete?: boolean; eligible?: boolean; reason?: string; routing?: string | null } = {}): Promise<string> {
  const id = (await tx.query(
    `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, ineligible_reason, valid_until, transit_days, routing)
     VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY[$2], 'USD', $3, $4, $5, $6, $7, 20, $8) RETURNING id`,
    [rfqId, PARTNER, o.price ?? 1000, o.complete ?? true, o.eligible ?? true, o.reason ?? null, o.valid === undefined ? '2027-02-01' : o.valid, o.routing === undefined ? 'direct' : o.routing])).rows[0].id as string;
  await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfqId, id]);
  return id;
}
const input = { validUntil: '2026-11-19', marginPct: 12, language: 'en' as const, showRouting: false };

describe('drafting the quotation', () => {
  it('prices cost + margin as a markup (the old formula), stores the PDF and writes a draft to the customer', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const opt = await chosen(tx, rfq.id, { price: 1000 });
      const made = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 12.5 }, deps);
      expect(made.quotation).toMatchObject({ version: 1, status: 'draft', cost: 1000, marginPct: 12.5, sell: 1125, currency: 'USD', optionId: opt, hasPdf: true, belowMinimum: false });
      expect(made.quotation.validUntil).toBe('2026-11-19');   // today (12 Nov) + 7 days, before the option's own validity
      const row = (await tx.query(`SELECT * FROM customer_quote WHERE id = $1`, [made.quotation.id])).rows[0];
      expect(row.terms).toBeNull();
      expect(row.pdf_key).toBe(`quotes/${w.t}/${made.quotation.id}/v1.pdf`);
      expect(row.pdf_sha256).toMatch(/^[0-9a-f]{64}$/);
      const m = (await tx.query(`SELECT * FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0];
      expect(m).toMatchObject({ kind: 'quotation', status: 'draft', recipient_basis: 'customer' });
      expect(m.to_addrs).toEqual(['quillon.pemberton@zebrafinch-trading.example']);
      expect(m.subject).toContain('RFQ-');
      expect(m.body).toContain('USD 1,125.00');
      expect(m.body).toContain('Quillon Pemberton');
      expect(m.to_addrs.join()).not.toContain('marigold');   // never the inside sender
      expect(m.body).not.toMatch(/margin|12\.5|1,000\.00|Quetzalcoatl/i);
      expect((await quotationPdf(tx, store, rfq.id))?.filename).toBe(`Quotation-${rfq.reference}-v1.pdf`);
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'quotation.drafted'`, [rfq.id])).rowCount).toBe(1);
    });
  });

  it('validity is the coordinator’s date (decision 56): required, never defaulted from a setting; later than the partner’s shows a notice, a past date is refused; Arabic and both languages write the body from the right template', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id, { valid: '2026-11-14' });
      // later than the partner's earliest validity: allowed, with a one-line notice (not a block); the date stored is the person's own
      const later = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'ar', validUntil: '2026-11-30' }, deps);
      expect(later.quotation.validUntil).toBe('2026-11-30');
      expect(later.validityNotice).toBe('This is later than the partner’s validity (14 Nov 2026)');
      expect((await tx.query(`SELECT data FROM audit_entry WHERE action = 'quotation.drafted' ORDER BY at DESC LIMIT 1`)).rows[0].data).toMatchObject({ valid_until: '2026-11-30', partner_valid_until: '2026-11-14', later_than_partner: true });
      // the partner's own date, or earlier: no notice
      const same = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'ar', validUntil: '2026-11-14' }, deps);
      expect(same.quotation.validUntil).toBe('2026-11-14');
      expect(same.validityNotice).toBeNull();
      const both = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'both' }, deps);
      const body = (await tx.query(`SELECT body, subject FROM rfq_message WHERE id = $1`, [both.messageId])).rows[0];
      expect(body.body).toContain('Dear Quillon Pemberton');
      expect(body.body).toContain('السيد/السيدة Quillon Pemberton');
      expect(body.body).toContain('————————————');
    });
  });

  it('the date is required and a date in the past is refused, in plain words; with no partner validity the quotation still needs the date (nothing is filled in)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id, { valid: null });
      const { validUntil: _v, ...noDate } = input;
      await expect(draftQuotation(tx, actor(w), rfq.id, noDate as typeof input, deps)).rejects.toThrow(/Give the date until which the quotation is valid/);
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-13-45' }, deps)).rejects.toThrow(/Give the date until which/);
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-11-11' }, deps)).rejects.toThrow(/in the past/);
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2028-01-01' }, deps)).rejects.toThrow(/too far away/);   // no partner date: at most 400 days from today
      expect((await draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2027-12-17' }, deps)).quotation.validUntil).toBe('2027-12-17');   // today (2026-11-12) + 400 days
      expect((await draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-11-12' }, deps)).quotation.validUntil).toBe('2026-11-12');   // today is not the past
      expect((await tx.query(`SELECT count(*)::int AS n FROM customer_quote WHERE rfq_id = $1`, [rfq.id])).rows[0].n).toBe(2);   // the refusals made nothing: only the two good drafts exist
    });
  });

  it('is refused without a chosen option, for an incomplete, ineligible or expired one, and with a margin that is missing or out of range', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await expect(draftQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/Choose an option/);
      await chosen(tx, rfq.id, { eligible: false, reason: 'Arrives after the needed-by date.' });
      await expect(draftQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/not eligible.*needed-by/);
      await chosen(tx, rfq.id, { complete: false });
      await expect(draftQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/incomplete/);
      await chosen(tx, rfq.id, { valid: '2026-11-01' });
      await expect(draftQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/expired on 1 Nov 2026/);
      await chosen(tx, rfq.id, {});
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: undefined as never }, deps)).rejects.toBeInstanceOf(QuotingError);
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 100 }, deps)).rejects.toThrow(/margin on cost/i);
      await expect(draftQuotation(tx, 'system:automation', rfq.id, input, deps)).rejects.toThrow(/person/);
    });
  });

  it('there is no minimum-margin warning any more (decision 77): a stored company minimum changes nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET min_margin_pct = '{"FCL": 10}'`);
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const low = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 5 }, deps);
      expect(low.quotation.belowMinimum).toBe(false);
      expect(low.quotation.minimumWarning).toBeNull();
      expect(low.warnings).toEqual([]);
      expect((await tx.query(`SELECT below_minimum FROM customer_quote WHERE id = $1`, [low.quotation.id])).rows[0].below_minimum).toBe(false);
    });
  });

  it('versions: a new draft supersedes the old one (and cancels its mail); sent ones are revised, withdrawn drafts end', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const one = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const two = await draftQuotation(tx, actor(w), rfq.id, { ...input, marginPct: 20 }, deps);
      expect(two.quotation.version).toBe(2);
      expect((await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [one.quotation.id])).rows[0].status).toBe('superseded');
      expect((await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [one.messageId])).rows[0].status).toBe('cancelled');
      await tx.query(`UPDATE customer_quote SET status = 'sent', sent_at = now() WHERE id = $1`, [two.quotation.id]);
      await expect(draftQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/already sent/);
      await expect(withdrawQuotation(tx, actor(w), rfq.id)).rejects.toThrow(/Only a draft/);
      // decision 53: a new version over a sent quotation needs the customer's change to have been applied (revision open); the sent one is NOT touched until the new one is sent
      await expect(reviseQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/No change from the customer/);
      await tx.query(`UPDATE rfq SET revision_opened_at = now() WHERE id = $1`, [rfq.id]);
      const three = await reviseQuotation(tx, actor(w), rfq.id, input, deps);
      expect(three.quotation.version).toBe(3);
      expect((await getQuotation(tx, rfq.id)).history.map((q) => q.status)).toEqual(['sent', 'superseded']);
      await withdrawQuotation(tx, actor(w), rfq.id);
      expect((await getQuotation(tx, rfq.id)).current?.version).toBe(2);   // the withdrawn draft leaves the earlier version standing
    });
  });

  it('a requester basis re-addresses the draft to the requester; the company template wording and the signature are used', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await saveTemplate(tx, actor(w), 'quotation', 'en', { subject: 'Offer {{reference}}', body: 'Hi {{customer_name}}, {{price}} until {{valid_until}}.\n{{signature}}' });
      await tx.query(`UPDATE app_user SET signature = 'Sara, Gulf Forwarding' WHERE id = $1`, [w.user]);
      const rfq = await mkRfq(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET reply_to_requester = true WHERE id = $1`, [rfq.id]);
      await chosen(tx, rfq.id);
      const made = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      const m = (await tx.query(`SELECT * FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0];
      expect(m.recipient_basis).toBe('requester');
      expect(m.to_addrs).toEqual(['marigold.vanterpool@insideco.example']);
      expect(m.subject).toBe(`Offer ${rfq.reference}`);
      expect(m.body).toBe('Hi Quillon Pemberton, USD 1,120.00 until 19 Nov 2026.\nSara, Gulf Forwarding');
    });
  });
});

describe('the hash and the signature', () => {
  it('the same message always has the same hash; any change to a recipient, the subject, the text or the file changes it', () => {
    const m = { to_addrs: ['a@x.test'], cc_addrs: [], subject: 's', body: 'b', attachment_sha256: 'f'.repeat(64) };
    expect(messageHash(m)).toBe(messageHash({ ...m }));
    for (const change of [{ to_addrs: ['b@x.test'] }, { cc_addrs: ['c@x.test'] }, { subject: 's2' }, { body: 'b2' }, { attachment_sha256: null }]) expect(messageHash({ ...m, ...change })).not.toBe(messageHash(m));
  });
  it('adding the signature changes the text once; a body that holds it is left alone', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const made = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      expect(await addSignatureForSend(tx, made.messageId, w.user)).toEqual({ changed: false });   // no signature set
      await tx.query(`UPDATE app_user SET signature = 'Sara Coordinator, Gulf Forwarding' WHERE id = $1`, [w.user]);
      const first = await addSignatureForSend(tx, made.messageId, w.user);
      expect(first.changed).toBe(true);
      const view = await draftView(tx, rfq.id, made.messageId);
      expect(view!.body.endsWith('Sara Coordinator, Gulf Forwarding')).toBe(true);
      expect(first.changed && first.hash).toBe(view!.hash);
      expect(await addSignatureForSend(tx, made.messageId, w.user)).toEqual({ changed: false });
      expect(view!.attachment?.sha256).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
describe('the real PDF of a real quotation (needs Chromium; skipped with a reason when there is none)', async () => {
  const available = chromePath() ? await pdfEngineAvailable() : false;
  if (!available) it('skipped: no Chromium found (set PDF_CHROME_PATH)', () => undefined);
  (available ? it : it.skip)('shows the sell price and none of the cost, margin or partner name, and nothing about sanctions (a not-screened line is not printed)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id, { price: 1234.56, routing: 'via_hub' });
      const made = await draftQuotation(tx, actor(w), rfq.id, { validUntil: '2026-11-19', marginPct: 12.5, language: 'both', showRouting: true }, { store, render: renderQuotePdf, now: NOW });
      const pdf = await quotationPdf(tx, store, rfq.id);
      const t = (await extractText({ filename: 'q.pdf', mime: 'application/pdf', bytes: pdf!.bytes })).text;
      expect(t).toContain('1,388.88');   // 1234.56 * 1.125
      expect(t).toContain('Via transshipment');
      for (const s of ['1,234.56', '1234.56', 'Quetzalcoatl', 'Shipping Partner', '12.5', 'sanction', 'screen']) expect(t, s).not.toContain(s);
      expect(made.quotation.sell).toBeGreaterThan(0);
    });
    await closePdfEngine();
  }, 60_000);
});

describe('the revised quotation (decision 53)', () => {
  const sendIt = async (tx: Tx, quoteId: string, messageId: string) => {
    await tx.query(`UPDATE customer_quote SET status = 'sent', sent_at = $2 WHERE id = $1`, [quoteId, new Date('2026-11-13T10:00:00Z')]);
    await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [messageId, new Date('2026-11-13T10:00:00Z')]);
  };
  const mail = async (tx: Tx, id: string) => (await tx.query(`SELECT subject, body FROM rfq_message WHERE id = $1`, [id])).rows[0] as { subject: string; body: string };

  it('[answered:revised_version_standing_until_sent] a new version is made beside the sent one only while a revision is open; the sent one is untouched; a withdrawn new draft leaves it standing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const one = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      await sendIt(tx, one.quotation.id, one.messageId);
      await expect(reviseQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/No change from the customer/);
      await expect(draftQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/already sent/);
      await tx.query(`UPDATE rfq SET revision_opened_at = now() WHERE id = $1`, [rfq.id]);
      await chosen(tx, rfq.id, { price: 1100 });
      const two = await draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-11-20' }, deps);   // the one Review the price route makes the new version through the same function
      expect(two.quotation).toMatchObject({ version: 2, status: 'draft', replaces: { version: 1 } });
      const v1 = (await tx.query(`SELECT status, replaced_by_version, replaced_at FROM customer_quote WHERE id = $1`, [one.quotation.id])).rows[0];
      expect(v1).toMatchObject({ status: 'sent', replaced_by_version: null, replaced_at: null });   // not replaced until the new one is SENT
      const got = await getQuotation(tx, rfq.id);
      expect(got.current?.version).toBe(2);
      expect(got.history.map((q) => [q.version, q.status])).toEqual([[1, 'sent']]);
      expect(got.revision).toEqual({ open: true, standingVersion: 1 });
      // the new draft is withdrawn: version 1 is valid and standing, the revision stays open for another try
      await withdrawQuotation(tx, actor(w), rfq.id);
      const after = await getQuotation(tx, rfq.id);
      expect(after.current).toMatchObject({ version: 1, status: 'sent', replacedByVersion: null });
      expect(after.revision.open).toBe(true);
      const three = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      expect(three.quotation.version).toBe(3);   // versions are never reused
    });
  });

  it('[answered:revised_version_says_it_replaces] the mail and the PDF of the new version say it replaces the earlier one (English, Arabic, both); a first quotation says nothing; the company’s wording keeps {{replaces}} or gets the line after its first paragraph', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const one = await draftQuotation(tx, actor(w), rfq.id, input, deps);
      expect((await mail(tx, one.messageId)).body).not.toMatch(/replaces/i);
      expect(await quotationHtml(tx, one.quotation.id)).not.toMatch(/This replaces our quotation/);
      await sendIt(tx, one.quotation.id, one.messageId);
      await tx.query(`UPDATE rfq SET revision_opened_at = now() WHERE id = $1`, [rfq.id]);
      const en = await draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-11-25' }, deps);
      const m = await mail(tx, en.messageId);
      expect(m.body).toContain('This replaces our quotation of 13 Nov 2026 (version 1).');
      expect(m.subject).toMatch(/\(version 2\)$/);
      expect(m.body.indexOf('This replaces')).toBeLessThan(m.body.indexOf('Route:'));   // the default wording carries {{replaces}} under its first paragraph
      expect(await quotationHtml(tx, en.quotation.id)).toContain('This replaces our quotation of 13 Nov 2026 (version 1).');
      const ar = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'ar', validUntil: '2026-11-25' }, deps);
      expect((await mail(tx, ar.messageId)).body).toContain('يحل عرض السعر هذا محل عرض السعر المؤرخ 13 Nov 2026 (الإصدار 1).');
      expect(await quotationHtml(tx, ar.quotation.id)).toContain('(الإصدار 1)');
      const both = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'both', validUntil: '2026-11-25' }, deps);
      const bm = await mail(tx, both.messageId);
      expect(bm.body).toContain('This replaces our quotation of 13 Nov 2026 (version 1).');
      expect(bm.body).toContain('(الإصدار 1)');
      // the company's own wording without the placeholder: the line follows the first paragraph (never left out); with the placeholder it goes where the company put it
      await saveTemplate(tx, actor(w), 'quotation', 'en', { subject: 'Quote {{reference}}', body: 'Dear {{customer_name}}.\n\nThe price is {{price}}.' });
      const own = await mail(tx, (await draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-11-25' }, deps)).messageId);
      expect(own.body).toBe('Dear Quillon Pemberton.\n\nThis replaces our quotation of 13 Nov 2026 (version 1).\n\nThe price is USD 1,120.00.');
      await saveTemplate(tx, actor(w), 'quotation', 'en', { subject: 'Quote {{reference}}', body: 'The price is {{price}}.\n{{replaces}}\nBye.' });
      const placed = await mail(tx, (await draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-11-25' }, deps)).messageId);
      expect(placed.body).toBe('The price is USD 1,120.00.\nThis replaces our quotation of 13 Nov 2026 (version 1).\nBye.');
      await saveTemplate(tx, actor(w), 'quotation', 'en', { subject: 'Quote {{reference}}', body: 'The price is {{price}}.\n{{replaces}}' });
    });
  });

  it('[answered:revised_version_validity_again] the new version takes its validity from the NEW chosen option (the person enters it when none), and is refused when the option has none and no date is given', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id, { valid: '2026-11-14' });
      const one = await draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-11-14' }, deps);
      await sendIt(tx, one.quotation.id, one.messageId);
      await tx.query(`UPDATE rfq SET revision_opened_at = now() WHERE id = $1`, [rfq.id]);
      await chosen(tx, rfq.id, { valid: null, price: 1300 });   // the partner of the changed request gave no validity: the person's own date
      const two = await draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2026-12-01' }, deps);
      expect(two.quotation).toMatchObject({ version: 2, validUntil: '2026-12-01', cost: 1300 });
      expect(two.validityNotice).toBeNull();
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2024-01-01' }, deps)).rejects.toThrow(/in the past/);
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, validUntil: '2030-01-01' }, deps)).rejects.toThrow(/too far away/);
    });
  });
});
