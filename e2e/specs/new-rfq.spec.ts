import { expect, test } from '@playwright/test';
import { unique } from './intake-support';

const uncertain = {
  status: 'uncertain', reason: 'Several places have that name.',
  suggestions: [{ code: 'AEJEA', name: 'Jebel Ali', country: 'AE', score: 0.8 }, { code: 'AEAUH', name: 'Abu Dhabi', country: 'AE', score: 0.4, loose: true }],
};

test('the paste box reads a request, fills the form and says what was read and what was left blank', async ({ page }) => {
  await page.goto('/rfqs/new');
  await page.getByTestId('paste-box').fill('Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed');
  await page.getByTestId('paste-read').click();
  const summary = page.getByTestId('paste-summary');
  await expect(summary).toBeVisible();
  await expect(summary.locator('p')).toHaveCount(3);
  // The customer company was read into the new-customer fields; nothing was made yet.
  await expect(page.locator('input[name="customerName"]')).toHaveValue(/ABC/);
  await expect(page.getByTestId('mode-FCL')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('input[name="eq-count"]')).toHaveValue('2');
  await expect(page.locator('input[name="origin"]')).not.toHaveValue('');
  await expect(page).toHaveURL(/\/rfqs\/new$/);
});

test('a place in doubt shows suggestions and is never chosen by itself; a click chooses and the company remembers it', async ({ page }) => {
  let confirmed: unknown = null;
  await page.route('**/api/proxy/places/resolve', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(uncertain) }));
  await page.route('**/api/proxy/places/confirm', async (route) => { confirmed = route.request().postDataJSON(); await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }); });
  await page.goto('/rfqs/new');
  const origin = page.getByTestId('place-origin');
  await origin.locator('input[name="origin"]').fill('Jebel');
  await origin.locator('input[name="origin"]').press('Enter');
  const options = origin.getByTestId('place-option');
  await expect(options).toHaveCount(2);
  // Nothing is selected for the person.
  await expect(page.getByTestId('origin-known')).toHaveCount(0);
  await expect(page.getByTestId('origin-assumed')).toHaveCount(0);
  // The loose suggestion is marked as the closest match.
  await expect(options.nth(1).locator('.chip')).toBeVisible();
  await expect(options.nth(0).locator('.chip')).toHaveCount(0);
  await options.nth(0).click();
  await expect(page.getByTestId('origin-known')).toContainText('AEJEA');
  expect(confirmed).toEqual({ written: 'Jebel', locode: 'AEJEA' });
});

test('an assumed place says what it was taken as and offers Change; the search box finds a place by name', async ({ page }) => {
  await page.route('**/api/proxy/places/resolve', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'known', code: 'QADOH', name: 'Doha', country: 'QA', via: 'alias', assumed: 'taken as Doha, Qatar' }) }));
  await page.route('**/api/proxy/places/search**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ code: 'QAHMD', name: 'Hamad Port', country: 'QA', functions: '1' }]) }));
  const confirmations: unknown[] = [];
  await page.route('**/api/proxy/places/confirm', async (route) => {
    confirmations.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.goto('/rfqs/new');
  const dest = page.getByTestId('place-dest');
  await dest.locator('input[name="dest"]').fill('Doha');
  await dest.locator('input[name="dest"]').press('Enter');
  const assumed = page.getByTestId('dest-assumed');
  await expect(assumed).toContainText('QADOH');
  await assumed.locator('button').click();
  await expect(assumed).toHaveCount(0);
  await dest.locator('button.field-toggle').click();
  await page.getByTestId('dest-search').locator('input').fill('hamad');
  await page.getByTestId('dest-search').locator('input').press('Enter');
  await page.getByTestId('place-hit').first().click();
  await expect(page.getByTestId('dest-known')).toContainText('QAHMD');
  await expect(dest.locator('input[name="dest"]')).toHaveValue('Hamad Port');
  expect(confirmations).toEqual([]);
});

test('there is one lane only: five modes, two places, and no way to add a second lane', async ({ page }) => {
  await page.goto('/rfqs/new');
  await expect(page.getByRole('radiogroup')).toHaveCount(1);
  for (const m of ['FCL', 'LCL', 'AIR', 'FTL', 'LTL']) await expect(page.getByTestId(`mode-${m}`)).toBeVisible();
  await expect(page.locator('[data-testid^="place-"]:not([data-testid="place-option"]):not([data-testid="place-hit"])')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /second lane|مسار ثانٍ/i })).toHaveCount(0);
  // The equipment fields follow the mode.
  await page.getByTestId('mode-LTL').click();
  await expect(page.locator('input[name="eq-pallets"]')).toBeVisible();
  await page.getByTestId('mode-AIR').click();
  await expect(page.locator('input[name="eq-chargeableKg"]')).toBeVisible();
  await expect(page.locator('input[name="eq-pallets"]')).toHaveCount(0);
  await page.getByTestId('mode-FTL').click();
  await expect(page.locator('input[name="eq-trucks"]')).toBeVisible();
  await page.getByTestId('mode-LCL').click();
  await expect(page.locator('input[name="eq-cbm"]')).toBeVisible();
  await page.getByTestId('mode-FCL').click();
  await expect(page.locator('select[name="eq-containerType"]')).toBeVisible();
});

