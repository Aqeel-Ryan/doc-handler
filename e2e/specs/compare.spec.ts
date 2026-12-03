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
const rowOf = (page: Page, partner: string) => page.locator(`[data-testid="option-row"][data-partner="${partner}"]`);

test.describe.serial('compare and choose', () => {
  test('before the comparison nothing is compared, and the suggestion is said to be only a tick', async ({ page }, info) => {
    await openRfqOf(page, `Compare Ready ${langOf(info)}`);
    await expect(page.getByTestId('compare-empty')).toBeVisible();
    await expect(page.getByTestId('compare-tick-note')).toBeVisible();
    await expect(page.getByTestId('margin-box')).toHaveCount(0);
  });

  test('comparing the prices: one tick, an incomplete option with its reason, an expired one with its reason', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Compare Ready ${lang}`);
    await page.getByTestId('compare-run').click();
    await expect(page.getByTestId('compare-table')).toBeVisible();
    await expect(page.getByTestId('option-row')).toHaveCount(4);
    await expect(page.locator('[data-testid="option-row"][data-suggested="yes"]')).toHaveCount(1);
    const alpha = rowOf(page, `E2E Compare Alpha ${lang}`);
    await expect(alpha).toHaveAttribute('data-suggested', 'yes');
    await expect(alpha.getByTestId('option-price')).toContainText('1,300');
    await expect(alpha.getByTestId('option-routing')).toHaveText(/Direct|مباشر/);
    await expect(alpha.getByTestId('option-coverage')).toHaveText(/Port to port|من ميناء إلى ميناء/);
    const beta = rowOf(page, `E2E Compare Beta ${lang}`);
    await expect(beta).toHaveAttribute('data-complete', 'no');
    await expect(beta.getByTestId('badge-incomplete')).toBeVisible();
    await expect(beta.getByTestId('incomplete-reason').first()).toHaveAttribute('data-code', 'part_missing');
    await expect(beta.getByTestId('part-destination')).toHaveAttribute('data-state', 'missing');
    await expect(beta.getByTestId('choose')).toBeDisabled();
    await expect(beta.getByTestId('choose-why')).toBeVisible();
    const gamma = rowOf(page, `E2E Compare Gamma ${lang}`);
    await expect(gamma).toHaveAttribute('data-eligible', 'no');
    await expect(gamma.getByTestId('ineligible-reason').first()).toHaveAttribute('data-code', 'expired');
    await expect(gamma.getByTestId('choose')).toBeDisabled();
    const delta = rowOf(page, `E2E Compare Delta ${lang}`);
    await expect(delta.getByTestId('not-suggested-reason')).toContainText(/100/);
  });

  test('choosing an option shows the margin suggestion, with no way to confirm it here', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Compare Ready ${lang}`);
    const delta = rowOf(page, `E2E Compare Delta ${lang}`);
    await expect(delta.getByTestId('choose')).toBeEnabled();
    await delta.getByTestId('choose').click();
    await expect(rowOf(page, `E2E Compare Delta ${lang}`)).toHaveAttribute('data-chosen', 'yes');
    const box = page.getByTestId('margin-box');
    await expect(box).toBeVisible();
    await expect(box).toContainText('%');
    await expect(box.getByRole('button')).toHaveCount(0);
    await expect(box.getByTestId('margin-cost')).toContainText('1,400');
    // choosing another complete option is allowed until a quotation is sent
    const alpha = rowOf(page, `E2E Compare Alpha ${lang}`);
    await alpha.getByTestId('choose').click();
    await expect(rowOf(page, `E2E Compare Alpha ${lang}`)).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('margin-box').getByTestId('margin-cost')).toContainText('1,300');
  });
});

test.describe.serial('margin rules', () => {
  test('the Owner adds, switches off and removes a rule; the minimum margin is saved per mode', async ({ page }) => {
    await page.goto('/margin-rules');
    await expect(page.getByTestId('margin-rules')).toBeVisible();
    await expect(page.getByTestId('margin-default')).toContainText('12');
    const before = await page.getByTestId('margin-row').count();
    const form = page.getByTestId('margin-form');
    await form.locator('select[name="ruleMode"]').selectOption('AIR');
    await form.locator('input[name="rulePct"]').fill('9.5');
    await form.locator('input[name="ruleNote"]').fill(`e2e ${Date.now()}`);
    await form.getByTestId('rule-add').click();
    await expect(page.getByTestId('margin-row')).toHaveCount(before + 1);
    const last = page.getByTestId('margin-row').last();
    await expect(last).toContainText('9.5');
    await last.getByTestId('rule-toggle').click();
    await expect(page.getByTestId('margin-row').last().getByTestId('rule-toggle')).toBeVisible();
    await page.locator('input[name="min-AIR"]').fill('7');
    await page.getByTestId('minimum-save').click();
    await expect(page.getByTestId('margin-msg')).toBeVisible();
    await page.reload();
    await expect(page.locator('input[name="min-AIR"]')).toHaveValue('7');
    await page.locator('input[name="min-AIR"]').fill('');
    await page.getByTestId('minimum-save').click();
    await expect(page.getByTestId('margin-msg')).toBeVisible();
    await page.getByTestId('margin-row').last().getByTestId('rule-delete').click();
    await expect(page.getByTestId('margin-row')).toHaveCount(before);
  });
});
