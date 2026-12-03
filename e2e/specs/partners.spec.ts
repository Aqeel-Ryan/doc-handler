import { expect, test } from '@playwright/test';
import { langOf, unique } from './intake-support';

test('the partners page lists the seeded partner with its kind, route and address', async ({ page }) => {
  await page.goto('/partners');
  const row = page.locator('[data-testid="partner-row"][data-name="E2E Seaway Lines"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('rates@e2e-seaway.test');
  await expect(row.getByTestId('route-chip').first()).toContainText('CN');
  await expect(row.getByTestId('route-chip').first()).toContainText('QA');
});

test('a partner is added with the form, then given a route, and removed from the route again', async ({ page }, info) => {
  const name = unique(`E2E Form Partner ${langOf(info)}`);
  await page.goto('/partners');
  await page.getByTestId('partner-add').click();
  await page.locator('input[name="partnerName"]').fill(name);
  await page.locator('textarea[name="partnerEmails"]').fill(`desk@${Date.now().toString(36)}-form.test`);
  await page.getByTestId('partner-save').click();
  const routes = page.getByTestId('partner-routes');
  await expect(routes).toBeVisible();
  await routes.locator('input[name="routeFromCountry"]').fill('TR');
  await routes.locator('input[name="routeToCountry"]').fill('QA');
  await routes.getByTestId('route-add').click();
  await expect(routes.getByTestId('route-row')).toHaveCount(1);
  await routes.getByTestId('route-remove').click();
  await expect(routes.getByTestId('route-row')).toHaveCount(0);
  await expect(page.locator(`[data-testid="partner-row"][data-name="${name}"]`)).toBeVisible();
});

test('the file import reports a bad line by number, then imports the good rows', async ({ page }, info) => {
  const good = unique(`E2E Import ${langOf(info)}`);
  const csv = [
    'partner,email,kind,country,language,contact,origin_country,origin_port,destination_country,destination_port,mode',
    `${good},desk@${Date.now().toString(36)}-import.test,agent,TR,en,,TR,,QA,,FTL`,
    'E2E Bad Row,bad@e2e-import.test,agent,TR,en,,ZZ9,,QA,,FTL',
  ].join('\n');
  await page.goto('/partners');
  await expect(page.getByTestId('partner-template')).toHaveAttribute('href', /partners\/template/);
  const panel = page.getByTestId('partner-import');
  await panel.locator('textarea[name="partnerCsv"]').fill(csv);
  await panel.getByTestId('csv-check').click();
  const problems = panel.getByTestId('csv-problems');
  await expect(problems).toBeVisible();
  await expect(problems.locator('li[data-line="3"]')).toBeVisible();
  await expect(page.locator(`[data-testid="partner-row"][data-name="${good}"]`)).toHaveCount(0);   // checking wrote nothing
  await panel.getByTestId('csv-import').click();
  await expect(panel.getByTestId('csv-result')).toBeVisible();
  await expect(page.locator(`[data-testid="partner-row"][data-name="${good}"]`)).toBeVisible();
});
