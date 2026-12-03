import { expect, test } from '@playwright/test';
import { langOf } from './intake-support';

// The seed puts two noise rows per language project in the ledger (an invoice and a thank-you), with no mailbox, so the make button is disabled.
test('the list shows the seeded rows, search narrows to one, and the make button is disabled with its reason', async ({ page }, info) => {
  const lang = langOf(info);
  await page.goto('/triage/ignored');
  const rows = page.getByTestId('ignored-row');
  await expect(page.getByTestId('ignored-list')).toBeVisible();
  const invoice = rows.filter({ hasText: `Invoice 4471 ${lang}` });
  const thanks = rows.filter({ hasText: `Thank you ${lang}` });
  await expect(invoice).toHaveCount(1);
  await expect(thanks).toHaveCount(1);
  await expect(invoice.getByTestId('ignored-reason')).toContainText('an invoice or receipt');
  await expect(invoice.locator('button')).toBeDisabled();
  await expect(invoice.getByTestId('ignored-cannot')).toBeVisible();

  await page.getByTestId('ignored-search').fill(`thanks-${lang}@`);
  await expect(rows.filter({ hasText: `Thank you ${lang}` })).toHaveCount(1);
  await expect(rows.filter({ hasText: `Invoice 4471 ${lang}` })).toHaveCount(0);
  await page.getByTestId('ignored-search').fill('zzz-no-such-mail');
  await expect(page.getByTestId('ignored-empty')).toBeVisible();
});

test('the Mail that needs a person page links to the list', async ({ page }) => {
  await page.goto('/triage');
  await page.getByTestId('ignored-link').click();
  await page.waitForURL(/\/triage\/ignored$/);
  await expect(page.getByTestId('ignored-list')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', /rtl|ltr/);
});
