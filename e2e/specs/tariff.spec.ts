import type { Page } from '@playwright/test';
import { expect, test } from './roles';
import { apiGet, langOf } from './intake-support';
import { expectDirection } from './support';
import { paneUrl } from './review-support';

async function openRfqOf(page: Page, customer: string) {
  await page.goto('/rfqs');
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id, 'price_quotation'));   // "Review the price": the replies, the prices and the comparison
  return row!.id;
}
const rowOf = (page: Page, partner: string) => page.locator(`[data-testid="option-row"][data-partner="${partner}"]`);

test.describe.serial('the destination tariff page', () => {
  test.use({ who: 'owner' });   // the destination tariff is the Owner's (coordinators read it)
  test('shows the seeded line, the Owner adds one for a new place with valid dates, changes it and removes it', async ({ page }, info) => {
    const lang = langOf(info);
    await page.route('**/api/proxy/places/resolve', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'known', code: 'AEJEA', name: 'Jebel Ali', country: 'AE', via: 'alias' }) }));
    await page.goto('/destination-tariff');
    await expectDirection(page, lang);
    await expect(page.getByTestId('tariff-page')).toBeVisible();
    await expect(page.getByTestId('tariff-readonly')).toHaveCount(0);
    const seeded = page.locator('[data-testid="tariff-row"]', { hasText: 'QADOH' });
    await expect(seeded).toHaveCount(1);
    await expect(seeded).toContainText('USD 120');
    await expect(seeded).toContainText('40HC');
    // add
    const place = page.getByTestId('place-tariffPlace');
    await place.locator('input[name="tariffPlace"]').fill('Jebel Ali');
    await place.locator('input[name="tariffPlace"]').press('Enter');
    await expect(page.getByTestId('tariffPlace-known')).toContainText('AEJEA');
    await page.locator('select[name="tariffMode"]').selectOption('FCL');
    await page.locator('select[name="tariffSize"]').selectOption('20GP');
    await page.locator('input[name="tariffLabel"]').fill(`Delivery order ${lang}`);
    await page.locator('input[name="tariffAmount"]').fill('85.5');
    await page.locator('select[name="tariffBasis"]').selectOption('per_bl');
    await page.locator('input[name="tariffFrom"]').fill('2026-01-01');
    await page.locator('input[name="tariffTo"]').fill('2099-12-31');
    await page.getByTestId('tariff-save').click();
    const added = page.locator('[data-testid="tariff-row"]', { hasText: `Delivery order ${lang}` });
    await expect(added).toHaveCount(1);
    await expect(added).toContainText('AEJEA');
    await expect(added).toContainText('USD 85.5');
    await expect(added).toContainText('2099-12-31');
    // change the amount
    await added.getByTestId('tariff-edit').click();
    await expect(page.getByTestId('tariff-editing')).toBeVisible();
    await page.locator('input[name="tariffAmount"]').fill('90');
    await page.getByTestId('tariff-save').click();
    await expect(page.locator('[data-testid="tariff-row"]', { hasText: `Delivery order ${lang}` })).toContainText('USD 90');
    // a bad amount is refused on the page
    await page.locator('input[name="tariffLabel"]').fill('Nothing');
    await page.locator('input[name="tariffAmount"]').fill('0');
    await page.getByTestId('tariff-save').click();
    await expect(page.getByTestId('tariff-msg')).toBeVisible();
    // remove
    await page.reload();
    const again = page.locator('[data-testid="tariff-row"]', { hasText: `Delivery order ${lang}` });
    await again.getByTestId('tariff-delete').click();
    await expect(page.locator('[data-testid="tariff-row"]', { hasText: `Delivery order ${lang}` })).toHaveCount(0);
  });
});

test('a coordinator reads the destination tariff and cannot change it', async ({ page }) => {
  await page.goto('/destination-tariff');
  await expect(page.getByTestId('tariff-page')).toBeVisible();
  await expect(page.getByTestId('tariff-readonly')).toBeVisible();
  await expect(page.getByTestId('tariff-save')).toHaveCount(0);
  await expect(page.getByTestId('tariff-delete')).toHaveCount(0);
});

