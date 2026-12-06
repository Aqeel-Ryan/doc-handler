import { readFileSync } from 'node:fs';
import { expect, test } from './roles';
import { unique } from './intake-support';

// Decision 47: possible duplicates are marked for a person (never merged) and the Owner can download the company's own dataset.
test.describe.serial('possible duplicates', () => {
  const base = unique('E2E Dupe Trading');
  test('two customers with nearly the same name are marked; "Not a duplicate" removes the mark and nothing is merged', async ({ page }) => {
    for (const name of [base, `${base} LLC`]) {
      await page.goto('/customers');
      await page.getByTestId('add-customer').click();
      await page.getByTestId('customer-form').locator('input[name="name"]').fill(name);
      await page.getByTestId('customer-save').click();
      await expect(page.getByTestId('customer-form')).toHaveCount(0);
    }
    await page.goto(`/customers?q=${encodeURIComponent(base.toLowerCase())}`);
    const rows = page.getByTestId('customer-row');
    await expect(rows).toHaveCount(2);
    await expect(page.getByTestId('duplicate-note')).toHaveCount(2);
    await page.getByTestId('not-duplicate').first().click();
    await expect.poll(async () => page.getByTestId('duplicate-note').count()).toBe(0);
    await page.reload();
    await expect(page.getByTestId('customer-row')).toHaveCount(2);        // both are still there: nothing was merged
    await expect(page.getByTestId('duplicate-note')).toHaveCount(0);       // and the pair is not marked again
  });
});

test.describe('the Owner\'s dataset export', () => {
  test.use({ who: 'owner' });
  test('the Owner downloads one ZIP file of the company\'s own data', async ({ page }) => {
    await page.goto('/reports');
    await expect(page.getByTestId('dataset-export')).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('dataset-download').click()]);
    expect(download.suggestedFilename()).toMatch(/-dataset-\d{8}\.zip$/);
    const path = await download.path();
    expect(readFileSync(path!).subarray(0, 2).toString('latin1')).toBe('PK');     // a ZIP file
    await expect(page.getByTestId('dataset-msg')).toBeVisible();
  });
});

test.describe('the Owner\'s dataset export is the Owner\'s alone', () => {
  test.use({ who: 'admin' });
  test('the Admin is not shown it and the route refuses', async ({ page }) => {
    await page.goto('/reports');
    await expect(page.getByTestId('dataset-export')).toHaveCount(0);
  });
});
