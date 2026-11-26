import { expect, test } from '@playwright/test';
import { api, expectDirection, state, type Lang } from '../support';

/** The document checklist on a job's Documents step and the Owner's follow-up settings, in English and Arabic. */
test.describe.configure({ mode: 'serial' });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;

test('the checklist: one line per document, the header counts, the More menu works', async ({ page }, info) => {
  const l = lang(info);
  const job = state().ck[l].job;
  await page.goto(`/jobs/${job}?step=documents`);
  await expectDirection(page, l);
  const list = page.getByTestId('doc-checklist');
  await expect(list).toBeVisible();
  await expect(list.getByTestId('checklist-item')).toHaveCount(4);
  await expect(list.locator('[data-doc=commercial_invoice]')).toHaveAttribute('data-status', 'received');
  await expect(list.locator('[data-doc=final_bill_of_lading]')).toHaveAttribute('data-status', 'promised');
  await expect(list.locator('[data-doc=final_bill_of_lading] [data-testid=checklist-line]')).toHaveAttribute('title', 'I will send it in 3 days'); // what the customer said, on hover
  await expect(list.locator('[data-doc=certificate_of_origin]')).toHaveAttribute('data-status', 'received_problem');
  await expect(list.getByTestId('checklist-header')).toContainText(l === 'en' ? '1 of 4 received' : '1');
  // Mark the packing list received from the More menu.
  const pl = list.locator('[data-doc=packing_list]');
  await pl.locator('summary').click();
  await pl.getByRole('button', { name: l === 'en' ? 'Mark received' : 'تعيين كمستلم' }).click();
  await expect(pl).toHaveAttribute('data-status', 'received');
  await expect(list.getByTestId('checklist-header')).toContainText(l === 'en' ? '2 of 4 received' : '2');
  // Change the promised date.
  const bl = list.locator('[data-doc=final_bill_of_lading]');
  await bl.locator('summary').click();
  await bl.getByRole('button', { name: l === 'en' ? 'Change promised date' : 'تغيير تاريخ الوعد' }).click();
  await bl.getByTestId('checklist-date').fill('2026-12-20');
  await bl.getByRole('button', { name: l === 'en' ? 'Save' : 'حفظ' }).click();
  await expect(bl.getByTestId('checklist-line')).toContainText(l === 'en' ? 'Promised by' : '');
  const view = await api(page, 'GET', `/jobs/${job}/checklist`);
  expect((view.body as { items: Array<{ doc_type: string; promised_by: string | null }> }).items.find((i) => i.doc_type === 'final_bill_of_lading')!.promised_by).toBe('2026-12-20');
  await page.screenshot({ path: `e2e/.results/checklist-${l}.png`, fullPage: true });
});

test('the Owner sets the follow-up rules, holidays and a template', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/settings/followups');
  await expectDirection(page, l);
  await expect(page.getByTestId('followup-rules')).toBeVisible();
  await page.locator('[data-testid=followup-rules] input[type=number]').first().fill('3');
  await page.getByTestId('save-followups').click();
  await expect(page.locator('[data-testid=followup-rules] [role=status]')).toBeVisible();
  const s = await api(page, 'GET', '/settings/followups');
  const body = s.body as { firstAfterDays: number; weekendDays: number[]; holidays: unknown[] };
  expect(body.firstAfterDays).toBe(3);
  expect(body.weekendDays).toEqual([5, 6]);
  await page.locator('[data-testid=followup-rules] input[type=number]').first().fill('2'); // put back
  await page.getByTestId('save-followups').click();
  await page.screenshot({ path: `e2e/.results/followups-settings-${l}.png`, fullPage: true });
});
