import { expect, test } from '@playwright/test';
import { apiGet } from './intake-support';

// These need mail that waited for a person (the seed puts at least two in the ledger, with a mailbox that can return their text). Without them the specs skip and say why.
async function needSeed(page: import('@playwright/test').Page) {
  const t = await apiGet<{ count: number }>(page, '/triage');
  test.skip(t.count < 2, 'needs two open "mail that needs a person" items in the seed');
  return t.count;
}

test('the amber banner counts the mails and opens the list', async ({ page }) => {
  const count = await needSeed(page);
  await page.goto('/rfqs?scope=all&tab=all');
  const banner = page.getByTestId('triage-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(String(count));
  await banner.locator('button').click();
  await expect(page.getByTestId('triage-card')).toHaveCount(count);
  await expect(page.getByTestId('triage-card').first().locator('.triage-reason')).not.toBeEmpty();
});

test('Show mail reads the original now and says it is not kept', async ({ page }) => {
  await needSeed(page);
  await page.goto('/triage');
  const card = page.getByTestId('triage-card').first();
  await card.locator('button[aria-expanded]').first().click();
  const panel = card.getByTestId('mail-panel');
  await expect(panel.or(card.locator('.note-box'))).toBeVisible();
  if (await panel.count()) {
    await expect(panel.locator('.note-box')).toBeVisible();
    await expect(panel.locator('pre')).not.toBeEmpty();
  }
});

test('Not for us takes the mail off the list and the banner count drops', async ({ page }) => {
  const before = await needSeed(page);
  await page.goto('/triage');
  await expect(page.getByTestId('triage-card')).toHaveCount(before);
  await page.getByTestId('triage-card').first().locator('button').nth(2).click();
  await expect(page.getByTestId('triage-card')).toHaveCount(before - 1);
  const after = await apiGet<{ count: number }>(page, '/triage');
  expect(after.count).toBe(before - 1);
});

test('Make an RFQ from it opens the new RFQ', async ({ page }) => {
  await needSeed(page);
  await page.goto('/triage');
  await page.getByTestId('triage-card').first().locator('button.primary').click();
  await page.waitForURL(/\/rfqs\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('rfq-page')).toBeVisible();
});
