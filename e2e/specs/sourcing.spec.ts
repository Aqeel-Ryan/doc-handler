import { openTip } from './support';
import { expect, test, type Page } from '@playwright/test';
import { apiGet, apiSend, langOf, unique } from './intake-support';
import { openRfqOf as openScreen, paneUrl } from './review-support';

/** A seeded RFQ on one of the two screens: "Check the request" (who to ask, the drafts) or "Review the price" (the replies, the prices, the comparison). */
async function openRfqOf(page: Page, customer: string, which: 'check' | 'price' | 'drafts' | 'quotes' = 'price') {
  if (which === 'check' || which === 'price') { await openScreen(page, customer, which); return; }
  // the partner requests are on "Ask the partners" (the RFQ's next step once they are drafted); the partners' prices on "Compare prices" (round 3.2: the steps of the pane)
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer)!;
  await page.goto(which === 'drafts' ? paneUrl(row.id) : paneUrl(row.id, 'compare'));
  await expect(page.getByTestId('rfq-pane')).toBeVisible();
}

test('an RFQ that is not ready lists what is missing and the one button is refused with it', async ({ page }) => {
  const made = await apiSend<{ id: string }>(page, 'POST', '/rfqs', { customer: { name: unique('E2E Blank'), email: `b${Date.now().toString(36)}@blank-e2e.test` }, lane: { mode: 'FCL', equipment: {} }, source: 'form' });
  await page.goto(paneUrl(made.id, 'check_request'));
  const missing = page.getByTestId('readiness');
  await expect(missing).toBeVisible();
  for (const f of ['origin', 'destination', 'container_type']) await expect(missing.locator(`li[data-field="${f}"]`)).toBeVisible();
  await expect(page.getByTestId('start-sourcing')).toHaveCount(0);   // the one button of the screen asks the partners
  await page.getByTestId('looks-right').click();
  await expect(page.getByTestId('refusal-start')).toBeVisible();
  await expect(page.getByTestId('sourcing')).toHaveCount(0);   // no partner draft exists
});

