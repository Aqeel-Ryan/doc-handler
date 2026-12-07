import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryObjectStore } from '@spot/storage';
import type { Tx } from '@spot/db';
import { extractText } from '@spot/filetext';
import { saveCustomerTerms } from '@spot/intake/service';
import { addPlaces, appDb, cleanup, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { draftQuotation, getQuotation, quotationHtml, quotationPdf, reviseQuotation, saveTemplate } from '../src/service/index.ts';
import { creditLimitWarnings, loadTermsPolicy } from '../src/quotation/terms.ts';
import { chromePath, pdfEngineAvailable, renderQuotePdf } from '../src/pdf/index.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => { await cleanup(worlds); });
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const store = new MemoryObjectStore();
const render = async () => new TextEncoder().encode('%PDF-1.4 test pdf');
const deps = { store, render, now: NOW };
const input = { validUntil: '2027-01-15', marginPct: 12, language: 'en' as const, showRouting: false };
const on = (tx: Tx, set = '') => tx.query(`UPDATE company_setting SET payment_terms_enabled = true ${set}`);

async function chosen(tx: Tx, rfqId: string, price = 1000, currency = 'USD'): Promise<string> {
  const id = (await tx.query(
    `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
     VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Quetzalcoatl Shipping Partner'], $3, $2, true, true, '2027-02-01', 20, 'direct') RETURNING id`, [rfqId, price, currency])).rows[0].id as string;
  await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfqId, id]);
  return id;
}
const customerOf = async (tx: Tx, rfqId: string) => String((await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [rfqId])).rows[0].customer_id);
/** Another RFQ of the same customer with a quotation of the given status, sell amount and currency. */
async function other(tx: Tx, w: World, customerId: string, o: { sell: number; currency?: string; status: string; validUntil?: string }): Promise<void> {
  const rfq = await mkRfq(tx, w, 'FCL', { withCustomer: false });
  await tx.query(`UPDATE rfq SET customer_id = $2 WHERE id = $1`, [rfq.id, customerId]);
  const opt = await chosen(tx, rfq.id, 100, o.currency ?? 'USD');
  await tx.query(
    `INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, status, created_by)
     VALUES (app_current_tenant(), $1, 1, $2, $3, 50, 10, $4, $5, $6, $7, $5)`, [rfq.id, opt, o.currency ?? 'USD', o.sell, w.user, o.validUntil ?? '2027-01-01', o.status]);
}

describe('payment terms: switched off (the default)', () => {
  it('a quotation has no terms: refused when sent one, null when none, no field in the view, nothing on the page or in the mail', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      await expect(draftQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'advance' } }, deps)).rejects.toThrow(/Payment terms are switched off/);
      expect((await tx.query(`SELECT 1 FROM customer_quote WHERE rfq_id = $1`, [rfq.id])).rowCount).toBe(0);
      const made = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'both' }, deps);
      expect(made.quotation).not.toHaveProperty('terms');
      expect(made.quotation).not.toHaveProperty('warnings');
      expect((await tx.query(`SELECT terms FROM customer_quote WHERE id = $1`, [made.quotation.id])).rows[0].terms).toBeNull();
      expect(await quotationHtml(tx, made.quotation.id)).not.toMatch(/Payment|الدفع|payment-terms/);
      expect((await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0].body).not.toMatch(/Payment|الدفع|شروط/);
      expect((await getQuotation(tx, rfq.id)).current).not.toHaveProperty('terms');
    });
  });

  it('terms stored while it was on are never rendered once it is off; the limit never warns', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await on(tx, ', payment_terms_max_days = 30');
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const made = await draftQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'credit', days: 30 } }, deps);
      expect(await quotationHtml(tx, made.quotation.id)).toContain('Payment within 30 days');
      await tx.query(`UPDATE company_setting SET payment_terms_enabled = false`);
      expect(await quotationHtml(tx, made.quotation.id)).not.toMatch(/Payment|payment-terms/);
      expect((await getQuotation(tx, rfq.id)).current).not.toHaveProperty('terms');
      await tx.query(`UPDATE customer SET terms_kind = 'credit', credit_limit = 1, credit_currency = 'USD' WHERE id = $1`, [await customerOf(tx, rfq.id)]);
      expect(await creditLimitWarnings(tx, { rfqId: rfq.id, sell: 5000, currency: 'USD', now: NOW })).toEqual([]);
    });
  });
});

