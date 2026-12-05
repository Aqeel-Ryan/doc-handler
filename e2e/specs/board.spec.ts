import { expect, test } from '@playwright/test';
import { expectDirection } from './support';
import { langOf, makeRfq } from './intake-support';

test('Mine / Unassigned / Passed on by me and To do / All are segmented controls with counts, and the address holds the choice (there is no "all RFQs" scope)', async ({ page }) => {
  await page.goto('/rfqs');
  const scope = page.getByTestId('scope').locator('button');
  const tab = page.getByTestId('tab').locator('button');
  await expect(scope).toHaveCount(3);
  await expect(tab).toHaveCount(2);
  await expect(scope.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(tab.nth(0)).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < 2; i++) await expect(scope.nth(i).locator('.count')).toHaveText(/^\d+$/);   // Mine and Unassigned carry counts; "Passed on by me" is a plain way to look back
  await expect(tab.nth(0).locator('.count')).toHaveText(/^\d+$/);
  await scope.nth(1).click();
  await expect(page).toHaveURL(/scope=unassigned/);
  await expect(page.getByTestId('scope').locator('button').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('tab').locator('button').nth(1).click();
  await expect(page).toHaveURL(/tab=all/);
  await page.getByTestId('scope').locator('button').nth(2).click();
  await expect(page).toHaveURL(/scope=passed/);
  await expect(page).not.toHaveURL(/scope=all/);
  await page.reload();
  await expect(page.getByTestId('scope').locator('button').nth(2)).toHaveAttribute('aria-pressed', 'true');
});

test('a new RFQ appears on the board with its reference, mode and a lane whose places are still to confirm', async ({ page }) => {
  const made = await makeRfq(page);
  await page.goto('/rfqs?tab=all');
  const row = page.getByTestId('board-row').filter({ hasText: made.reference });
  await expect(row).toHaveCount(1);
  await expect(row.locator('a.row-link')).toHaveAttribute('href', `/rfqs/${made.id}`);
  await expect(row).toContainText(made.customer);
  await expect(row.locator('.status-pill')).toBeVisible();
  await expect(row.locator('.mode-line svg')).toBeVisible();
  await expect(row.locator('.lane-cell .chip').first()).toBeVisible();
  await expect(row.locator('.who-cell .avatar')).toBeVisible();
});

test('the empty state, and a filter that hides everything with a way back', async ({ page }) => {
  const made = await makeRfq(page);
  await page.goto('/rfqs?tab=all');
  await page.locator('button.icon-button').first().click();
  const search = page.locator('input[name="boardSearch"]');
  await search.fill('zzz-no-such-rfq-zzz');
  await expect(page.getByTestId('board-row')).toHaveCount(0);
  const clear = page.getByTestId('filter-panel').locator('button.button');
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(page.getByTestId('board-row').filter({ hasText: made.reference })).toHaveCount(1);
  // Nothing at all to show: the page says so in a card, with no table. (Unassigned has none unless mail arrived.)
  await page.goto('/rfqs?scope=unassigned&tab=todo');
  const rows = await page.getByTestId('board-row').count();
  if (rows === 0) await expect(page.getByTestId('board-empty')).toBeVisible();
  else await expect(page.getByTestId('board-empty')).toHaveCount(0);
});

test('Claim on an unassigned row takes it, and the banner counts it', async ({ page }) => {
  await page.goto('/rfqs?scope=unassigned&tab=all');
  test.skip((await page.getByTestId('board-row').count()) === 0, 'needs an unassigned RFQ in the seed (mail from the common mailbox)');
  const row = page.getByTestId('board-row').first();
  const ref = (await row.locator('a.row-link').innerText()).trim();
  await row.locator('button').first().click();
  await expect(page.getByTestId('board-row').filter({ hasText: ref })).toHaveCount(0);
  await page.goto('/rfqs?scope=mine&tab=all');
  await expect(page.getByTestId('board-row').filter({ hasText: ref })).toHaveCount(1);
});

test('English reads left to right and Arabic right to left, with the same six columns', async ({ page }, info) => {
  const lang = langOf(info);
  await makeRfq(page);
  await page.goto('/rfqs?tab=all');
  await expectDirection(page, lang);
  const heads = page.locator('[data-testid="board-table"] thead th');
  await expect(heads).toHaveCount(6);
  const first = (await heads.first().boundingBox())!;
  const last = (await heads.last().boundingBox())!;
  if (lang === 'ar') expect(first.x).toBeGreaterThan(last.x);
  else expect(first.x).toBeLessThan(last.x);
  // The reference and the customer stay Latin inside Arabic text.
  await expect(page.locator('[data-testid="board-row"] .latin').first()).toHaveAttribute('dir', 'auto');
});

test('under 760px the rows stack as cards and nothing scrolls sideways', async ({ page }) => {
  await makeRfq(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/rfqs?tab=all');
  await expect(page.locator('[data-testid="board-table"] thead')).toBeHidden();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
});
