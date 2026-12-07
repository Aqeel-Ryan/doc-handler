import pg from 'pg';
import { expect, test } from '@playwright/test';
import { apiGet, langOf, makeRfq } from './intake-support';
import { ORIGIN } from './support';
import { asPersonApi } from './roles';
import { paneUrl } from './review-support';

// THE WEEKLY LCL LIST (decisions 50 and 51), in the browser, English first (decision 52): asked once, inline, the first time this person has a quotation on an LCL lane; off until answered; the address is inside the
// company only; another person's answer is never shown to or changed for this person; the list is opened as a draft in the person's OWN mailbox (nothing is sent by MARSA). The worker's weekly pass has its own tests
// (packages/outcome/test/lcl-digest.db.test.ts); here a prepared list is put in the database the way that pass writes it.
test.describe.configure({ mode: 'serial' });

async function withDb<T>(fn: (c: pg.Client, sara: string) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenant = (await c.query(`SELECT tenant_id FROM company_directory LIMIT 1`)).rows[0].tenant_id as string;
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    const sara = (await c.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
    const out = await fn(c, sara);
    await c.query('COMMIT');
    return out;
  } finally { await c.end(); }
}

test.describe('weekly LCL list', () => {
  let rfqId = '';
  test.beforeEach(({ page: _page }, info) => { test.skip(langOf(info) === 'ar', 'English first (decision 52)'); });

  test('before any LCL quotation: the page says she is asked later and offers no switch; the Account page does not link it', async ({ page }) => {
    const made = await makeRfq(page, { mode: 'LCL', goods: 'Spare parts' });
    rfqId = made.id;
    await page.goto('/account/lcl-digest');
    await expect(page.getByTestId('lcl-digest-not-asked')).toBeVisible();
    await expect(page.getByTestId('lcl-digest-switch')).toHaveCount(0);
    await page.goto('/account');
    await expect(page.getByRole('link', { name: 'My weekly LCL list' })).toHaveCount(0);
    // the question is not offered on the price page while she has no quotation on an LCL lane
    await page.goto(paneUrl(rfqId, 'price_quotation'));   // its pane (round 3.2), on its next step
    await expect(page.getByTestId('rfq-pane')).toBeVisible();
    await expect(page.locator('[data-testid^="pane-content-"] .pane-step')).toBeVisible();
    await expect(page.getByTestId('lcl-digest-ask')).toHaveCount(0);
  });

  test('after her first quotation on an LCL lane the question appears inline, once: the options with one line each; "yes" asks for one inside address', async ({ page }) => {
    await withDb(async (c, sara) => {
      const opt = (await c.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, routing, transit_days, components) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Seaway'], 'USD', 100, true, 'direct', 20, $2::jsonb) RETURNING id`, [rfqId, JSON.stringify({ origin: { state: 'missing' }, freight: { state: 'priced', amount: 100, currency: 'USD' }, destination: { state: 'missing' } })])).rows[0].id as string;
      await c.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, status, created_by) VALUES (app_current_tenant(), $1, 1, $2, 'USD', 100, 10, 110, $3, '2099-01-01', 'withdrawn', $3)`, [rfqId, opt, sara]);   // a quotation she made and withdrew: it counts as made, and it keeps the page plain
    });
    await page.goto(paneUrl(rfqId, 'price_quotation'));
    const ask = page.getByTestId('lcl-digest-ask');
    await expect(ask).toBeVisible();
    await expect(page.getByTestId('ask-once-question')).toContainText('weekly list of your own LCL RFQs');
    await expect(page.getByTestId('ask-once-option-on')).toContainText('MARSA prepares a draft listing your own LCL RFQs, with volume, weight, ready date and stage, and no prices');
    await expect(page.getByTestId('ask-once-option-off')).toContainText('Nothing is prepared');
    await page.getByTestId('ask-once-option-on').click();
    await page.getByTestId('ask-once-save').click();
    // the same flow asks for the one address, inside the company only
    const address = page.getByTestId('lcl-digest-address');
    await expect(address).toBeVisible();
    await page.getByTestId('lcl-digest-to').fill('boss@outside-company.test');
    await page.getByTestId('lcl-digest-address-save').click();
    await expect(address).toContainText('is not inside the company');
    await page.getByTestId('lcl-digest-to').fill('omar@e2e.test');
    await page.getByTestId('lcl-digest-address-save').click();
    await expect(address.getByRole('status')).toContainText('Saved');
    // never asked again
    await page.reload();
    await expect(page.getByTestId('lcl-digest-ask')).toHaveCount(0);
  });

  test('her page: with Aqeel on the answer is shown and changed by asking Aqeel; with Aqeel off the switch changes it; another person is never asked early and nothing of hers changes for them', async ({ page, browser }, info) => {
    const setAqeel = (on: boolean) => asPersonApi(browser, 'admin', info, 'PATCH', '/settings/system', { aqeelEnabled: on });
    await page.goto('/account');
    await page.getByRole('link', { name: 'My weekly LCL list' }).click();
    await expect(page.getByTestId('lcl-digest-aqeel-note')).toContainText('ask Aqeel');   // decisions 39 and 51: while Aqeel is on, no switch here
    await expect(page.getByTestId('lcl-digest-off')).toHaveCount(0);
    await setAqeel(false);
    try {   // Aqeel is switched back on for the company even when a step below fails (round 3.0)
      await page.reload();
      await expect(page.getByTestId('lcl-digest-on')).toBeChecked();
      await expect(page.getByTestId('lcl-digest-to')).toHaveValue('omar@e2e.test');
      // Omar: not asked, off, no address, and no digest of hers
      const omar = await browser.newContext({ baseURL: ORIGIN, storageState: 'e2e/.auth/omar-en.json' });
      const theirs = await (await omar.request.get(`${ORIGIN}/api/proxy/me/lcl-digest`)).json() as { on: boolean; answered: boolean; address: string | null; digests: unknown[] };
      expect(theirs).toMatchObject({ on: false, answered: false, address: null, digests: [] });
      const pend = await (await omar.request.get(`${ORIGIN}/api/proxy/me/choices/pending?keys=lcl_digest`)).json() as { choices: unknown[] };
      expect(pend.choices).toHaveLength(0);   // he has made no quotation on an LCL lane: not asked
      // she switches it off on her page: saved, and Omar's is still as it was
      await page.getByTestId('lcl-digest-off').check();
      await expect(page.getByTestId('lcl-digest-msg')).toContainText('Saved');
      await page.reload();
      await expect(page.getByTestId('lcl-digest-off')).toBeChecked();
      expect(await (await omar.request.get(`${ORIGIN}/api/proxy/me/lcl-digest`)).json()).toMatchObject({ on: false, answered: false });
      await page.getByTestId('lcl-digest-on').check();
      await expect(page.getByTestId('lcl-digest-msg')).toContainText('Saved');
      await omar.close();
    } finally { await setAqeel(true); }
  });

  test('a prepared list is opened as a draft in her OWN mailbox: she reads and sends it herself; MARSA sends nothing', async ({ page }) => {
    await withDb(async (c, sara) => {
      await c.query(
        `INSERT INTO lcl_digest (tenant_id, user_id, week_start, to_addr, subject, body, rfq_count) VALUES (app_current_tenant(), $1, '2026-11-09', 'omar@e2e.test', 'LCL RFQs, week of 2026-11-09', $2, 1) ON CONFLICT DO NOTHING`,
        [sara, 'LCL RFQs, 2026-11-09 to 2026-11-15\n\nShanghai to Hamad\n- RFQ-2026-0001: quoted; 7.5 cbm; 3,000 kg; ready 2026-12-20; stage awaiting\n\n1 RFQ.']);
    });
    const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
    const sentBefore = ((await (await fetch(`${API}/__e2e/outbox`)).json()) as { mails: unknown[] }).mails.length;
    await page.goto('/account/lcl-digest');
    const item = page.getByTestId('lcl-digest-item').first();
    await expect(item).toContainText('LCL RFQs, week of 2026-11-09');
    await expect(item.getByTestId('lcl-digest-text')).toContainText('7.5 cbm');
    await expect(item.getByTestId('lcl-digest-text')).not.toContainText(/USD|price|markup|cost/i);
    await item.getByTestId('lcl-digest-draft').click();
    await expect(page.getByTestId('lcl-digest-msg')).toContainText('The draft is in the Drafts of your mailbox');
    // nothing left the machine: it is a draft in her mailbox until she sends it from there
    expect(((await (await fetch(`${API}/__e2e/outbox`)).json()) as { mails: unknown[] }).mails.length).toBe(sentBefore);
    const mine = await apiGet<{ digests: Array<{ body: string }> }>(page, '/me/lcl-digest');
    expect(mine.digests[0]!.body).toContain('RFQ-2026-0001');
  });
});