describe('payment terms: switched on', () => {
  it('a quotation can still go with none, when the coordinator says so: nothing on the page or in the mail', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await on(tx);
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      // nothing is pre-selected (decision 55): with the switch on, a quotation with the terms left unchosen is refused in plain words and nothing is made
      await expect(draftQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/Choose the payment terms: in advance, on delivery, credit, or No payment terms\./);
      expect((await tx.query(`SELECT 1 FROM customer_quote WHERE rfq_id = $1`, [rfq.id])).rowCount).toBe(0);
      // a customer's standing terms and the Owner's old new-customer kind do not choose for the coordinator either
      await tx.query(`UPDATE customer SET terms_kind = 'credit', terms_days = 30 WHERE id = $1`, [await customerOf(tx, rfq.id)]);
      await expect(draftQuotation(tx, actor(w), rfq.id, input, deps)).rejects.toThrow(/Choose the payment terms/);
      await tx.query(`UPDATE customer SET terms_kind = NULL, terms_days = NULL WHERE id = $1`, [await customerOf(tx, rfq.id)]);
      const made = await draftQuotation(tx, actor(w), rfq.id, { ...input, terms: null }, deps);   // "No payment terms" is an explicit choice
      expect(made.quotation.terms).toBeNull();
      expect(made.quotation.warnings).toEqual([]);
      expect(await quotationHtml(tx, made.quotation.id)).not.toMatch(/Payment|payment-terms/);
      expect((await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0].body).not.toMatch(/Payment/);
    });
  });

  it('terms stated: stored, on the page and in the mail in English and Arabic (and both); a company’s own wording with no placeholder gets the line appended; with it, uses it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await on(tx, ', payment_terms_max_days = 60');
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const en = await draftQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'credit', days: 30 } }, deps);
      expect((await tx.query(`SELECT terms FROM customer_quote WHERE id = $1`, [en.quotation.id])).rows[0].terms).toEqual({ kind: 'credit', days: 30 });
      expect(en.quotation.terms).toEqual({ kind: 'credit', days: 30 });
      const mail = async (id: string) => String((await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [id])).rows[0].body);
      expect(await mail(en.messageId)).toContain('Payment terms: Payment within 30 days');
      expect(await quotationHtml(tx, en.quotation.id)).toContain('Payment within 30 days');
      const ar = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'ar', terms: { kind: 'credit', days: 30 } }, deps);
      expect(await mail(ar.messageId)).toContain('شروط الدفع: الدفع خلال 30 يومًا');
      expect(await quotationHtml(tx, ar.quotation.id)).toContain('الدفع خلال 30 يومًا');
      const both = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'both', terms: { kind: 'on_delivery' } }, deps);
      expect(await mail(both.messageId)).toContain('Payment terms: Payment on delivery');
      expect(await mail(both.messageId)).toContain('شروط الدفع: الدفع عند التسليم');
      // the company's own wording without the placeholder: the line is appended
      await saveTemplate(tx, actor(w), 'quotation', 'en', { subject: 'Quote {{reference}}', body: 'Dear {{customer_name}}, the price is {{price}}.' });
      const appended = await draftQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'advance' } }, deps);
      expect(await mail(appended.messageId)).toMatch(/price is USD 1,120\.00\.\n\nPayment terms: Payment in advance$/);
      const noneAppended = await draftQuotation(tx, actor(w), rfq.id, { ...input, terms: null }, deps);
      expect(await mail(noneAppended.messageId)).not.toMatch(/Payment/);
      await saveTemplate(tx, actor(w), 'quotation', 'en', { subject: 'Quote {{reference}}', body: 'Hello. {{payment_terms}}\nBye.' });
      const placed = await draftQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'credit', days: 7 } }, deps);
      expect(await mail(placed.messageId)).toBe('Hello. Payment terms: Payment within 7 days\nBye.');
      // a revision carries its own choice
      await tx.query(`UPDATE customer_quote SET status = 'sent' WHERE id = $1`, [placed.quotation.id]);
      await tx.query(`UPDATE rfq SET revision_opened_at = now() WHERE id = $1`, [rfq.id]);   // decision 53: a new version over a sent one needs the customer's change applied
      const rev = await reviseQuotation(tx, actor(w), rfq.id, { ...input, terms: { kind: 'advance' } }, deps);
      expect(rev.quotation.terms).toEqual({ kind: 'advance' });
    });
  });

  it('within the customer’s days is accepted; over them, off the list, or any credit when there are no days, is refused', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await on(tx);   // company most = 0
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const refused = (t: unknown) => draftQuotation(tx, actor(w), rfq.id, { ...input, terms: t as never }, deps);
      await expect(refused({ kind: 'credit', days: 7 })).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('The Owner sets the days this customer may have on the customer record') });
      await expect(refused({ kind: 'advance' })).resolves.toBeTruthy();
      // the company allows up to 15 for a customer with no terms of their own
      await tx.query(`UPDATE company_setting SET payment_terms_max_days = 15`);
      await expect(refused({ kind: 'credit', days: 15 })).resolves.toBeTruthy();
      await expect(refused({ kind: 'credit', days: 30 })).rejects.toThrow(/Owner sets the days/);
      // the Owner gives this customer 45
      await saveCustomerTerms(tx, actor(w), await customerOf(tx, rfq.id), { kind: 'credit', days: 45 });
      expect((await loadTermsPolicy(tx, rfq.id)).customer).toMatchObject({ kind: 'credit', days: 45 });
      await expect(refused({ kind: 'credit', days: 45 })).resolves.toBeTruthy();
      await expect(refused({ kind: 'credit', days: 60 })).rejects.toThrow(/Owner sets the days/);
      await expect(refused({ kind: 'credit', days: 20 })).rejects.toThrow(/standard payment terms/);
      await tx.query(`UPDATE company_setting SET payment_terms_standard_days = '{30}'`);
      await expect(refused({ kind: 'credit', days: 15 })).rejects.toThrow(/standard payment terms/);
      await expect(refused({ kind: 'credit', days: 30 })).resolves.toBeTruthy();
    });
  });
});

