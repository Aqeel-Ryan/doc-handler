import { asPerson, expect, test } from './roles';
import { apiGet, unique } from './intake-support';

// Place aliases stay with the coordinators (/settings); the assignment rules are the Owner's (/policy); the second-Owner hint is on the Admin's team page.
test.describe('a coordinator: place aliases', () => {
  test('sees the place names with a source badge, adds one by hand and removes it', async ({ page }) => {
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

  test('has no assignment rules (the Owner writes those)', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByTestId('aliases')).toBeVisible();
    await expect(page.getByTestId('assignment-rules')).toHaveCount(0);
  });
});

test.describe('the Owner and the Admin: no place aliases page', () => {
  test('the Owner is sent to Policy and the Admin to Team; neither edits a place alias', async ({ browser }, info) => {
    const owner = await asPerson(browser, 'owner', info);
    await owner.page.goto('/settings');
    await owner.page.waitForURL('**/policy');
    await expect(owner.page.getByTestId('aliases')).toHaveCount(0);
    await owner.ctx.close();
    const admin = await asPerson(browser, 'admin', info);
    await admin.page.goto('/settings');
    await admin.page.waitForURL('**/team');
    await expect(admin.page.getByTestId('aliases')).toHaveCount(0);
    await admin.ctx.close();
  });
});

test.describe('the Owner: assignment rules', () => {
  test.use({ who: 'owner' });

  test('writes an assignment rule, saves it, and it is still there after a reload', async ({ page }) => {
    await page.goto('/policy');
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
    await page.goto('/policy');
    const rules = page.getByTestId('assignment-rules');
    await rules.getByTestId('rule-add').click();
    await rules.getByTestId('rules-save').click();
    await expect(rules.locator('.status-line.bad')).toBeVisible();
  });
});

test.describe('the Admin: team page', () => {
  test.use({ who: 'admin' });

  test('suggests a second Owner and a second Admin while there is only one of each', async ({ page }) => {
    const team = await apiGet<{ suggestSecondOwner?: boolean; suggestSecondAdmin?: boolean }>(page, '/team');
    await page.goto('/team');
    if (team.suggestSecondOwner) await expect(page.getByTestId('second-owner-hint')).toBeVisible();
    else await expect(page.getByTestId('second-owner-hint')).toHaveCount(0);
    if (team.suggestSecondAdmin) await expect(page.getByTestId('second-admin-hint')).toBeVisible();
    else await expect(page.getByTestId('second-admin-hint')).toHaveCount(0);
  });
});
