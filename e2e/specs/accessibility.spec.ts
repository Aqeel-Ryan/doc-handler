import { expect, test } from '@playwright/test';

test('the skip link is the first stop and takes you to the content', async ({ page }) => {
  await page.goto('/rfqs');
  await page.keyboard.press('Tab');
  const skip = page.locator('a.skip-link');
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
});

test('keyboard focus is visible: a 3 pixel ring', async ({ page }) => {
  await page.goto('/rfqs');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const style = await page.evaluate(() => { const e = document.activeElement as HTMLElement; const s = getComputedStyle(e); return { w: s.outlineWidth, st: s.outlineStyle }; });
  expect(style.st).toBe('solid');
  expect(style.w).toBe('3px');
});

test('buttons and links in the rail are at least 44 pixels tall, and status pills carry a word', async ({ page }) => {
  await page.goto('/rfqs');
  const btn = (await page.locator('nav.sidebar a.button.primary').boundingBox())!;
  expect(btn.height).toBeGreaterThanOrEqual(44);
  const seg = (await page.getByTestId('scope').locator('button').first().boundingBox())!;
  expect(seg.height).toBeGreaterThanOrEqual(44);
  await page.goto('/design');
  for (const t of await page.getByTestId('design-ltr').locator('.status-pill').all()) expect((await t.innerText()).trim().length).toBeGreaterThan(0);
});