describe('payment terms: the credit-limit warning (a warning, never a block)', () => {
  it('this quotation plus the OTHER open and won ones; expired, superseded, withdrawn, rejected and draft ones do not count', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await on(tx);
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id, 500);   // sell at 20% markup = 600
      const cust = await customerOf(tx, rfq.id);
      await saveCustomerTerms(tx, actor(w), cust, { creditLimit: 1000, creditCurrency: 'USD' });
      const warn = () => creditLimitWarnings(tx, { rfqId: rfq.id, sell: 600, currency: 'USD', now: NOW });
      expect(await warn()).toEqual([]);                                                   // 600
      await other(tx, w, cust, { sell: 400, status: 'sent', validUntil: '2026-12-01' });   // open
      expect(await warn()).toEqual([]);                                                   // 1,000 is not over 1,000
      await other(tx, w, cust, { sell: 100, status: 'accepted' });                         // won
      const over = await warn();
      expect(over).toHaveLength(1);
      expect(over[0]).toMatchObject({ code: 'credit_limit_exceeded', params: { total: '1,100.00', limit: '1,000.00', currency: 'USD' } });
      expect(over[0]!.text).toContain('This product does not know what has been paid; the figure counts open and won quotations only.');
      // none of these count
      await other(tx, w, cust, { sell: 9000, status: 'sent', validUntil: '2026-11-11' });  // sent but past its validity: expired
      await other(tx, w, cust, { sell: 9000, status: 'expired' });
      await other(tx, w, cust, { sell: 9000, status: 'superseded' });
      await other(tx, w, cust, { sell: 9000, status: 'withdrawn' });
      await other(tx, w, cust, { sell: 9000, status: 'rejected' });
      await other(tx, w, cust, { sell: 9000, status: 'draft' });
      expect((await warn())[0]!.params.total).toBe('1,100.00');
      // another customer's quotations do not count
      const rfq2 = await mkRfq(tx, w, 'FCL');
      await other(tx, w, await customerOf(tx, rfq2.id), { sell: 9000, status: 'accepted' });
      expect((await warn())[0]!.params.total).toBe('1,100.00');
    });
  });

  it('is shown on the quotation view and in the draft result, never blocks, and is never on the page or in the mail', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await on(tx, ', payment_terms_max_days = 30');
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id, 1000);
      const cust = await customerOf(tx, rfq.id);
      await saveCustomerTerms(tx, actor(w), cust, { kind: 'credit', days: 30, creditLimit: 1000, creditCurrency: 'USD', note: 'Slow payer, Zanzibar contract' });
      const made = await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'both', terms: { kind: 'credit', days: 30 } }, deps);   // sell 1,120 > 1,000
      expect(made.quotation.warnings).toHaveLength(1);
      expect(made.creditWarnings[0]!.code).toBe('credit_limit_exceeded');
      expect((await getQuotation(tx, rfq.id)).current!.warnings![0]!.code).toBe('credit_limit_exceeded');
      const mail = String((await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0].body);
      const html = await quotationHtml(tx, made.quotation.id);
      for (const s of ['1,000.00', 'credit limit', 'Zanzibar', 'Slow payer', 'what has been paid']) { expect(mail, s).not.toContain(s); expect(html, s).not.toContain(s); }
    });
  });

  it('currency: converted with the company’s rates; without a rate the comparison could not be made, and it says so', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await on(tx);
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      const cust = await customerOf(tx, rfq.id);
      await saveCustomerTerms(tx, actor(w), cust, { creditLimit: 1000, creditCurrency: 'USD' });
      await other(tx, w, cust, { sell: 2000, currency: 'QAR', status: 'sent', validUntil: '2026-12-31' });
      const warn = (sell = 600, currency = 'USD') => creditLimitWarnings(tx, { rfqId: rfq.id, sell, currency, now: NOW });
      const none = await warn();
      expect(none).toHaveLength(1);
      expect(none[0]).toMatchObject({ code: 'credit_limit_no_rate', params: { from: 'QAR', to: 'USD' } });
      expect(none[0]!.text).toMatch(/could not be made/);
      expect(none[0]!.text).toContain('This product does not know what has been paid');
      await tx.query(`INSERT INTO fx_rate (tenant_id, base, quote, rate, as_of, entered_by, entered_at) VALUES (app_current_tenant(), 'QAR', 'USD', 0.25, '2026-11-10', $1, '2026-11-10T00:00:00Z')`, [w.user]);
      expect(await warn(400)).toEqual([]);                                            // 2000 QAR = 500 USD, + 400 = 900
      const over = await warn(600);                                                    // 500 + 600 = 1,100
      expect(over[0]).toMatchObject({ code: 'credit_limit_exceeded', params: { total: '1,100.00' } });
      expect((await warn(2400, 'QAR'))[0]).toMatchObject({ code: 'credit_limit_exceeded', params: { total: '1,100.00' } });   // this quotation in QAR: 2400 QAR = 600 USD
    });
  });
});

