import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll } from './support';

test('the design page renders in both directions side by side', async ({ page }) => {
  await page.goto('/design');
  const ltr = page.getByTestId('design-ltr'), rtl = page.getByTestId('design-rtl');
  await expect(ltr).toBeVisible();
  await expect(rtl).toBeVisible();
  expect(await ltr.evaluate((e) => getComputedStyle(e).direction)).toBe('ltr');
  expect(await rtl.evaluate((e) => getComputedStyle(e).direction)).toBe('rtl');
  await expect(ltr.locator('.status-pill').first()).toBeVisible();
  await expect(rtl.locator('.status-pill').first()).toBeVisible();
  await expect(rtl.locator('h2').first()).toContainText(/[؀-ۿ]/);
  const a = (await ltr.locator('.seg-group').first().boundingBox())!;
  expect(a.width).toBeGreaterThan(0);
  await expectNoSidewaysScroll(page);
});
