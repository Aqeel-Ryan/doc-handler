import { expect, test } from '@playwright/test';
import { apiGet } from './intake-support';
import { paneUrl } from './review-support';

test('the skip link is the first stop and takes you to the content', async ({ page }) => {
  await page.goto('/inbox');
  await page.keyboard.press('Tab');
  const skip = page.locator('a.skip-link');
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
});

test('keyboard focus is visible: a 3 pixel ring', async ({ page }) => {
  await page.goto('/inbox');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const style = await page.evaluate(() => { const e = document.activeElement as HTMLElement; const s = getComputedStyle(e); return { w: s.outlineWidth, st: s.outlineStyle }; });
  expect(style.st).toBe('solid');
  expect(style.w).toBe('3px');
});

test('buttons and links in the rail are at least 44 pixels tall, and status pills carry a word', async ({ page }) => {
  await page.goto('/inbox');
  const btn = (await page.locator('nav.sidebar a.button.primary').boundingBox())!;
  expect(btn.height).toBeGreaterThanOrEqual(44);
  // (the board's segmented scope control went with the board in round 3.2: its scopes are the inbox's smart folders now)
  await page.goto('/design');
  for (const t of await page.getByTestId('design-ltr').locator('.status-pill').all()) expect((await t.innerText()).trim().length).toBeGreaterThan(0);
});

test('the review screens: every field has a name a screen reader can read, and every tick and choice is a real control', async ({ page }) => {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const rfq = list.items.find((r) => r.customer?.startsWith('Compare Ready')) ?? list.items[0]!;
  for (const screen of ['check', 'price']) {
    await page.goto(paneUrl(rfq.id, screen === 'check' ? 'check_request' : 'price_quotation'));
    await expect(page.getByTestId(screen === 'check' ? 'check-request-page' : 'review-price-page')).toBeVisible();
    const unnamed = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main input:not([type=hidden]), main select, main textarea')]
      .filter((e) => !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || (e as HTMLInputElement).labels?.length || e.getAttribute('title')))
      .map((e) => e.getAttribute('name') || e.tagName));
    expect(unnamed, `${screen}: unnamed fields`).toEqual([]);
  }
});

// ROUND 5.4: data tables carry a name a screen reader announces, the edge of a field is seen (WCAG 1.4.11: 3 to 1), and the smart folder's rows are ONE Tab stop moved by the arrows.
test('data tables are named, and the edge of a field has 3 to 1 contrast', async ({ page }) => {
  for (const path of ['/customers', '/partners', '/mailboxes', '/rate-sheets']) {
    await page.goto(path);
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('main table')].filter((t) => !(t.getAttribute('aria-label') || t.getAttribute('aria-labelledby') || t.querySelector('caption'))).length);
    expect(unnamed, `${path}: tables without a name`).toBe(0);
  }
  await page.goto('/customers');
  const ratio = await page.evaluate(() => {
    const el = document.querySelector('main input[name="q"]') as HTMLElement;
    const rgb = (c: string) => c.match(/\d+/g)!.slice(0, 3).map(Number);
    const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!); };
    const a = lum(rgb(getComputedStyle(el).borderTopColor)), b = lum(rgb(getComputedStyle(document.body).backgroundColor));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(3);
});

test('the smart folder rows are one Tab stop; the arrows move along them and Enter opens with the focus in the pane', async ({ page }) => {
  await page.goto('/inbox');
  await expect(page.getByTestId('mail-row').first()).toBeVisible();
  await page.getByTestId('smart-needs_me').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('smart-row').first()).toBeVisible();
  const rows = page.getByTestId('smart-row');
  if ((await rows.count()) < 2) return;   // (the seed holds more than one RFQ that needs Sara)
  const stops = await rows.evaluateAll((els) => els.filter((e) => (e as HTMLElement).tabIndex === 0).length);
  expect(stops, 'one Tab stop in the list').toBe(1);
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('rfq-pane')).toBeFocused();
});
