import { expect, test } from './roles';
import { expectNoSidewaysScroll } from './support';
import type { Who } from './support';

test.use({ viewport: { width: 390, height: 800 } });

// each person's own pages (the rail is different for each role)
const PAGES: Record<'sara' | 'owner' | 'admin' | 'mina', string[]> = {
  sara: ['/inbox', '/rfqs', '/settings', '/mailboxes', '/account', '/design'],
  owner: ['/reports', '/policy', '/audit', '/account'],
  admin: ['/team', '/mailboxes', '/system/caps', '/audit', '/account'],
  mina: ['/rfqs', '/account'],
};
for (const who of Object.keys(PAGES) as Array<keyof typeof PAGES>) {
  test.describe(who, () => {
    test.use({ who: who as Who });
    test(`at 390 pixels the rail collapses behind a Menu button and nothing scrolls sideways (${who})`, async ({ page }) => {
      for (const p of PAGES[who]) {
        await page.goto(p);
        await expect(page.locator('.side-toggle')).toBeVisible();
        await expect(page.locator('#side-body')).toBeHidden();
        await expectNoSidewaysScroll(page);
      }
      await page.goto(PAGES[who][0]!);
      await page.locator('.side-toggle').click();
      await expect(page.locator('#side-body')).toBeVisible();
      await expect(page.locator('.side-toggle')).toHaveAttribute('aria-expanded', 'true');
      await expectNoSidewaysScroll(page);
    });
  });
}
