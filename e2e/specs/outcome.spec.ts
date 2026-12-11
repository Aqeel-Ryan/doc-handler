import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf } from './intake-support';
import { paneUrl } from './review-support';

async function openRfq(page: Page, customer: string) {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id));   // the RFQ's pane in the inbox (round 3.2): the outcome is on the customer's-answer step
  await expect(page.locator('.pane-content [data-testid="outcome-card"], [data-testid="manage-rfq"] > summary').first()).toBeVisible();
  const manage = page.locator('[data-testid="manage-rfq"]:not([open]) > summary');
  if (await manage.isVisible()) await manage.click();
  await expect(page.getByTestId('outcome-card')).toBeVisible();
}

test.describe.serial('outcome card', () => {
  test('lost needs a reason from the list, then the card shows it and Reopen puts the RFQ back', async ({ page }, info) => {
    await openRfq(page, `Outcome Lost ${langOf(info)}`);
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'open');
    await page.getByTestId('outcome-lost').click();
    await expect(page.getByTestId('outcome-confirm')).toBeDisabled();   // no reason yet
    await page.getByTestId('lost-reason').selectOption('price');
    await page.getByTestId('lost-note').fill('Cheaper by five percent');
    await page.getByTestId('outcome-confirm').click();
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'lost');
    await expect(page.getByTestId('outcome-reason')).toBeVisible();
    await expect(page.getByTestId('outcome-reopen')).toBeVisible();
    await page.getByTestId('outcome-reopen').click();
    await page.getByTestId('outcome-confirm').click();
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'open');
    const manage = page.locator('[data-testid="manage-rfq"]:not([open]) > summary');
    if (await manage.isVisible()) await manage.click();
    await expect(page.getByTestId('outcome-history')).toBeVisible();   // the earlier outcome stays as history
  });

  test('"Customer accepted" asks first; a won RFQ shows the Booking card, and the hand-over documents follow a booking confirmation (recorded here as sent by hand), with the internal heading', async ({ page }, info) => {
    await openRfq(page, `Outcome Won ${langOf(info)}`);
    await expect(page.getByTestId('booking-card')).toHaveCount(0);
    await page.getByTestId('outcome-won').click();
    await expect(page.getByTestId('confirm-won')).toBeVisible();
    await page.getByTestId('outcome-confirm').click();
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'won');
    await expect(page.getByTestId('booking-card')).toBeVisible();
    await expect(page.getByTestId('handover-links')).toHaveCount(0);   // nothing to hand over before a booking confirmation was sent
    await page.getByTestId('booking-by-hand').click();
    await expect(page.getByTestId('handover-links')).toBeVisible();
    await expect(page.getByTestId('handover-ops-pdf')).toBeVisible();
    await expect(page.getByTestId('handover-acc-pdf')).toBeVisible();
    const res = await page.request.get((await page.getByTestId('handover-ops-csv').getAttribute('href'))!);
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain('Internal: do not send to the customer');
  });

  test('pause withdraws, resume carries on, cancel closes', async ({ page }, info) => {
    await openRfq(page, `Outcome Pause ${langOf(info)}`);
    await page.getByTestId('outcome-pause').click();
    await page.getByTestId('outcome-confirm').click();
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'paused');
    await page.getByTestId('outcome-resume').click();
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'open');
    const manage = page.locator('[data-testid="manage-rfq"]:not([open]) > summary');
    if (await manage.isVisible()) await manage.click();
    await page.getByTestId('outcome-cancel').click();
    await page.getByTestId('outcome-confirm').click();
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'cancelled');
  });
});

test.describe('archive', () => {
  test('closed RFQs with their outcome and price, filters, the numbers, and Reopen', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/archive');
    await expect(page.getByTestId('archive-page')).toBeVisible();
    await expect(page.getByTestId('archive-stats')).toBeVisible();
    await expect(page.getByTestId('stat-winrate')).toBeVisible();
    const rows = page.getByTestId('archive-rows');
    await expect(rows).toContainText('1,120.00');
    await page.getByTestId('archive-status').selectOption('lost');
    await page.getByTestId('archive-apply').click();
    await expect(page.locator('[data-outcome="lost"]').first()).toBeVisible();
    await expect(page.locator('[data-outcome="won"]')).toHaveCount(0);
    await page.goto(`/archive?q=${encodeURIComponent(`Archive Reopen ${lang}`)}`);
    const row = page.locator('[data-outcome="cancelled"]').first();
    await expect(row).toBeVisible();
    await row.locator('[data-testid^="reopen-RFQ"]').click();
    await row.locator('[data-testid^="reopen-yes-"]').click();
    await expect(page.locator('[data-outcome="cancelled"]')).toHaveCount(0);
  });
});
