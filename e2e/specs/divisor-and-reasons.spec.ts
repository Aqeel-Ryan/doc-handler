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
  await expect(page.getByTestId('compare')).toBeVisible();
}

test.describe.serial('the chargeable-weight setting', () => {
  test.use({ who: 'owner' });   // company policy: the Owner's
  test('the field has its hint in the page language, saves, shows after a reload, and a value out of range is refused', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/policy');
    await expectDirection(page, lang);
    const input = page.locator('input[name="volumetricDivisor"]');
    const field = page.locator('label.field', { has: input });
    await expect(field).toContainText(lang === 'en' ? 'Volumetric divisor (cm³ per kg)' : 'المقسوم الحجمي (سم³ لكل كغ)');
    await expect(field).toContainText(lang === 'en' ? 'Air freight is charged on the greater of the actual weight and the volume divided by this number. 6000 is the usual value.' : 'يُحتسب الشحن الجوي على الأكبر بين الوزن الفعلي والحجم مقسومًا على هذا الرقم. القيمة المعتادة 6000.');
    const before = await input.inputValue();
    const next = before === '5000' ? '5500' : '5000';
    await input.fill(next);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok').first()).toBeVisible();
    await page.reload();
    await expect(page.locator('input[name="volumetricDivisor"]')).toHaveValue(next);
    // out of range: refused (the field says so and nothing is saved)
    await page.locator('input[name="volumetricDivisor"]').fill('500');
    expect(await page.locator('input[name="volumetricDivisor"]').evaluate((e: HTMLInputElement) => e.validity.rangeUnderflow)).toBe(true);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('input[name="volumetricDivisor"]')).toHaveValue(next);
    // and the server refuses it too
    const status = await page.evaluate(async () => {
      const csrf = document.cookie.split('; ').find((c) => c.includes('csrf'))?.split('=')[1] ?? '';
      const r = await fetch('/api/proxy/settings/policy', { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ volumetricDivisor: 500 }) });
      return r.status;
    });
    expect([400, 403]).toContain(status);
    // put it back
    await page.locator('input[name="volumetricDivisor"]').fill(before);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok').first()).toBeVisible();
  });
});

test.describe.serial('the reasons on a compare row', () => {
  test('a price in a currency with no rate says so in the viewer\'s language, with a real link to the exchange rates page', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Reason Link ${lang}`);
    const row = page.locator(`[data-testid="option-row"][data-partner="E2E Reason Partner ${lang}"]`);
    await expect(row).toBeVisible();
    const reason = row.locator('[data-testid="incomplete-reason"][data-code="no_rate"]');
    await expect(reason).toBeVisible();
    await expect(reason).toContainText(lang === 'en' ? /No exchange rate from (CHF|SEK) to USD/ : /لا يوجد سعر صرف من SEK إلى/);
    if (lang === 'en') await expect(reason).not.toContainText(/[؀-ۿ]/);
    else await expect(reason).not.toContainText('No exchange rate');
    const link = reason.getByTestId('reason-link');
    await expect(link).toHaveAttribute('href', '/exchange-rates');
    await expect(link).toHaveText(lang === 'en' ? 'Exchange rates page' : /./);
    await link.click();
    await expect(page).toHaveURL(/\/exchange-rates$/);
    await expect(page.getByTestId('fx-page')).toBeVisible();
  });
});
