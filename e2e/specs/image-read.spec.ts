import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SEEDED_PHOTO } from '../seed-files';
import { apiGet, langOf } from './intake-support';

async function openRfqOf(page: Page, customer: string) {
  await page.goto('/rfqs');
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?scope=all&tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(`/rfqs/${row!.id}`);
  await expect(page.getByTestId('quotes')).toBeVisible();
}
const rowOf = (page: Page, partner: string) => page.locator(`[data-testid="option-row"][data-partner="${partner}"]`);

test.describe.serial('prices read from an image', () => {
  test('the price says it was read from an image, with the attachment link and the confirm panel', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Read ${lang}`);
    const row = page.locator(`[data-testid="quote-row"][data-partner="E2E Image Read Partner ${lang}"]`);
    await expect(row.getByTestId('image-label')).toBeVisible();
    await expect(row.getByTestId('image-label')).toHaveText(/Read from an image: check it against the attachment|قُرئ من صورة: قارنوه بالمرفق/);
    await expect(row.getByTestId('image-file')).toContainText('rates-photo.jpg');
    await expect(row.getByTestId('image-confirm-panel')).toBeVisible();
  });

  test('the attachment link on the received quote downloads the stored file, byte for byte', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Read ${lang}`);
    const row = page.locator(`[data-testid="quote-row"][data-partner="E2E Image Read Partner ${lang}"]`);
    for (const link of [row.getByTestId('image-file'), page.getByTestId('reply-files').getByRole('link', { name: 'rates-photo.jpg' })]) {
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
      expect(download.suggestedFilename()).toBe('rates-photo.jpg');
      expect(fs.readFileSync(await download.path()).equals(SEEDED_PHOTO)).toBe(true);
    }
  });

  test('in Compare it is Not confirmed, with the reason, never the suggestion, and cannot be chosen', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Read ${lang}`);
    await page.getByTestId('compare-run').click();
    await expect(page.getByTestId('compare-table')).toBeVisible();
    const img = rowOf(page, `E2E Image Read Partner ${lang}`);
    await expect(img).toHaveAttribute('data-eligible', 'no');
    await expect(img).toHaveAttribute('data-suggested', 'no');
    await expect(img.getByTestId('badge-ineligible')).toContainText(/Not confirmed|غير مؤكَّد/);
    await expect(img.getByTestId('ineligible-reason')).toHaveAttribute('data-code', 'image_unconfirmed');
    await expect(rowOf(page, `E2E Image Typed ${lang}`)).toHaveAttribute('data-suggested', 'yes');
  });

  test('one click on Confirm records it, and the label becomes "confirmed by"', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Read ${lang}`);
    const row = page.locator(`[data-testid="quote-row"][data-partner="E2E Image Read Partner ${lang}"]`);
    await row.getByTestId('image-confirm').click();
    await expect(row.getByTestId('image-confirmed')).toBeVisible();
    await expect(row.getByTestId('image-label')).toHaveCount(0);
    await expect(row.getByTestId('image-confirm-panel')).toHaveCount(0);
  });

  test('a file that could not be read says so and offers to enter the price by hand', async ({ page }, info) => {
    await openRfqOf(page, `Image Unreadable ${langOf(info)}`);
    const note = page.getByTestId('file-not-read');
    await expect(note).toContainText(/could not be read|تعذّرت قراءة/);
    await note.getByTestId('enter-by-hand').click();
    await expect(page.getByTestId('quote-form')).toBeVisible();
  });
});
