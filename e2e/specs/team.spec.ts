import { expect, test } from './roles';

test.use({ who: 'admin' });

test('the Admin creates an invite and sees the link', async ({ page }) => {
  await page.goto('/team');
  await page.locator('input[name="inviteEmail"]').fill(`new-${Date.now()}@e2e.test`);
  await page.locator('select[name="inviteRole"]').selectOption('coordinator');
  await page.locator('input[name="inviteEmail"]').press('Enter');
  const link = page.getByTestId('invite-link');
  await expect(link).toBeVisible();
  await expect(link).toHaveValue(/\/invite\/.+/);
});
