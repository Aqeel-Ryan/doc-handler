import { expect, test } from '@playwright/test';

test('the Owner saves visibility', async ({ page }) => {
  await page.goto('/settings');
  const select = page.locator('select[name="rfqVisibility"]');
  const next = (await select.inputValue()) === 'all' ? 'own_and_unassigned' : 'all';
  await select.selectOption(next);
  await page.locator('form button[type="submit"]').first().click();
  await expect(page.locator('.status-line.ok').first()).toBeVisible();
  await page.reload();
  await expect(page.locator('select[name="rfqVisibility"]')).toHaveValue(next);
});

test('the Owner adds a company domain, and a public webmail domain is refused', async ({ page }) => {
  await page.goto('/settings');
  const domain = `e2e-${Date.now()}.example.com`;
  await page.locator('input[name="domain"]').fill(domain);
  await page.locator('input[name="domain"]').press('Enter');
  await expect(page.getByTestId('domains')).toContainText(domain);
  await page.locator('input[name="domain"]').fill('gmail.com');
  await page.locator('input[name="domain"]').press('Enter');
  await expect(page.locator('.status-line.bad')).toBeVisible();
  await expect(page.getByTestId('domains')).not.toContainText('gmail.com');
});
