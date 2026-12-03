import { expect, test, type Page } from '@playwright/test';
import { apiGet, apiSend, langOf, unique } from './intake-support';

async function openRfqOf(page: Page, customer: string) {
  await page.goto('/rfqs');
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?scope=all&tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(`/rfqs/${row!.id}`);
  await expect(page.getByTestId('sourcing')).toBeVisible();
}

test('an RFQ that is not ready lists what is missing and the button stays off', async ({ page }) => {
  const made = await apiSend<{ id: string }>(page, 'POST', '/rfqs', { customer: { name: unique('E2E Blank'), email: `b${Date.now().toString(36)}@blank-e2e.test` }, lane: { mode: 'FCL', equipment: {} }, source: 'form' });
  await page.goto(`/rfqs/${made.id}`);
  const missing = page.getByTestId('sourcing-missing');
  await expect(missing).toBeVisible();
  for (const f of ['origin', 'destination', 'container_type']) await expect(missing.locator(`li[data-field="${f}"]`)).toBeVisible();
  await expect(page.getByTestId('start-sourcing')).toBeDisabled();
  await expect(page.getByTestId('sourcing-no-send')).toBeVisible();
});

// One ready RFQ per language: the steps below go on from one another.
test.describe.serial('a ready RFQ', () => {
  test('drafting the requests writes one draft for the matching partner, without the customer', async ({ page }, info) => {
    const customer = `Sourcing Ready ${langOf(info)}`;
    await openRfqOf(page, customer);
    const match = page.locator('[data-testid="match"][data-name="E2E Seaway Lines"]');
    await expect(match).toBeVisible();
    await expect(match.getByTestId('match-reason')).toContainText('CN');
    await expect(page.getByTestId('sourcing-missing')).toHaveCount(0);
    await page.getByTestId('start-sourcing').click();
    const draft = page.locator('[data-testid="sourcing-draft"][data-partner="E2E Seaway Lines"]');
    await expect(draft).toBeVisible();
    await expect(draft.locator('textarea[name="sdraftBody"]')).not.toHaveValue(new RegExp(customer, 'i'));
    await expect(draft.locator('input[name="sdraftSubject"]')).not.toHaveValue(new RegExp(customer, 'i'));
    await expect(draft).toContainText('rates@e2e-seaway.test');
    await expect(page.getByTestId('deadline')).toBeVisible();
    // "Close and compare" is not offered while no price is in and the deadline is ahead; the Extend choices run from 1 day to 30 days
    await expect(page.getByTestId('close-compare')).toHaveCount(0);
    expect(await page.locator('select[name="extendHours"] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(['24', '48', '72', '120', '168', '336', '720']);
  });

  test('a draft edited to name the customer is refused, with the reason shown', async ({ page }, info) => {
    const customer = `Sourcing Ready ${langOf(info)}`;
    await openRfqOf(page, customer);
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
    await form.locator('input[name="quoteTransit"]').fill('21');
    await form.locator('select[name="quoteRouting"]').selectOption('direct');
    await form.getByTestId('quote-save').click();
    const row = page.locator('[data-testid="quote-row"]', { hasText: '1,800' });
    await expect(row).toBeVisible();
    await expect(row.getByTestId('quote-routing')).toHaveText(/Direct|مباشر/);
  });
});

// A price typed in says what it covers: the boxes (freight ticked to start with) and the charge lines decide whether the comparison treats it as complete (FOB, our customer the buyer: freight and destination).
test.describe.serial('a hand-entered price says what it covers', () => {
  const partnerOption = 'E2E Seaway Lines';
  test('Close and compare is offered only once a price is in; a price with freight only is incomplete in the comparison', async ({ page }, info) => {
    await openRfqOf(page, `Hand Entry ${langOf(info)}`);
    await expect(page.getByTestId('close-compare')).toHaveCount(0);
    await page.getByTestId('quote-enter').click();
    const form = page.getByTestId('quote-form');
    await expect(form.getByTestId('quote-covers')).toBeVisible();
    await expect(form.getByTestId('covers-freight')).toBeChecked();
    await expect(form.getByTestId('covers-origin')).not.toBeChecked();
    await expect(form.getByTestId('covers-destination')).not.toBeChecked();
    await form.locator('select[name="quotePartner"]').selectOption({ label: partnerOption });
    await form.locator('input[name="quoteAmount"]').fill('1000');
    await form.getByTestId('quote-save').click();
    const row = page.locator('[data-testid="quote-row"]', { hasText: '1,000' });
    await expect(row).toBeVisible();
    await expect(row.getByTestId('quote-covers-line')).toBeVisible();
    await expect(page.getByTestId('close-compare')).toBeVisible();
    await page.getByTestId('compare-run').click();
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
    await page.getByTestId('compare-run').click();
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
    await page.getByTestId('compare-run').click();
    await expect(opt()).toHaveAttribute('data-complete', 'yes');
    await expect(opt().getByTestId('option-price')).toContainText('1,250');
    await expect(opt().getByTestId('part-destination')).toContainText('250');
  });
});

// Round 7: each value shows the sentence of the partner's mail it came from (the seed stores them for the "Incomplete Choice" quotes), in English and Arabic, as plain text that runs the right way.
test('a quote read from a mail shows the sentence each value came from, beside the value', async ({ page }, info) => {
  await openRfqOf(page, `Incomplete Choice ${langOf(info)}`);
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