test.describe.serial('the comparison fills a destination gap from our tariff', () => {
  test('the option row shows the destination filled, says our tariff, is complete, and the stored note carries the amount', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfqOf(page, `Tariff Ready ${lang}`);
    const row = rowOf(page, `E2E Tariff Ready Partner ${lang}`);
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-complete', 'yes');
    await expect(row.getByTestId('part-destination')).toHaveAttribute('data-state', 'filled');
    await expect(row.getByTestId('part-destination')).toContainText('240');
    await expect(row.getByTestId('part-tariff')).toContainText(lang === 'ar' ? 'تعرفتنا' : 'our tariff');
    await expect(row.getByTestId('option-price')).toContainText('1,140');
    const cmp = await apiGet<{ options: Array<{ components: { destination: { from: string; note: string } } }> }>(page, `/rfqs/${id}/compare`);
    expect(cmp.options[0]!.components.destination).toMatchObject({ from: 'tariff', note: 'Destination charges: our tariff, USD 240.00' });
  });
});

test.describe.serial('an ambiguous figure is picked with one click', () => {
  test('two buttons, the explanation, and a pick turns the reply into a quote', async ({ page }, info) => {
    const lang = langOf(info);
    const rfqId = await openRfqOf(page, `Ambiguous Figure ${lang}`);
    const options = page.getByTestId('reply-options');
    await expect(options).toBeVisible();
    await expect(page.getByTestId('ambiguous-explanation')).toContainText('3.700');
    if (lang === 'en') await expect(page.getByTestId('ambiguous-explanation')).toContainText('three point seven');
    const buttons = page.getByTestId('pick-option');
    await expect(buttons).toHaveCount(2);
    await expect(buttons.nth(0)).toContainText('3.700');
    await expect(buttons.nth(1)).toContainText('3,700');
    if (lang === 'en') { await expect(buttons.nth(0)).toHaveText('Use 3.700'); await expect(buttons.nth(1)).toHaveText('Use 3,700'); }
    await buttons.nth(1).click();
    await expect(page.getByTestId('pick-option')).toHaveCount(0);
    await expect(page.getByTestId('reply').first().locator('.pill, .status-pill').first()).toBeVisible();
    const quotes = await apiGet<{ quotes: Array<{ unit_amount: string | number; confidence: string; source: string }> }>(page, `/rfqs/${rfqId}/sourcing`);
    expect(quotes.quotes).toHaveLength(1);
    expect(Number(quotes.quotes[0]!.unit_amount)).toBe(3700);
    expect(quotes.quotes[0]).toMatchObject({ confidence: 'unsure', source: 'read' });
  });
});

test.describe.serial('a price with no currency stated', () => {
  test('the rows are offered with no currency; nothing is taken until the person sets it', async ({ page }, info) => {
    const lang = langOf(info);
    const rfq = await openRfqOf(page, `Blank Currency ${lang}`);
    await expect(page.getByTestId('reply-options')).toHaveAttribute('data-reason', 'needs_currency');
    await expect(page.getByTestId('options-why')).toContainText(lang === 'ar' ? 'حدّدوا العملة' : 'Set the currency');
    const field = page.getByTestId('pick-currency');
    await expect(field).toHaveValue('');
    const buttons = page.getByTestId('pick-option');
    await expect(buttons).toHaveCount(2);
    await buttons.nth(0).click();
    await expect(page.getByTestId('reply').first().getByRole('alert')).toContainText(lang === 'ar' ? 'حدّدوا العملة أولاً' : 'Set the currency first');
    expect((await apiGet<{ quotes: unknown[] }>(page, `/rfqs/${rfq}/sourcing`)).quotes).toHaveLength(0);
    await field.fill('eur');
    await buttons.nth(0).click();
    await expect(page.getByTestId('pick-option')).toHaveCount(0);
    const after = await apiGet<{ quotes: Array<{ currency: string; unit_amount: string | number }> }>(page, `/rfqs/${rfq}/sourcing`);
    expect(after.quotes).toHaveLength(1);
    expect(after.quotes[0]!.currency.trim()).toBe('EUR');
    expect(Number(after.quotes[0]!.unit_amount)).toBe(1150);
  });
});
