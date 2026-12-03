import { expect, test } from '@playwright/test';
import { COORDINATOR, apiGet, langOf, signInAs, unique } from './intake-support';

test('the Owner sees the place names with a source badge, adds one by hand and removes it', async ({ page }) => {
  await page.goto('/settings');
  const box = page.getByTestId('aliases');
  await expect(box).toBeVisible();
  // The starter set the company began with is listed, each with a badge (icon and word).
  await expect(box.getByTestId('alias-row').first().locator('.status-pill')).toBeVisible();

  const written = unique('e2e place').toLowerCase();
  await box.locator('input[name="aliasWritten"]').fill(written);
  await box.locator('input[name="aliasCode"]').fill('QAHMD');
  await box.locator('input[name="aliasCode"]').press('Enter');
  const row = box.getByTestId('alias-row').filter({ hasText: written });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('QAHMD');
  await expect(row.locator('.status-pill')).toBeVisible();
  await row.locator('button.danger').click();
  await expect(box.getByTestId('alias-row').filter({ hasText: written })).toHaveCount(0);
});

test('a place code that is not a code is refused before it is sent', async ({ page }) => {
  await page.goto('/settings');
  const box = page.getByTestId('aliases');
  await box.locator('input[name="aliasWritten"]').fill('somewhere');
  await box.locator('input[name="aliasCode"]').fill('12');
  await box.locator('input[name="aliasCode"]').press('Enter');
  await expect(box.locator('.status-line.bad')).toBeVisible();
});

test('a coordinator can read the place names but not change them', async ({ browser }, info) => {
  const { ctx, page } = await signInAs(browser, langOf(info), COORDINATOR.email, COORDINATOR.password);
  await page.goto('/settings');
  const box = page.getByTestId('aliases');
  await expect(box).toBeVisible();
  await expect(box.locator('input[name="aliasWritten"]')).toHaveCount(0);
  await expect(box.locator('button.danger')).toHaveCount(0);
  await expect(page.getByTestId('assignment-rules')).toHaveCount(0);
  await ctx.close();
});

test('the Owner writes an assignment rule, saves it, and it is still there after a reload', async ({ page }) => {
  await page.goto('/settings');
  const rules = page.getByTestId('assignment-rules');
  const before = await rules.getByTestId('rule-row').count();
  await rules.getByTestId('rule-add').click();
  const last = rules.getByTestId('rule-row').last();
  await last.locator('select[name^="ruleMode"]').selectOption('FCL');
  await last.locator('input[name^="ruleDest"]').fill('QA');
  await last.locator('select[name^="ruleAssignee"]').selectOption({ label: 'Sara Coordinator' });
  await rules.getByTestId('rules-save').click();
  await expect(rules.locator('.status-line.ok')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('assignment-rules').getByTestId('rule-row')).toHaveCount(before + 1);
  // Put it back as it was.
  const again = page.getByTestId('assignment-rules');
  await again.getByTestId('rule-row').last().locator('button.danger').click();
  await again.getByTestId('rules-save').click();
  await expect(again.locator('.status-line.ok')).toBeVisible();
});

test('a rule needs a person to assign to', async ({ page }) => {
  await page.goto('/settings');
  const rules = page.getByTestId('assignment-rules');
  await rules.getByTestId('rule-add').click();
  await rules.getByTestId('rules-save').click();
  await expect(rules.locator('.status-line.bad')).toBeVisible();
});

test('the team page suggests a second Owner while there is only one', async ({ page }) => {
  const team = await apiGet<{ suggestSecondOwner?: boolean }>(page, '/team');
  await page.goto('/team');
  if (team.suggestSecondOwner) await expect(page.getByTestId('second-owner-hint')).toBeVisible();
  else await expect(page.getByTestId('second-owner-hint')).toHaveCount(0);
});