test('creating an RFQ shows the RFQ page', async ({ page }) => {
  const customer = unique('E2E New Customer');
  await page.goto('/rfqs/new');
  await page.getByRole('button', { name: /new customer|عميل جديد/i }).first().click();
  await page.locator('input[name="customerName"]').fill(customer);
  await page.locator('input[name="contactName"]').fill('Ahmed Buyer');
  await page.locator('input[name="contactEmail"]').fill(`ahmed-${Date.now().toString(36)}@e2e-customer.test`);
  await page.getByTestId('mode-FCL').click();
  await page.locator('input[name="origin"]').fill('Shanghai');
  await page.locator('input[name="dest"]').fill('Hamad');
  await page.locator('select[name="eq-containerType"]').selectOption('40HC');
  await page.locator('input[name="eq-count"]').fill('2');
  await page.locator('input[name="goods"]').fill('Ceramic tiles');
  await page.locator('input[name="weightKg"]').fill('18000');
  await page.locator('select[name="incoterm"]').selectOption('FOB');
  await page.getByTestId('create-rfq').click();
  await page.waitForURL(/\/inbox\?rfq=[0-9a-f-]{36}&step=check_request$/);   // its pane in the inbox, on "Check the request" (round 3.2)
  await expect(page.getByTestId('check-request-page')).toBeVisible();
  await page.goto(`/rfqs/${new URL(page.url()).searchParams.get('rfq')}`);   // the read-only details
  await expect(page.getByTestId('rfq-page')).toBeVisible();
  await expect(page.getByTestId('rfq-page')).toContainText(customer);
  await expect(page.getByTestId('lane')).toBeVisible();
  await expect(page.getByTestId('facts')).toContainText('Ceramic tiles');
});

test('the form asks for what is missing instead of guessing', async ({ page }) => {
  await page.goto('/rfqs/new');
  await page.getByTestId('create-rfq').click();
  await expect(page.getByTestId('form-error')).toBeVisible();
  await expect(page).toHaveURL(/\/rfqs\/new$/);
});

test('a hub typed as a name is checked like any place: a known name is confirmed, an unknown one shows suggestions and is never picked for the person', async ({ page }) => {
  await page.goto('/rfqs/new');
  await page.locator('input[name="pref"][value="via"]').check();
  const hub = page.getByTestId('place-viaHub');
  await hub.locator('input[name="viaHub"]').fill('Hamad');
  await hub.locator('input[name="viaHub"]').press('Enter');
  await expect(page.getByTestId('viaHub-known').or(page.getByTestId('viaHub-assumed'))).toContainText('QAHMD');
  await hub.locator('input[name="viaHub"]').fill('Nowhereville');
  await hub.locator('input[name="viaHub"]').press('Enter');
  await expect(page.getByTestId('viaHub-suggestions')).toBeVisible();
  await expect(page.getByTestId('viaHub-known')).toHaveCount(0);
});
