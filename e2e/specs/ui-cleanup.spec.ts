import { expect, test } from '@playwright/test';
import { expectDirection, state, type Lang } from '../support';

/** The UI clean-up round in a real browser, English and Arabic (right to left): the sidebar, the job's step bar, the moved pages, and the assistant. */
const lang = (info: { project: { name: string } }) => info.project.name as Lang;

test('the sidebar: daily work on top, Records closed until opened and then remembered, settings at the bottom', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/tasks'); await expectDirection(page, l);
  const main = page.getByTestId('side-main');
  await expect(main.locator('a[href="/tasks"]')).toBeVisible();
  await expect(main.locator('a[href="/inbox"]')).toBeVisible();
  await expect(main.locator('a[href="/jobs"]')).toBeVisible();
  const records = page.getByTestId('group-records');
  await expect(records.locator('a')).toHaveCount(0);                       // closed by default
  await records.getByRole('button').click();
  await expect(records.locator('a[href="/shipments"]')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('group-records').locator('a[href="/shipments"]')).toBeVisible();   // remembered
  await expect(page.getByTestId('group-settings')).toBeVisible();          // the Owner has Settings
  await page.screenshot({ path: `e2e/.results/sidebar-${l}.png` });
});

test('a job shows a step bar with the current step open; old addresses still work', async ({ page }, info) => {
  const l = lang(info), s = state();
  await page.goto(`/jobs/${s.sx[l].job}`); await expectDirection(page, l);
  const bar = page.getByTestId('job-steps');
  await expect(bar).toBeVisible();
  expect(await bar.locator('li').count()).toBeGreaterThanOrEqual(4);
  await expect(bar.locator('li[data-state=current]')).toHaveCount(1);
  await expect(page.getByTestId('job-step-body')).toBeVisible();
  await expect(page.getByTestId('more-details')).toBeHidden();             // the drawer is closed
  // a later step is named in the bar but not opened
  const future = bar.locator('li[data-state=future] a').first();
  if (await future.count()) { await future.click(); await expect(page.getByTestId('step-future')).toBeVisible(); }
  await page.goto('/alerts');
  await expect(page).toHaveURL(/\/tasks\?segment=other/);
});

test('the assistant: a name, a status, starter questions, and a ship that stays still when motion is reduced', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/tasks'); await expectDirection(page, l);
  const fab = page.getByTestId('aqeel-open');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fab.hover();
  await expect.poll(() => fab.locator('.ship-body').evaluate((el) => getComputedStyle(el).animationName)).toBe('ship-bob');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => fab.locator('.ship-body').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await fab.click();
  await expect(page.getByTestId('assistant-name')).toHaveText(l === 'ar' ? 'مساعد مارسا' : 'MARSA Assistant');
  await expect(page.getByTestId('assistant-starters').locator('button').first()).toBeVisible();
  await expect(page.getByTestId('assistant-new')).toBeVisible();
  // while it works the ship sails (not when motion is reduced)
  const sail = page.locator('.assist-sea .ship-sail');
  await expect(sail).toHaveCount(1);
  expect(await sail.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await page.screenshot({ path: `e2e/.results/assistant-${l}.png` });
});
