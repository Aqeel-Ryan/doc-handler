import { expect, test } from './roles';
import { rfqOfCustomer, resetFake, resetLooked } from './inbox-support';
import type { Lang } from './support';

// Batch 7 (owner, 12 Dec): "Details and timeline" in the inbox pane opens the RFQ page; it must be the same page, with the same frame (sidebar, width), as opening the RFQ from the RFQs page, and the person must be able to leave it.
const lang = (info: { project: { name: string } }): Lang => (info.project.name === 'ar' ? 'ar' : 'en');
test.beforeEach(async () => { await resetFake(); await resetLooked(); });
test.afterAll(async () => { await resetFake(); });

const frame = async (page: import('@playwright/test').Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, pg = document.querySelector('[data-testid="rfq-page"]')!;
  const side = document.querySelector('.side-col .sidebar') as HTMLElement | null;
  const r = (e: Element) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), w: Math.round(b.width) }; };
  return { sidebarShown: !!side && side.getBoundingClientRect().width > 100 && getComputedStyle(side.parentElement!).display !== 'none', main: r(main), page: r(pg), viewport: innerWidth, overflowX: document.documentElement.scrollWidth - innerWidth };
});

test('"Details and timeline" opens the same RFQ page as the RFQs page, with its sidebar and a way out', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/inbox');
  void rfqOfCustomer;
  // by the RFQs page: the same RFQ, found by its reference in the list's search is not needed: the first row stands for the page
  await page.goto('/rfqs');
  await page.locator('a.row-link').first().click();
  await expect(page.getByTestId('rfq-page')).toBeVisible();
  const manual = await frame(page);
  const firstId = new URL(page.url()).pathname.split('/').pop()!;
  // by the inbox pane (the deep link opens that RFQ's pane)
  await page.goto(`/inbox?rfq=${firstId}`);
  await expect(page.getByTestId('pane-details-link')).toBeVisible();
  await page.getByTestId('pane-details-link').click();
  await expect(page.getByTestId('rfq-page')).toBeVisible();
  await page.screenshot({ path: `e2e/.results/rfq-page-from-pane-${l}.png` });
  const viaPane = await frame(page);
  expect(viaPane.sidebarShown).toBe(manual.sidebarShown);
  expect(manual.sidebarShown).toBe(true);
  expect(viaPane.main).toEqual(manual.main);
  expect(viaPane.page).toEqual(manual.page);
  expect(viaPane.overflowX).toBeLessThanOrEqual(0);
  // the page fills the width of its frame (up to its own limit)
  const room = viaPane.main.w - 80;
  expect(viaPane.page.w).toBeGreaterThanOrEqual(Math.min(room, 1180) - 4);
  // and the person can leave it: by the breadcrumb, and by the sidebar
  await page.locator('.rfq-breadcrumb a').click();
  await expect(page.getByTestId('rfqs-page')).toBeVisible();
  await page.goto(`/inbox?rfq=${firstId}`);
  await page.getByTestId('pane-details-link').click();
  await expect(page.getByTestId('rfq-page')).toBeVisible();
  await page.locator('.side-col a[href="/rfqs"]').first().click();
  await expect(page.getByTestId('rfqs-page')).toBeVisible();
});
