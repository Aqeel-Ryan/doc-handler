import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll } from './support';

test.use({ viewport: { width: 390, height: 800 } });

test('at 390 pixels the rail collapses behind a Menu button and nothing scrolls sideways', async ({ page }) => {
  for (const p of ['/rfqs', '/settings', '/team', '/mailboxes', '/account', '/design']) {
    await page.goto(p);
    await expect(page.locator('.side-toggle')).toBeVisible();
    await expect(page.locator('#side-body')).toBeHidden();
    await expectNoSidewaysScroll(page);
  }
  await page.goto('/rfqs');
  await page.locator('.side-toggle').click();
  await expect(page.locator('#side-body')).toBeVisible();
  await expect(page.locator('.side-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expectNoSidewaysScroll(page);
});
