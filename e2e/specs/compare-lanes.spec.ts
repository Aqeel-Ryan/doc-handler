import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf } from './intake-support';

async function openRfqOf(page: Page, customer: string) {
  await page.goto('/rfqs');
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?scope=all&tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(`/rfqs/${row!.id}`);
  await expect(page.getByTestId('compare')).toBeVisible();
}

// A two-lane RFQ: the compare table shows each option with its legs; the quotation lists both legs (the steps go on from one another, per language).
test.describe.serial('compare across lanes: legs', () => {
  test('compare: the pair of lane quotes is the sum and the suggestion; a through rate is labelled; legs, earliest validity and the transfer note show', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Two Lane Compare ${lang}`);
    await page.getByTestId('compare-run').click();
    await expect(page.getByTestId('compare-table')).toBeVisible();
    await expect(page.getByTestId('compare-lanes')).toBeVisible();
    await expect(page.getByTestId('option-row')).toHaveCount(2);
    const pair = page.locator('[data-testid="option-row"][data-suggested="yes"]');
    await expect(pair).toHaveCount(1);
    await expect(pair.getByTestId('option-legs')).toHaveAttribute('data-through', 'no');
    await expect(pair.getByTestId('option-leg')).toHaveCount(2);
    await expect(pair.getByTestId('option-legs')).toContainText('E2E Lanes Han River');
    await expect(pair.getByTestId('option-legs')).toContainText('1,200');
    await expect(pair.getByTestId('option-legs')).toContainText('1,600');
    await expect(pair.getByTestId('option-transit')).toContainText('27');
    await expect(pair.getByTestId('option-valid')).toContainText('2099-01-01');
    await expect(pair.locator('[data-testid="option-warning"][data-code="transfer_not_included"]')).toHaveText(lang === 'ar' ? /مدة الانتقال بين المسارين غير مشمولة/ : /Transfer time between lanes is not included/);
    await expect(pair.getByTestId('leg-routing')).toHaveCount(2);
    const through = page.locator('[data-testid="option-row"][data-suggested="no"]');
    await expect(through.getByTestId('badge-through')).toBeVisible();
    await expect(through.getByTestId('option-price')).toContainText('1,900');
    await expect(through.locator('[data-testid="option-warning"][data-code="transfer_not_included"]')).toHaveCount(0);
  });

  test('legs: choosing the pair and making the quotation lists both lanes, and the draft mail lists both legs without the cost or the partner', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Two Lane Compare ${lang}`);
    await page.locator('[data-testid="option-row"][data-suggested="yes"]').getByTestId('choose').click();
    // the coverage of each of the two quotes is confirmed, each about the destination of its own lane
    for (let i = 0; i < 2; i++) await page.getByTestId('coverage-dialog').getByTestId('coverage-yes').click();
    await expect(page.getByTestId('badge-chosen')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('quotation')).toBeVisible();
    await expect(page.getByTestId('quotation-legs')).toBeVisible();
    await expect(page.getByTestId('quotation-leg')).toHaveCount(2);
    await page.getByTestId('margin-use').click();
    if (lang === 'ar') await page.getByTestId('quotation-language').selectOption('ar');
    await page.getByTestId('show-routing').check();
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    const body = page.getByTestId('draft-body');
    await expect(body).toHaveValue(lang === 'ar' ? /المسار 1[\s\S]*المسار 2/ : /Lane 1:[\s\S]*Lane 2:/);
    await expect(body).not.toHaveValue(/E2E Lanes|1,600|1,200/);
    await expect(page.getByTestId('quotation-pdf')).toBeVisible();
  });
});
