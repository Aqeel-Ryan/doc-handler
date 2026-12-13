import { expect, test, type Page } from '@playwright/test';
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

test.describe.serial('exchange rates', () => {
  test('the page says Spot never fetches rates, shows the seeded old rate as stale, and a new rate is entered with its live check', async ({ page }, info) => {
    const lang = langOf(info);
    const stale = lang === 'en' ? 'EGP>USD' : 'JOD>USD';
    const to = lang === 'en' ? 'QAR' : 'OMR';
    await page.goto('/exchange-rates');
    await expectDirection(page, lang);
    await expect(page.getByTestId('fx-page')).toBeVisible();
    await page.getByTestId('fx-never-fetches-btn').click();   // the note is behind the small info mark
    await expect(page.getByTestId('fx-never-fetches')).toContainText(lang === 'en' ? 'Spot never fetches rates: you enter them.' : 'لا يجلب Spot أسعار الصرف أبداً');
    await expect(page.getByTestId('fx-never-fetches')).toContainText(lang === 'en' ? 'cannot be compared' : 'لا يمكن مقارنته');
    // the seeded rate is 20 days old: stale, with who entered it
    const old = page.locator(`[data-testid="fx-row"][data-pair="${stale}"]`);
    await expect(old).toHaveAttribute('data-stale', 'yes');
    await expect(old.getByTestId('fx-stale')).toBeVisible();
    await expect(old).toContainText('Sara Coordinator');
    // enter a rate: the check writes it out as you type
    await page.locator('select[name="fxBase"]').selectOption('USD');
    await page.locator('select[name="fxQuote"]').selectOption(to);
    await page.locator('input[name="fxRate"]').fill('3.64');
    await expect(page.getByTestId('fx-check')).toHaveText(`USD 1 = ${to} 3.64`);
    await page.locator('input[name="fxNote"]').fill('QCB');
    await page.getByTestId('fx-save').click();
    await expect(page.getByTestId('fx-msg')).toBeVisible();
    const fresh = page.locator(`[data-testid="fx-row"][data-pair="USD>${to}"]`);
    await expect(fresh).toHaveCount(1);
    await expect(fresh).toHaveAttribute('data-stale', 'no');
    await expect(fresh).toContainText(`USD 1 = ${to} 3.64`);
    await expect(fresh).toContainText('Sara Coordinator');
    // a correction for the same day is a new entry; the latest wins and the history keeps both
    await page.locator('input[name="fxRate"]').fill('3.65');
    await page.getByTestId('fx-save').click();
    await expect(fresh).toContainText(`${to} 3.65`);
    const hist = page.locator(`[data-testid="fx-history-pair"][data-pair="USD>${to}"]`);
    await hist.locator('summary').click();
    await expect(hist.getByTestId('fx-history-row')).toHaveCount(2);
  });

  test('refuses a rate that is not sensible before it is sent', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/exchange-rates');
    await page.locator('select[name="fxQuote"]').selectOption('QAR');
    await page.locator('input[name="fxRate"]').fill('0');
    await page.getByTestId('fx-save').click();
    await expect(page.getByTestId('fx-msg')).toContainText(lang === 'en' ? 'more than zero' : 'أكبر من صفر');
  });

  test('a price on a stale rate still ranks, and its row warns and says which rate it rests on', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Fx Stale ${lang}`);
    const row = page.locator(`[data-testid="option-row"][data-partner="E2E Fx Partner ${lang}"]`);
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-suggested', 'yes');
    await expect(row).toHaveAttribute('data-complete', 'yes');
    const warn = row.locator('[data-testid="option-warning"][data-code="fx_stale"]');
    await expect(warn).toBeVisible();
    await expect(warn).toContainText(lang === 'en' ? /Exchange rate (EGP|JOD) to USD is 2\d days old \(limit 7\): check it\./ : /JOD.*USD/);
    await expect(row.getByTestId('option-fx')).toContainText(lang === 'en' ? 'EGP to USD 0.02, as of' : 'JOD');
    await expect(row.getByTestId('option-fx')).toContainText('Sara Coordinator');
  });
});
