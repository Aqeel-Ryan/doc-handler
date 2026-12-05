import { asPerson, expect, test } from './roles';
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

test.describe.serial('the account owner', () => {
  const name = unique('E2E Owned');
  test('a coordinator takes a customer nobody owns, and it is kept', async ({ page }) => {
    await page.goto('/customers');
    await page.getByTestId('add-customer').click();
    await page.getByTestId('customer-form').locator('input[name="name"]').fill(name);
    await page.getByTestId('customer-save').click();
    await expect(page.getByTestId('customer-form')).toHaveCount(0);
    await page.goto(`/customers?q=${encodeURIComponent(name)}`);
    await page.getByTestId('customer-row').filter({ hasText: name }).locator('a.row-link').click();
    await page.getByTestId('customer-take').click();
    await expect(page.getByTestId('customer-take')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('select[name="accountOwnerId"] option:checked')).toHaveText('Sara Coordinator');
  });

  test('another coordinator sees the account owner but cannot change it', async ({ browser }, info) => {
    const { ctx, page } = await asPerson(browser, 'omar', info);
    await page.goto(`/customers?q=${encodeURIComponent(name)}`);
    await page.getByTestId('customer-row').filter({ hasText: name }).locator('a.row-link').click();
    await expect(page.locator('select[name="accountOwnerId"]')).toHaveCount(0);
    await expect(page.getByTestId('account-owner')).toContainText('Sara Coordinator');
    await expect(page.getByTestId('customer-edit')).toHaveCount(0);
    await ctx.close();
  });
});

test.describe('the Owner and customers', () => {
  test.use({ who: 'owner' });
  test('reads the customers (to set their standing terms) and cannot add one', async ({ page }) => {
    await page.goto('/customers');
    await expect(page.getByTestId('customer-row').first()).toBeVisible();
    await expect(page.getByTestId('add-customer')).toHaveCount(0);
  });
});