describe('the customer’s own terms', () => {
  it('are refused while the switch is off, validated when on, and kept as one record', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const cust = await customerOf(tx, rfq.id);
      await expect(saveCustomerTerms(tx, actor(w), cust, { kind: 'advance' })).rejects.toThrow(/switched off/);
      await on(tx);
      await expect(saveCustomerTerms(tx, actor(w), cust, { kind: 'advance', days: 30 })).rejects.toThrow(/Credit days belong to credit terms/);
      await expect(saveCustomerTerms(tx, actor(w), cust, { creditLimit: 5 })).rejects.toThrow(/currency/);
      await expect(saveCustomerTerms(tx, actor(w), cust, { creditLimit: 5, creditCurrency: 'ZZZ' })).rejects.toThrow(/not known/);
      await expect(saveCustomerTerms(tx, actor(w), cust, { kind: 'credit', days: 400 })).rejects.toThrow(/0 to 365/);
      const t = await saveCustomerTerms(tx, actor(w), cust, { kind: 'credit', days: 30, creditLimit: 2500.5, creditCurrency: 'USD', note: ' Review yearly ', reviewOn: '2027-01-31' });
      expect(t).toMatchObject({ kind: 'credit', days: 30, creditLimit: 2500.5, creditCurrency: 'USD' });
      const row = (await tx.query(`SELECT terms_kind, terms_days, credit_limit, trim(credit_currency) AS cur, credit_note, to_char(credit_review_on, 'YYYY-MM-DD') AS d FROM customer WHERE id = $1`, [cust])).rows[0];
      expect(row).toMatchObject({ terms_kind: 'credit', terms_days: 30, cur: 'USD', credit_note: 'Review yearly', d: '2027-01-31' });
      expect(Number(row.credit_limit)).toBe(2500.5);
      await saveCustomerTerms(tx, actor(w), cust, {});   // everything cleared
      expect((await tx.query(`SELECT terms_kind, terms_days, credit_limit FROM customer WHERE id = $1`, [cust])).rows[0]).toEqual({ terms_kind: null, terms_days: null, credit_limit: null });
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action = 'customer.terms_changed'`)).rowCount).toBeGreaterThanOrEqual(2);
    });
  });
  it('the database itself keeps the rules (days only with credit, a limit has its currency, a quotation’s terms have a kind)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const cust = await customerOf(tx, rfq.id);
      await tx.query('SAVEPOINT a');
      await expect(tx.query(`UPDATE customer SET terms_kind = 'advance', terms_days = 30 WHERE id = $1`, [cust])).rejects.toThrow(/customer_terms_days_ck/);
      await tx.query('ROLLBACK TO SAVEPOINT a');
      await expect(tx.query(`UPDATE customer SET credit_limit = 10 WHERE id = $1`, [cust])).rejects.toThrow(/customer_credit_limit_currency_ck/);
      await tx.query('ROLLBACK TO SAVEPOINT a');
      await expect(tx.query(`UPDATE company_setting SET payment_terms_standard_days = '{}'`)).rejects.toThrow(/company_setting_terms_days_ck/);
    });
  });
});

describe('the real PDF with payment terms (needs Chromium; skipped with a reason when there is none)', async () => {
  const available = chromePath() ? await pdfEngineAvailable() : false;
  if (!available) it('skipped: no Chromium found (set PDF_CHROME_PATH)', () => undefined);
  (available ? it : it.skip)('states the terms in the PDF text, English and Arabic, and never the limit or the note', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await on(tx);
      const rfq = await mkRfq(tx, w, 'FCL');
      await chosen(tx, rfq.id);
      await saveCustomerTerms(tx, actor(w), await customerOf(tx, rfq.id), { kind: 'credit', days: 30, creditLimit: 777, creditCurrency: 'USD', note: 'Hidden Zanzibar note' });
      const real = { store, render: renderQuotePdf, now: NOW };
      await draftQuotation(tx, actor(w), rfq.id, { ...input, language: 'both', terms: { kind: 'credit', days: 30 } }, real);
      const t = (await extractText({ filename: 'q.pdf', mime: 'application/pdf', bytes: (await quotationPdf(tx, store, rfq.id))!.bytes })).text;
      expect(t).toContain('Payment within 30 days');
      expect(t).toMatch(/[\uFB50-\uFEFF][^\n]*\b30\b[^\n]*[\uFB50-\uFEFF]/);   // the Arabic line comes out as shaped letters around the number (the exact Arabic wording is asserted on the page HTML)
      for (const s of ['777', 'Zanzibar', 'limit']) expect(t, s).not.toContain(s);
    });
  });
});
