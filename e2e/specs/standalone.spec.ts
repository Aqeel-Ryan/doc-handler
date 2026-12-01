import { expect, test } from '@playwright/test';
import { api, expectDirection, state, type Lang } from '../support';

/**
 * Each module on its own: a company that has ONLY that module signs in, lands on that module's home, sees only that module in the menu, has jobs fed by a fictional TMS, and is refused
 * the other modules' screens by the server (English and Arabic). The full suite runs with every module on, and covers them together.
 */
test.use({ storageState: { cookies: [], origins: [] } });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;
const MODULES = ['sales', 'ops_docs', 'customs', 'transport', 'accounts'] as const;
/** One route each module owns, to see the server refuse it for a company that does not have the module. */
const PROBE: Record<(typeof MODULES)[number], string> = { sales: '/rates/sheets', ops_docs: '/bookings', customs: '/destination-tariff', transport: '/hauliers', accounts: '/accounts/receivables' };
const MENU: Record<string, string> = { sales: '/modules/sales', customs: '/modules/customs', accounts: '/modules/accounts' };

for (const m of MODULES) {
  test(`${m} alone: lands on its home, shows only its menu, its jobs, and the server refuses the other modules`, async ({ page }, info) => {
    const l = lang(info);
    const s = state();
    await page.context().addCookies([{ name: 'lang', value: l, url: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100' }]);
    await page.goto('/sign-in');
    await page.fill('input[name=email]', s.solo[m]!.email);
    await page.fill('input[name=password]', s.password);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
    await page.goto('/');
    await expect(page).toHaveURL(new RegExp(`/modules/${m}$`));
    await expectDirection(page, l);
    for (const [other, href] of Object.entries(MENU)) {
      if (other === m) await expect(page.locator(`a[href="${href}"]`).first()).toBeVisible();
      else await expect(page.locator(`a[href="${href}"]`)).toHaveCount(0);
    }
    const jobs = (await api(page, 'GET', '/jobs')).body as { jobs?: unknown[] } | unknown[];
    expect((Array.isArray(jobs) ? jobs : (jobs?.jobs ?? [])).length).toBeGreaterThanOrEqual(2);
    for (const other of MODULES) {
      const r = await api(page, 'GET', PROBE[other]);
      if (other === m) expect(r.status, `${other} (own) ${PROBE[other]}`).toBe(200);
      else expect(r.status, `${other} ${PROBE[other]} must be refused`).toBe(403);
    }
    if (m !== 'sales') {
      // the module's own entry point is on its home, and a job started there opens in that module
      await page.getByTestId('start-job').click();
      await expect(page.getByTestId('new-job-title')).toBeVisible();
      await page.fill('input[name=customer_name]', `Standalone ${m} ${l} ${Date.now()}`);
      await page.fill('input[name=destination_country]', 'QA');
      await page.locator('button[type=submit]').first().click();
      await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/, { timeout: 30_000 });
      await page.goto(`/modules/${m}`);
    }
    if (m === 'customs') {
      await expect(page.getByTestId('customs-home')).toBeVisible();
      await expect(page.getByTestId('board')).toBeVisible();
    }
    await page.screenshot({ path: `e2e/.results/standalone-${m}-${l}.png`, fullPage: true });
  });
}

test('the public page lists every module on its own, and sign-up can start with one', async ({ page }, info) => {
  const l = lang(info);
  await page.context().addCookies([{ name: 'lang', value: l, url: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100' }]);
  await page.goto('/modules-info'); await expectDirection(page, l);
  await expect(page.getByTestId('module-info')).toHaveCount(5);
  await page.getByTestId('start-customs').click();
  await expect(page).toHaveURL(/\/register\?module=customs/);
  await expect(page.getByTestId('register-module-customs')).toBeChecked();
  await expect(page.getByTestId('register-module-sales')).not.toBeChecked();
});
