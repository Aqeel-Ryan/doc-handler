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
