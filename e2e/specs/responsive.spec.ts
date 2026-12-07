import { expect, test } from './roles';
import { expectNoSidewaysScroll } from './support';
import { apiGet } from './intake-support';
import type { Who } from './support';
import { paneUrl } from './review-support';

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

// the two review screens of an RFQ (Check the request, Review the price) at 390 pixels: nothing scrolls sideways, in the person's own language
test.describe('the review screens', () => {
  test.use({ who: 'sara' as Who });
  test('"Check the request" and "Review the price" do not scroll sideways at 390 pixels', async ({ page }) => {
    const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
    const ready = list.items.find((r) => r.customer?.startsWith('Compare Ready')) ?? list.items[0]!;
    for (const screen of ['check', 'price']) {
      await page.goto(paneUrl(ready.id, screen === 'check' ? 'check_request' : 'price_quotation'));
      await expect(page.getByTestId(screen === 'check' ? 'check-request-page' : 'review-price-page')).toBeVisible();
      await expectNoSidewaysScroll(page);
    }
  });
});
