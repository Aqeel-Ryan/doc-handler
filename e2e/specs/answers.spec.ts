import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf } from './intake-support';
import { expectDirection, expectNoSidewaysScroll } from './support';
import { paneUrl } from './review-support';

// The seed holds, per language, three RFQs with the customer's answers already read: one to apply, one to dismiss, one paused after a cancellation request. A spec changes only its own.
async function openRfq(page: Page, customer: string) {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id));   // the RFQ's pane in the inbox, on its next step: the customer's answer is there (round 3.2)
  await expect(page.getByTestId('customer-answer')).toBeVisible();
  return row!.id;
}

test.describe('customer answer, amendment and cancellation', () => {
  test('the answer card says what the customer wrote in plain words, marks it as needing you and shows the change beside the current value', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfq(page, `Answer apply ${lang}`);
    await expectDirection(page, lang);
    await expect(page.getByTestId('answer-needs-you')).toBeVisible();
    await expect(page.getByTestId('answer-row')).toHaveAttribute('data-intent', 'change');
    const field = page.locator('[data-testid="amendment-field"][data-field="containers"]');
    await expect(field).toContainText('1');
    await expect(field).toContainText('3');
    await expect(page.getByTestId('amendment-apply')).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('applying an amendment changes the RFQ, says new partner requests were drafted and a new comparison is needed', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfq(page, `Answer apply ${lang}`);
    await page.getByTestId('amendment-apply').click();
    await expect(page.getByTestId('amendment-applied')).toBeVisible();
    await expect(page.getByTestId('amendment')).toHaveCount(0);
    const sourcing = await apiGet<{ stage: string }>(page, `/rfqs/${id}/sourcing`);
    expect(sourcing.stage).toBe('sourcing');
    const detail = await apiGet<{ lanes: Array<{ equipment: { count?: number } }> }>(page, `/rfqs/${id}`);
    expect(detail.lanes[0]!.equipment.count).toBe(3);
  });

  test('dismissing an amendment leaves the RFQ as it was', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfq(page, `Answer dismiss ${lang}`);
    await page.getByTestId('amendment-dismiss').click();
    await expect(page.getByTestId('amendment')).toHaveCount(0);
    const detail = await apiGet<{ lanes: Array<{ equipment: { count?: number } }> }>(page, `/rfqs/${id}`);
    expect(detail.lanes[0]!.equipment.count).toBe(1);
    await expect(page.getByTestId('answer-needs-you')).toHaveCount(0);
  });

  test('a cancellation request shows the banner; confirming it closes the RFQ as cancelled', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfq(page, `Answer cancel ${lang}`);
    await expect(page.getByTestId('cancellation-banner')).toBeVisible();
    await expect(page.getByTestId('cancellation-resume')).toBeVisible();
    await page.getByTestId('cancellation-confirm').click();
    await expect(page.getByTestId('cancellation-banner')).toHaveCount(0);
    const detail = await apiGet<{ rfq: { status: string } }>(page, `/rfqs/${id}`);
    expect(detail.rfq.status).toBe('cancelled');
  });
});
