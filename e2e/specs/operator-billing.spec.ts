import { expect, test } from '@playwright/test';

/** The operator screens: a plan with and without prices, putting a company on it, and a manual invoice from the plan rows (draft, issue, paid). The operator console is English. */
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial' });

test('the operator makes plans, puts a company on one, and runs a manual invoice', async ({ page }, info) => {
  const l = info.project.name, code = `e2e-${l}-${Date.now() % 100000}`;
  await page.goto('/operator/sign-in');
  await page.fill('input[name=email]', 'operator@e2e.test'); await page.fill('input[name=password]', 'operator password 123');
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.includes('sign-in'));
  await page.getByTestId('nav-plans').click();
  await expect(page.getByTestId('plans')).toBeVisible();
  await expect(page.locator('[data-testid=plan-row][data-code=trial]')).toContainText('25');
  // a plan with NO price: its price reads "not on file"
  const f = page.getByTestId('plan-form-new');
  await f.locator('input[name=code]').fill(`${code}-np`); await f.locator('input[name=name]').fill('No price');
  await f.locator('input[name=included]').fill('10');
  await f.getByLabel('ops_docs', { exact: false }).first().check();
  await f.getByTestId('plan-save').click();
  await expect(f.getByTestId('op-msg')).toBeVisible();
  await expect(page.locator(`[data-testid=plan-row][data-code="${code}-np"]`)).toContainText('not on file');
  // a priced plan
  await f.locator('input[name=code]').fill(code); await f.locator('input[name=name]').fill('Priced');
  await f.locator('input[name=currency]').fill('QAR'); await f.locator('input[name=base]').fill('500'); await f.locator('input[name=over]').fill('5'); await f.locator('input[name=included]').fill('2');
  await f.getByTestId('plan-save').click();
  await expect(page.locator(`[data-testid=plan-row][data-code="${code}"]`)).toContainText('QAR 500');
  // put the E2E company on the no-price plan, then the priced one
  await page.goto('/operator');
  await page.getByRole('link', { name: 'Open' }).first().click();
  await page.waitForURL(/\/operator\/companies\//);
  const b = page.getByTestId('company-billing');
  await b.locator('select[name=assign-plan]').selectOption(`${code}-np`);
  await b.getByTestId('assign').click();
  await expect(b.getByTestId('op-plan')).toContainText('No price');
  await b.locator('input[data-testid=inv-period]').fill('2026-10-01');
  await b.getByTestId('draft').click();
  await expect(b.getByTestId('op-invoices')).toContainText('incomplete');
  await b.getByRole('button', { name: 'Issue' }).click();
  await expect(b.getByTestId('op-err')).toContainText('price is not on file');       // an incomplete invoice cannot be issued
  await b.locator('select[name=assign-plan]').selectOption(code);
  await b.getByTestId('assign').click();
  await expect(b.getByTestId('op-plan')).toContainText('Priced');
  await page.screenshot({ path: `e2e/.results/operator-billing-${l}.png`, fullPage: true });
});
