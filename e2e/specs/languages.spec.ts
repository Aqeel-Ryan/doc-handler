import { expect, test } from '@playwright/test';
import { expectDirection, type Lang } from '../support';

// The language of drafts to a customer (D-64): set on the customer, kept, and put back (other journeys read these customers).
test('a customer\'s draft language is set on the Clients page, kept after a reload, and put back', async ({ page }, info) => {
  const l = info.project.name as Lang;
  await page.goto('/clients');
  await expectDirection(page, l);
  const row = page.getByTestId('client-row').filter({ hasText: `Notice Client ${l.toUpperCase()}` });
  const select = row.locator(`select[name^="language-"]`);
  await expect(select).toHaveValue('en');   // English until someone says otherwise
  await select.selectOption('both');
  await row.getByTestId('save-language').click();
  await expect(row.getByTestId('language-saved')).toBeVisible();
  await page.reload();
  await expect(row.locator(`select[name^="language-"]`)).toHaveValue('both');
  await page.screenshot({ path: `e2e/.results/client-language-${l}.png`, fullPage: true });
  await row.locator(`select[name^="language-"]`).selectOption('en');
  await row.getByTestId('save-language').click();
  await expect(row.getByTestId('language-saved')).toBeVisible();
});
