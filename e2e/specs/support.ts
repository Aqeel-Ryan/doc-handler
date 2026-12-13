import { expect, type Page } from '@playwright/test';

export type Lang = 'en' | 'ar';
export const ORIGIN = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3110';
/** The seeded people (e2e/seed.ts). The default login of every spec is the coordinator Sara, who holds the seeded RFQs; a spec about another role says so with `test.use({ who: 'admin' })` (see ./roles). */
export type Who = 'sara' | 'omar' | 'owner' | 'admin' | 'mina';
export const PEOPLE: Record<Who, { email: string; password: string; name: string; home: string }> = {
  sara: { email: 'sara@e2e.test', password: 'e2e-coordinator-password-1', name: 'Sara Coordinator', home: '/inbox' },
  omar: { email: 'omar@e2e.test', password: 'e2e-coordinator-password-1', name: 'Omar Coordinator', home: '/inbox' },
  mina: { email: 'mina@e2e.test', password: 'e2e-manager-password-1', name: 'Mina Manager', home: '/approvals' },
  owner: { email: 'owner@e2e.test', password: 'e2e-owner-password-1', name: 'Olivia Owner', home: '/reports' },
  admin: { email: 'admin@e2e.test', password: 'e2e-admin-password-1', name: 'Ada Admin', home: '/team' },
};
export const authFile = (who: Who, lang: Lang) => `${process.env.E2E_AUTH_DIR ?? 'e2e/.auth'}/${who}-${lang}.json`;   // E2E_AUTH_DIR: a second run at the same time keeps its own sessions

/** Signs in through the real form with the language cookie set first, and waits for the person's own home page. */
export async function signIn(page: Page, lang: Lang, who: Who) {
  await page.context().addCookies([{ name: 'lang', value: lang, url: ORIGIN }]);
  await page.goto('/sign-in');
  await page.locator('input[name="email"]').fill(PEOPLE[who].email);
  await page.locator('input[name="password"]').fill(PEOPLE[who].password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(`**${PEOPLE[who].home}**`);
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


/** A static note is behind a small info mark (owner, 13 Dec): open it if it is not open yet. `scope` is a page or a locator; `id` is the note's test id. */
export async function openTip(scope: { getByTestId(id: string): import('@playwright/test').Locator }, id: string): Promise<void> {
  if (!(await scope.getByTestId(id).count())) await scope.getByTestId(`${id}-btn`).click();
}
