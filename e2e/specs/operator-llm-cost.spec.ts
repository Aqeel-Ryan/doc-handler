import { expect, test } from '@playwright/test';

/** The operator's Model cost screen: per company, task and model, cost per request against the ceiling (0.005, set by the E2E environment), and an unpriced call shown as unpriced, never as zero. The operator console is English. */
test.use({ storageState: { cookies: [], origins: [] } });

test('the operator sees model cost per company and model, and the company over the ceiling', async ({ page }, info) => {
  await page.goto('/operator/sign-in');
  await page.fill('input[name=email]', 'operator@e2e.test'); await page.fill('input[name=password]', 'operator password 123');
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.includes('sign-in'));
  await page.getByTestId('nav-llm-cost').click();
  await expect(page.getByRole('heading', { name: 'Model cost' })).toBeVisible();
  // the ceiling and the alert
  await expect(page.getByTestId('ceiling')).toContainText('0.005');
  await expect(page.getByTestId('cost-alert')).toContainText('over it');
  // the company: 0.0147 over 2 requests = 0.00735 per request, over the ceiling (a company of its own, so no other journey dilutes it)
  const row = page.locator('[data-testid=cost-company][data-over=yes]').filter({ hasText: 'E2E Costly Co' });
  await expect(row).toContainText('2');
  await expect(row).toContainText('over the ceiling');
  await expect(row).toContainText(/0\.007[34] USD/);
  // by task and model: both models listed, the model with no price says so
  const rows = page.getByTestId('cost-rows');
  await expect(rows).toContainText('claude-haiku-5-5');
  await expect(rows).toContainText('claude-sonnet-5-5');
  await expect(rows.locator('tr', { hasText: 'e2e-unpriced-model' })).toContainText('unpriced');
  // the period can be changed
  await page.goto('/operator/llm-cost?days=7');
  await expect(page.getByText('Last 7 days')).toBeVisible();
  await page.screenshot({ path: `e2e/.results/operator-llm-cost-${info.project.name}.png`, fullPage: true });
});
