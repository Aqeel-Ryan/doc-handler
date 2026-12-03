import { expect, test } from '@playwright/test';
import { expectDirection } from './support';
import { langOf, unique } from './intake-support';

test('the Owner adds a customer with a contact, finds it by search, and adds another contact', async ({ page }, info) => {
  const name = unique('E2E Customer');
  await page.goto('/customers');
  await expectDirection(page, langOf(info));
  await page.getByTestId('add-customer').click();
  const form = page.getByTestId('customer-form');
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="country"]').fill('QA');
  await form.locator('select[name="language"]').selectOption('ar');
  await form.locator('input[name="contactName0"]').fill('Fatima Buyer');
  await form.locator('input[name="contactEmail0"]').fill(`fatima-${Date.now().toString(36)}@e2e-customer.test`);
  await page.getByTestId('customer-save').click();
  await expect(form).toHaveCount(0);

  await page.locator('input[name="q"]').fill(name);
  await page.locator('input[name="q"]').press('Enter');
  await expect(page).toHaveURL(/q=/);
  const row = page.getByTestId('customer-row').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Fatima Buyer');
  await row.locator('a.row-link').click();
  await expect(page.locator('h1')).toContainText(name);
  await expect(page.getByTestId('contacts')).toContainText('Fatima Buyer');
  await page.locator('input[name="contactName"]').fill('Omar Second');
  await page.locator('input[name="contactEmail"]').fill(`omar-${Date.now().toString(36)}@e2e-customer.test`);
  await page.locator('input[name="contactEmail"]').press('Enter');
  await expect(page.getByTestId('contacts')).toContainText('Omar Second');
});

test('a search that finds nothing says so', async ({ page }) => {
  await page.goto('/customers?q=zzz-nobody-called-this');
  await expect(page.getByTestId('customers-empty')).toBeVisible();
});

test('the Owner sets the account owner and it is kept', async ({ page }) => {
  const name = unique('E2E Owned');
  await page.goto('/customers');
  await page.getByTestId('add-customer').click();
  await page.getByTestId('customer-form').locator('input[name="name"]').fill(name);
  await page.getByTestId('customer-save').click();
  await expect(page.getByTestId('customer-form')).toHaveCount(0);
  await page.goto(`/customers?q=${encodeURIComponent(name)}`);
  await page.getByTestId('customer-row').filter({ hasText: name }).locator('a.row-link').click();
  const select = page.locator('select[name="accountOwnerId"]');
  await select.selectOption({ label: 'Sara Coordinator' });
  await page.getByTestId('customer-edit').locator('button[type="submit"]').click();
  await expect(page.getByTestId('customer-edit').locator('.status-line.ok')).toBeVisible();
  await page.reload();
  await expect(page.locator('select[name="accountOwnerId"] option:checked')).toHaveText('Sara Coordinator');
});

test('a coordinator sees the account owner but cannot change it', async ({ browser }, info) => {
  const { signInAs, COORDINATOR } = await import('./intake-support');
  const { ctx, page } = await signInAs(browser, langOf(info), COORDINATOR.email, COORDINATOR.password);
  await page.goto('/customers');
  await expect(page.getByTestId('add-customer')).toBeVisible();
  const first = page.getByTestId('customer-row').first();
  test.skip((await page.getByTestId('customer-row').count()) === 0, 'no customer yet');
  await first.locator('a.row-link').click();
  await expect(page.locator('select[name="accountOwnerId"]')).toHaveCount(0);
  await expect(page.getByTestId('account-owner')).toBeVisible();
  await ctx.close();
});
