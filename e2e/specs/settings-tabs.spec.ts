import { expect, test } from './roles';

// Owner, 13 Dec 2026: Place aliases, Sanctions lists and What Spot has learned are tabs on top of each of the three pages; the pages and My footer fill the width of the page; long notes sit behind an info mark.
test('the three settings pages are tabs of each other, with no links at the bottom', async ({ page }) => {
  await page.goto('/settings');
  await page.screenshot({ path: 'e2e/.results/aliases-top.png' });
  const tabs = page.getByTestId('settings-tabs');
  await expect(tabs).toBeVisible();
  await expect(tabs.getByRole('link')).toHaveCount(3);
  await expect(page.getByTestId('settings-tab-aliases')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('settings-sanctions-link').click();
  await expect(page).toHaveURL(/\/settings\/sanctions/);
  await expect(page.getByTestId('settings-tabs')).toBeVisible();
  await expect(page.getByTestId('settings-sanctions-link')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('settings-learning-link').click();
  await expect(page).toHaveURL(/\/settings\/learning/);
  await expect(page.getByTestId('settings-learning-link')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('settings-tab-aliases').click();
  await expect(page).toHaveURL(/\/settings$/);
  // the long lead sentence is behind the info mark, not on the page
  await expect(page.locator('.page-head .lead')).not.toContainText('Spot suggests it after a few agreeing confirmations');
  await page.locator('.page-head .info-tip-btn').click();
  await expect(page.locator('.page-head .info-tip-body')).toContainText('Spot suggests it after a few agreeing confirmations');
});

test('Place aliases and My footer fill the width of the page', async ({ page }) => {
  for (const path of ['/settings', '/account/footer']) {
    await page.goto(path);
    const [main, pg] = await page.evaluate(() => [document.querySelector('main')!, document.querySelector('main > .page')!].map((e) => Math.round(e.getBoundingClientRect().width)));
    expect(pg!, path).toBeGreaterThanOrEqual(main! - 90);
  }
});

test('My footer: the note about the footer is behind the info mark', async ({ page }) => {
  await page.goto('/account/footer');
  await page.screenshot({ path: 'e2e/.results/footer-top.png' });
  await expect(page.getByTestId('footer-note')).toHaveCount(0);
  await page.getByTestId('footer-note-btn').click();
  await expect(page.getByTestId('footer-note')).toContainText('Only you can change it');
});
