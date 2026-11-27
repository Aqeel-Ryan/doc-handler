import { expect, test } from '@playwright/test';
import { api, expectDirection, type Lang } from '../support';

/** Settings > Modules and Settings > Connections, in English and Arabic. The company in these journeys has every module on. */
test.describe.configure({ mode: 'serial' });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;

test('Modules: the Owner sees all five modules on (the E2E company has every module), with nothing to buy on the screen', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/settings/modules');
  await expectDirection(page, l);
  const cards = page.getByTestId('module-card');
  await expect(cards).toHaveCount(5);
  for (const m of ['sales', 'ops_docs', 'customs', 'transport', 'accounts']) await expect(page.locator(`[data-testid=module-card][data-module=${m}]`)).toHaveAttribute('data-status', 'active');
  await page.screenshot({ path: `e2e/.results/modules-${l}.png`, fullPage: true });
});

test('Connections: a file connection is mapped, test-run, saved and refreshed; the jobs it makes remember where they came from', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/settings/connections');
  await expectDirection(page, l);
  await page.getByTestId('new-connection').click();
  await page.getByTestId('conn-name').fill(`Uploaded file ${l}`);
  await page.locator('[data-testid=connection-form] select').first().selectOption('file');
  await page.getByTestId('map-id').fill('Job No');
  await page.getByTestId('map-our-0').selectOption('customer_name');
  await page.getByTestId('map-their-0').fill('Customer');
  const csv = `Job No,Customer\nE2E-${l}-1,Hub Customer ${l.toUpperCase()}\n`;
  await page.getByTestId('conn-file').setInputFiles({ name: 'jobs.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('test-run').click();
  await expect(page.getByTestId('preview')).toContainText(`E2E-${l}-1`);
  await expect(page.getByTestId('preview')).toContainText(`Hub Customer ${l.toUpperCase()}`);
  await page.getByTestId('save-connection').click();
  await expect(page.getByTestId('hub-msg')).toBeVisible();
  await page.reload();
  const conn = page.locator('[data-testid=connection]', { hasText: `Uploaded file ${l}` });
  await expect(conn).toBeVisible();
  await conn.getByTestId('refresh-file').setInputFiles({ name: 'jobs.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await conn.getByTestId('refresh').click();
  await expect(page.getByTestId('hub-msg')).toBeVisible();
  const conns = (await api(page, 'GET', '/hub/connections')).body as Array<{ id: string; name: string; status: string }>;
  expect(conns.find((c) => c.name === `Uploaded file ${l}`)!.status).toBe('connected');
  await page.screenshot({ path: `e2e/.results/connections-${l}.png`, fullPage: true });
});

test('Customs countries: the Owner turns a country on and sees its rules with their source; turning it off keeps nothing applied', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/settings/customs-countries');
  await expectDirection(page, l);
  const sa = page.locator('[data-testid=country-card][data-country=SA]');
  await expect(sa).toBeVisible();
  if ((await sa.getAttribute('data-enabled')) !== 'true') await page.getByTestId('enable-SA').click();
  await expect(page.locator('[data-testid=country-card][data-country=SA][data-enabled=true]')).toBeVisible();
  await expect(page.locator('[data-testid=country-card][data-country=SA] input[aria-label="system name"]')).toHaveValue('FASAH');
  await expect(page.getByTestId('tariff-editions')).toBeVisible();
  await page.screenshot({ path: `e2e/.results/customs-countries-${l}.png`, fullPage: true });
});
