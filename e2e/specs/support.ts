import { expect, type Page } from '@playwright/test';

export type Lang = 'en' | 'ar';
export const ORIGIN = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3110';
export const OWNER = { email: 'owner@e2e.test', password: 'e2e-owner-password-1' };
export const authFile = (lang: Lang) => `e2e/.auth/owner-${lang}.json`;

/** Signs in through the real form with the language cookie set first. */
export async function signIn(page: Page, lang: Lang) {
  await page.context().addCookies([{ name: 'lang', value: lang, url: ORIGIN }]);
  await page.goto('/sign-in');
  await page.locator('input[name="email"]').fill(OWNER.email);
  await page.locator('input[name="password"]').fill(OWNER.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL('**/rfqs**');
}

/** The page is in the right language and direction, and nothing scrolls sideways. */
export async function expectDirection(page: Page, lang: Lang) {
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  await expectNoSidewaysScroll(page);
}

export async function expectNoSidewaysScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, 'horizontal overflow in pixels').toBeLessThanOrEqual(1);
}

/** Opens a rail group (Records, Settings) if it is closed. */
export async function openGroup(page: Page, id: 'records' | 'settings') {
  const head = page.getByTestId(`group-${id}`).locator('button.side-group-head');
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
}
