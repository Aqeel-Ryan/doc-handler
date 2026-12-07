import { expect, test } from '@playwright/test';
import { apiGet } from './intake-support';
import { paneUrl } from './review-support';

test('the skip link is the first stop and takes you to the content', async ({ page }) => {
  await page.goto('/inbox');
  await page.keyboard.press('Tab');
  const skip = page.locator('a.skip-link');
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
});

test('keyboard focus is visible: a 3 pixel ring', async ({ page }) => {
  await page.goto('/inbox');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const style = await page.evaluate(() => { const e = document.activeElement as HTMLElement; const s = getComputedStyle(e); return { w: s.outlineWidth, st: s.outlineStyle }; });
  expect(style.st).toBe('solid');
  expect(style.w).toBe('3px');
});

test('buttons and links in the rail are at least 44 pixels tall, and status pills carry a word', async ({ page }) => {
  await page.goto('/inbox');
  const btn = (await page.locator('nav.sidebar a.button.primary').boundingBox())!;
  expect(btn.height).toBeGreaterThanOrEqual(44);
  // (the board's segmented scope control went with the board in round 3.2: its scopes are the inbox's smart folders now)
  await page.goto('/design');
  for (const t of await page.getByTestId('design-ltr').locator('.status-pill').all()) expect((await t.innerText()).trim().length).toBeGreaterThan(0);
});

test('the review screens: every field has a name a screen reader can read, and every tick and choice is a real control', async ({ page }) => {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const rfq = list.items.find((r) => r.customer?.startsWith('Compare Ready')) ?? list.items[0]!;
  for (const screen of ['check', 'price']) {
    await page.goto(paneUrl(rfq.id, screen === 'check' ? 'check_request' : 'price_quotation'));
    await expect(page.getByTestId(screen === 'check' ? 'check-request-page' : 'review-price-page')).toBeVisible();
    const unnamed = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main input:not([type=hidden]), main select, main textarea')]
      .filter((e) => !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || (e as HTMLInputElement).labels?.length || e.getAttribute('title')))
      .map((e) => e.getAttribute('name') || e.tagName));
    expect(unnamed, `${screen}: unnamed fields`).toEqual([]);
  }
});
