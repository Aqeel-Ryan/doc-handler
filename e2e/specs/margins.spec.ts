import { expect, test } from './roles';
import { langOf, unique } from './intake-support';

// The coordinator's own margin (decision 77): the default on Account, the Margins card on a customer's page, and no Markup rules page or menu entry. The suggestion and the manager's approval are walked
// by the quotation, compare and manager specs; the remembered margin per customer and lane by packages/quoting/test/margin.db.test.ts and apps/api/test/margins-api.db.test.ts.
test.describe.serial('the coordinator\'s margins', () => {
  test('My default margin: saved, kept after a reload, refused above 99.99, cleared again', async ({ page }) => {
    await page.goto('/account');
    const card = page.getByTestId('default-margin');
    await expect(card).toBeVisible();
    const input = card.getByTestId('default-margin-input');
    try {
      await input.fill('7.5');
      await card.locator('button[type="submit"]').click();
      await expect(card.locator('.status-line.ok')).toBeVisible();
      await page.reload();
      await expect(page.getByTestId('default-margin-input')).toHaveValue('7.5');
      await page.getByTestId('default-margin-input').fill('100');
      await card.locator('button[type="submit"]').click();
      await expect(card.locator('.status-line.bad')).toBeVisible();
    } finally {
      await page.goto('/account');
      await page.getByTestId('default-margin-input').fill('');
      await page.getByTestId('default-margin').locator('button[type="submit"]').click();
      await expect(page.getByTestId('default-margin').locator('.status-line.ok')).toBeVisible();
      await page.reload();
      await expect(page.getByTestId('default-margin-input')).toHaveValue('');
    }
  });

  test('a customer\'s page has the Margins card; nothing is remembered for a new customer; there is no Markup rules page or menu entry', async ({ page }, info) => {
    const name = unique('E2E Margins');
    await page.goto('/customers');
    await page.getByTestId('add-customer').click();
    const form = page.getByTestId('customer-form');
    await form.locator('input[name="name"]').fill(name);
    await form.locator('input[name="contactName0"]').fill('Mariam Buyer');
    await form.locator('input[name="contactEmail0"]').fill(`mariam-${Date.now().toString(36)}@e2e-margins.test`);
    await page.getByTestId('customer-save').click();
    await expect(form).toHaveCount(0);
    await page.locator('input[name="q"]').fill(name);
    await page.locator('input[name="q"]').press('Enter');
    await page.getByTestId('customer-row').filter({ hasText: name }).locator('a.row-link').click();
    await expect(page.locator('h1')).toContainText(name);
    await expect(page.getByTestId('customer-margins')).toBeVisible();
    await expect(page.getByTestId('customer-margins-empty')).toBeVisible();
    await expect(page.locator('a[href="/margin-rules"]')).toHaveCount(0);
    const gone = await page.goto('/margin-rules');
    expect(gone?.status()).toBe(404);
    await expect(page.locator('html')).toHaveAttribute('lang', langOf(info));
  });
});
