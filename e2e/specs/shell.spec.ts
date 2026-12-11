import { expect, test } from '@playwright/test';
import { expectDirection, openGroup, type Lang } from './support';

test('the rail is there, links reach their pages, and the home loads', async ({ page }, info) => {
  const lang = info.project.name as Lang;
  await page.goto('/');
  await page.waitForURL('**/inbox');   // a coordinator's home (the board is gone: round 3.2)
  await expectDirection(page, lang);
  const rail = page.locator('nav.sidebar');
  await expect(rail).toBeVisible();
  await expect(rail.locator('a.button.primary')).toHaveAttribute('href', '/rfqs/new');
  await expect(page.locator('h1')).toBeAttached();
  for (const href of ['/rfqs/new', '/inbox']) {
    await rail.locator(`a[href="${href}"]`).first().click();
    await page.waitForURL(`**${href}`);
    await expect(page.locator('main h1')).toBeVisible();
  }
  await openGroup(page, 'records');
  for (const href of ['/customers', '/partners', '/rate-sheets', '/destination-tariff', '/margin-rules', '/archive']) {
    await rail.locator(`a[href="${href}"]`).click();
    await page.waitForURL(`**${href}`);
    await expect(page.locator('main h1')).toBeVisible();
    await openGroup(page, 'records');
  }
  await openGroup(page, 'settings');
  for (const href of ['/settings', '/mailboxes']) {
    await rail.locator(`a[href="${href}"]`).click();
    await page.waitForURL(`**${href}`);
    await expect(page.locator('main h1')).toBeVisible();
    await openGroup(page, 'settings');
  }
});

test('the rail is on the leading side: left in English, right in Arabic, and the page does not scroll sideways', async ({ page }, info) => {
  const lang = info.project.name as Lang;
  await page.goto('/rfqs');
  await expectDirection(page, lang);
  const rail = (await page.locator('nav.sidebar').boundingBox())!;
  const main = (await page.locator('main').boundingBox())!;
  if (lang === 'ar') { expect(rail.x).toBeGreaterThan(main.x); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); }
  else expect(rail.x).toBeLessThan(main.x);
});

test('the language toggle switches the language and direction, and back', async ({ page }, info) => {
  const lang = info.project.name as Lang;
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  await page.goto('/rfqs');
  await page.getByTestId('user-chip').click();
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', other);
  await expect(page.locator('html')).toHaveAttribute('dir', other === 'ar' ? 'rtl' : 'ltr');
  await page.getByTestId('user-chip').click();
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
});

test('an RFQ that is not there is the plain not-found page', async ({ page }) => {
  const r = await page.goto('/rfqs/00000000-0000-0000-0000-000000000000');
  expect(r?.status()).toBe(404);
  await expect(page.locator('main h1')).toBeVisible();
});

test('the inbox home shows its smart folders, the chosen one marked (the board\'s segmented controls went with the board, round 3.2)', async ({ page }) => {
  await page.goto('/inbox');
  await expect(page.getByTestId('smart-folders')).toBeVisible();
  await expect(page.getByTestId('smart-folders').locator('[aria-current="true"]')).toHaveCount(0);
  await expect(page.getByTestId('smart-passed_on')).toHaveCount(0);
  await expect(page.getByTestId('smart-won')).toHaveCount(0);
  await page.getByTestId('smart-needs_me').click();
  await expect(page.getByTestId('smart-needs_me')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('smart-folders').locator('[aria-current="true"]')).toHaveCount(1);
});
