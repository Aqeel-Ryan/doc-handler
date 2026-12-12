import { expect, test } from '@playwright/test';
import { apiGet, apiSend, langOf, unique } from './intake-support';
import { paneUrl } from './review-support';

test('a blank lane says which fields are missing before partner requests can start', async ({ page }) => {
  const made = await apiSend<{ id: string }>(page, 'POST', '/rfqs', { customer: { name: unique('E2E Blank'), email: `b${Date.now().toString(36)}@blank-e2e.test` }, lane: { mode: 'FCL', equipment: {} }, source: 'form' });
  await page.goto(paneUrl(made.id, 'check_request'));
  const notice = page.getByTestId('readiness');
  await expect(notice).toBeVisible();
  await expect(page.getByTestId('sanctions-review')).toHaveCount(0);
  for (const f of ['origin', 'destination', 'container_type', 'count']) await expect(notice.locator(`li[data-field="${f}"]`)).toBeVisible();
  const r = await apiGet<{ partnerRequests: { ok: boolean; missing: Array<{ field: string }> } }>(page, `/rfqs/${made.id}/readiness`);
  expect(r.partnerRequests.ok).toBe(false);
});

async function openRfqOf(page: import('@playwright/test').Page, customer: string) {
  await page.goto('/rfqs');
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id, 'check_request'));
  await expect(page.getByTestId('check-request-page')).toBeVisible();
  return row!.id;
}

test('a customer name made from a mail is "not confirmed": selecting the existing name saves it, the notice goes, and it stays gone', async ({ page }, info) => {
  const name = `Unconfirmed Click Co ${langOf(info)}`;
  const id = await openRfqOf(page, name);
  await expect(page.getByTestId('name-confirm')).toContainText(name);
  await expect(page.getByTestId('name-ok')).toBeVisible();   // nothing is answered for the person
  await page.getByTestId('rfq-panel').screenshot({ path: `e2e/.results/name-confirm-${langOf(info)}.png` });
  await page.getByTestId('name-ok').click();

  await expect(page.getByTestId('name-confirm')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('name-confirm')).toHaveCount(0);
  await page.goto(`/rfqs/${id}`);
  await expect(page.getByTestId('timeline')).toContainText(langOf(info) === 'ar' ? 'تم تأكيد اسم العميل' : 'The customer name was confirmed');   // in the page's language (Round 11)
});

test('the name can be corrected instead: the new name is kept and confirmed', async ({ page }, info) => {
  await openRfqOf(page, `Unconfirmed Edit Co ${langOf(info)}`);
  await page.getByTestId('name-edit').click();
  await page.locator('input[name="customerName"]').fill(`Edit Company ${langOf(info)} W.L.L.`);
  await page.getByTestId('name-save').click();
  await expect(page.getByTestId('name-confirm')).toHaveCount(0);
  const id = new URL(page.url()).searchParams.get('rfq')!;
  await page.goto(`/rfqs/${id}`);   // the RFQ's details: the corrected name is the customer's now
  await expect(page.getByTestId('rfq-page')).toContainText(`Edit Company ${langOf(info)} W.L.L.`);
});