// One ready RFQ per language: the steps below go on from one another.
test.describe.serial('a ready RFQ', () => {
  test('drafting the requests writes one draft for the matching partner, without the customer', async ({ page }, info) => {
    const customer = `Sourcing Ready ${langOf(info)}`;
    await openRfqOf(page, customer, 'check');
    const match = page.locator('[data-testid="match"][data-name="E2E Seaway Lines"]');
    await expect(match).toBeVisible();
    await expect(match.getByTestId('match-reason')).toContainText('CN');
    await expect(page.getByTestId('readiness')).toHaveCount(0);
    await page.getByTestId('looks-right').click();
    const draft = page.locator('[data-testid="sourcing-draft"][data-partner="E2E Seaway Lines"]');
    await expect(draft).toBeVisible();
    await expect(draft.locator('textarea[name="sdraftBody"]')).not.toHaveValue(new RegExp(customer, 'i'));
    await expect(draft.locator('input[name="sdraftSubject"]')).not.toHaveValue(new RegExp(customer, 'i'));
    await expect(draft).toContainText('rates@e2e-seaway.test');
    await expect(page.getByTestId('deadline')).toBeVisible();
    // there is no "Close and compare" any more: the comparison opens by itself on "Review the price"; the Extend choices run from 1 day to 30 days
    await expect(page.getByTestId('close-compare')).toHaveCount(0);
    expect(await page.locator('select[name="extendHours"] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(['24', '48', '72', '120', '168', '336', '720']);
  });

  test('a draft edited to name the customer is refused, with the reason shown', async ({ page }, info) => {
    const customer = `Sourcing Ready ${langOf(info)}`;
    await openRfqOf(page, customer, 'drafts');
    const draft = page.locator('[data-testid="sourcing-draft"][data-partner="E2E Seaway Lines"]');
    const body = draft.locator('textarea[name="sdraftBody"]');
    await body.fill(`${await body.inputValue()}\nThis is for ${customer}.`);
    await draft.getByTestId('sdraft-save').click();
    await expect(draft.getByTestId('sdraft-msg')).toContainText(customer);
    await page.reload();
    await expect(draft.locator('textarea[name="sdraftBody"]')).not.toHaveValue(new RegExp(customer, 'i'));
  });

  test('a pasted reply becomes a quote that says Direct and Port to port', async ({ page }) => {
    const customer = `Sourcing Ready ${langOf(test.info())}`;
    await openRfqOf(page, customer);
    await page.getByTestId('paste-reply-fold').locator('summary').click();
    const form = page.getByTestId('paste-reply');
    await form.locator('select[name="pasteReplyPartner"]').selectOption({ label: 'E2E Seaway Lines' });
    await form.locator('textarea[name="pasteReplyText"]').fill('Hello, our rate is USD 1,450 per 40HC, direct service, port to port. Regards, Wei');
    await form.getByTestId('paste-reply-add').click();
    const row = page.locator('[data-testid="quote-row"][data-partner="E2E Seaway Lines"]').first();
    await expect(row).toBeVisible();
    await expect(row).toContainText('1,450');
    await expect(row.getByTestId('quote-routing')).toHaveText(/Direct|مباشر/);
    await expect(row.getByTestId('quote-coverage')).toHaveText(/Port to port|من ميناء إلى ميناء/);
    await expect(page.getByTestId('reply').first()).toBeVisible();
  });

  test('a quote entered by hand shows in the table', async ({ page }) => {
    const customer = `Sourcing Ready ${langOf(test.info())}`;
    await openRfqOf(page, customer);
    await page.getByTestId('quote-enter').click();
    const form = page.getByTestId('quote-form');
    await form.locator('select[name="quotePartner"]').selectOption({ label: 'E2E Seaway Lines' });
    await form.locator('input[name="quoteAmount"]').fill('1800');
    await form.locator('select[name="quoteUnit"]').selectOption('per_container');   // nothing is chosen for the person
    await form.getByTestId('covers-freight').check();
    await form.locator('input[name="quoteTransit"]').fill('21');
    await form.locator('select[name="quoteRouting"]').selectOption('direct');
    await form.getByTestId('quote-save').click();
    const row = page.locator('[data-testid="quote-row"]', { hasText: '1,800' });
    await expect(row).toBeVisible();
    await expect(row.getByTestId('quote-routing')).toHaveText(/Direct|مباشر/);
  });
});

// A price typed in says what it covers: the boxes (none ticked to start with) and the charge lines decide whether the comparison treats it as complete (FOB, our customer the buyer: freight and destination).
test.describe.serial('a hand-entered price says what it covers', () => {
  const partnerOption = 'E2E Seaway Lines';
  test('the comparison opens by itself once a price is in; a price with freight only is incomplete in the comparison', async ({ page }, info) => {
    await openRfqOf(page, `Hand Entry ${langOf(info)}`);
    await expect(page.getByTestId('compare-table')).toHaveCount(0);   // no price yet: nothing to compare
    await page.getByTestId('quote-enter').click();
    const form = page.getByTestId('quote-form');
    await expect(form.getByTestId('quote-covers')).toBeVisible();
    // the form starts on the company's quotation currency; the unit and what the price covers start unselected (nothing is assumed), and it will not save until they are chosen
    await expect(form.locator('input[name="quoteCurrency"]')).toHaveValue('USD');
    await expect(form.locator('select[name="quoteUnit"]')).toHaveValue('');
    for (const k of ['origin', 'freight', 'destination']) await expect(form.getByTestId(`covers-${k}`)).not.toBeChecked();
    await form.locator('select[name="quotePartner"]').selectOption({ label: partnerOption });
    await form.locator('input[name="quoteAmount"]').fill('1000');
    await form.getByTestId('quote-save').click();
    await expect(form.getByRole('alert')).toContainText(langOf(info) === 'ar' ? 'اختاروا وحدة السعر' : 'Choose what the price is per');
    await form.locator('select[name="quoteUnit"]').selectOption('per_container');
    await form.getByTestId('quote-save').click();
    await expect(form.getByRole('alert')).toContainText(langOf(info) === 'ar' ? 'حددوا شيئاً واحداً' : 'Tick at least one thing the price covers');
    await form.getByTestId('covers-freight').check();
    await form.getByTestId('quote-save').click();
    const row = page.locator('[data-testid="quote-row"]', { hasText: '1,000' });
    await expect(row).toBeVisible();
    await expect(row.getByTestId('quote-covers-line')).toBeVisible();
    await expect(page.getByTestId('compare-table')).toBeVisible();   // opened by the screen itself: nobody pressed "Close and compare"
    const opt = page.locator(`[data-testid="option-row"][data-partner="${partnerOption}"]`);
    await expect(opt).toHaveAttribute('data-complete', 'no');
    await expect(opt.getByTestId('part-destination')).toHaveAttribute('data-state', 'missing');
  });

  test('correcting the quote to cover the destination makes it complete; a destination charge line does the same and is added to the price', async ({ page }, info) => {
    await openRfqOf(page, `Hand Entry ${langOf(info)}`);
    const opt = () => page.locator(`[data-testid="option-row"][data-partner="${partnerOption}"]`);
    await page.getByTestId('quote-correct').first().click();
    const form = page.getByTestId('quote-form');
    await form.getByTestId('covers-destination').check();
    await form.getByTestId('quote-save').click();
    await expect(form).toHaveCount(0);
    // the pane reads the new comparison (new option ids) before a choice is made on it
    await Promise.all([page.waitForResponse((r) => r.request().method() === 'GET' && /\/rfqs\/[0-9a-f-]+\/compare$/.test(new URL(r.url()).pathname)), page.getByTestId('compare-again').click()]);
    await expect(opt()).toHaveAttribute('data-complete', 'yes');
    await expect(opt().getByTestId('part-destination')).toHaveAttribute('data-state', 'priced');
    await expect(opt().getByTestId('part-destination')).toContainText(langOf(test.info()) === 'ar' ? 'مشمول في السعر المكتوب' : 'covered by the typed price');
    await expect(opt().getByTestId('option-price')).toContainText('1,000');
    // untick it, and give the destination charge as a line instead
    await page.getByTestId('quote-correct').first().click();
    const again = page.getByTestId('quote-form');
    await again.getByTestId('covers-destination').uncheck();
    await again.getByTestId('line-add').click();
    await again.locator('input[name="lineLabel0"]').fill('THC');
    await again.locator('input[name="lineAmount0"]').fill('250');
    await again.getByTestId('quote-save').click();
    await expect(again).toHaveCount(0);
    // the pane reads the new comparison (new option ids) before a choice is made on it
    await Promise.all([page.waitForResponse((r) => r.request().method() === 'GET' && /\/rfqs\/[0-9a-f-]+\/compare$/.test(new URL(r.url()).pathname)), page.getByTestId('compare-again').click()]);
    await expect(opt()).toHaveAttribute('data-complete', 'yes');
    await expect(opt().getByTestId('option-price')).toContainText('1,250');
    await expect(opt().getByTestId('part-destination')).toContainText('250');
  });
});

// Round 7: each value shows the sentence of the partner's mail it came from (the seed stores them for the "Incomplete Choice" quotes), in English and Arabic, as plain text that runs the right way.
test('a quote read from a mail shows the sentence each value came from, beside the value', async ({ page }, info) => {
  await openRfqOf(page, `Incomplete Choice ${langOf(info)}`, 'quotes');
  const row = page.locator('[data-testid="quote-row"]').first();
  await expect(row).toBeVisible();
  await expect(row.getByTestId('evidence-price')).toContainText('Our all-in rate is USD 1,000 for the whole shipment, port to port.');
  await expect(row.getByTestId('evidence-transit')).toContainText('Transit time 28 days.');
  await expect(row.getByTestId('evidence-routing')).toContainText('Direct service to Hamad.');
  await expect(row.getByTestId('evidence-coverage')).toContainText('port to port');
  // plain text with dir="auto", never HTML; the value itself is still the one the table always showed
  await expect(row.getByTestId('evidence-price').locator('q')).toHaveAttribute('dir', 'auto');
  await expect(row.getByTestId('quote-routing')).toHaveText(/Direct|مباشر/);
});

// Round 7 (two lanes): one request per partner, listing both lanes for a partner that covers both; a quote read from it asks which lane it covers.
test.describe.serial('a two-lane RFQ', () => {
  test('drafting the requests writes ONE request for the partner that covers both lanes, with both lanes listed and no customer', async ({ page }, info) => {
    const customer = `Two Lane Draft ${langOf(info)}`;
    await openRfqOf(page, customer, 'check');
    await expect(page.getByTestId('lane-heading')).toHaveCount(2);
    await openTip(page, 'one-request-note');
    await expect(page.getByTestId('one-request-note')).toBeVisible();
    await page.getByTestId('looks-right').click();
    const both = page.locator('[data-testid="sourcing-draft"][data-partner="E2E Both Lanes"]');
    await expect(both).toBeVisible();
    await expect(page.locator('[data-testid="sourcing-draft"][data-partner="E2E Both Lanes"]')).toHaveCount(1);
    await expect(both.getByTestId('request-lanes')).toHaveAttribute('data-lanes', '2');
    const body = both.locator('textarea[name="sdraftBody"]');
    await expect(body).toHaveValue(/Lane 1: .*\(CNSHA\).*by sea/);
    await expect(body).toHaveValue(/Lane 2: .*\(QAHMD\).*\(QADOH\) by road, 1 truck/);
    await expect(body).toHaveValue(/a rate per lane, or a through rate for both lanes \(say which\)/);
    await expect(body).not.toHaveValue(new RegExp(customer, 'i'));
    // the partner that covers lane 1 only is asked about lane 1 only
    const seaway = page.locator('[data-testid="sourcing-draft"][data-partner="E2E Seaway Lines"]');
    await expect(seaway.getByTestId('request-lanes')).toHaveAttribute('data-lanes', '1');
    await expect(seaway.locator('textarea[name="sdraftBody"]')).not.toHaveValue(/Lane 2/);
  });

  test('a price that waits for its lane asks which lane it covers; the hand form has the lane chooser; saying "both" makes it a through rate', async ({ page }, info) => {
    await openRfqOf(page, `Two Lane Quote ${langOf(info)}`);
    const row = page.locator('[data-testid="quote-row"]').first();
    await expect(row.getByTestId('quote-needs-lane')).toBeVisible();
    await expect(row.getByTestId('assign-lane-1')).toBeVisible();
    await expect(row.getByTestId('assign-lane-2')).toBeVisible();
    // the hand-entry form: a lane has to be chosen
    await page.getByTestId('quote-enter').click();
    const form = page.getByTestId('quote-form');
    await expect(form.getByTestId('lane-choice')).toBeVisible();
    await form.locator('select[name="quotePartner"]').selectOption({ label: 'E2E Both Lanes' });
    await form.locator('input[name="quoteAmount"]').fill('900');
    await form.locator('select[name="quoteUnit"]').selectOption('per_container');
    await form.getByTestId('covers-freight').check();
    await form.getByTestId('quote-save').click();
    await expect(form.getByRole('alert')).toBeVisible();
    await form.getByRole('button').last().click();
    await row.getByTestId('assign-lane-both').click();
    await expect(page.locator('[data-testid="quote-row"]').first().getByTestId('quote-lane')).toHaveAttribute('data-lane', 'both');
    await expect(page.getByTestId('quote-needs-lane')).toHaveCount(0);
  });
});
