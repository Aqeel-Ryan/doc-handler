import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SEEDED_PHOTO } from '../seed-files';
import { langOf } from './intake-support';
import { makeWithImage, openRfqOf as openPrice, lookBack } from './review-support';

async function openRfqOf(page: Page, customer: string) {
  await openPrice(page, customer);
  await expect(page.getByTestId('quotes')).toBeVisible();
}
const rowOf = (page: Page, partner: string) => page.locator(`[data-testid="option-row"][data-partner="${partner}"]`);

test.describe.serial('prices read from an image', () => {
  test('the price says it was read from an image, with the attachment link; picking its option shows the figures to check and the tick', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Read ${lang}`);
    const row = page.locator(`[data-testid="quote-row"][data-partner="E2E Image Read Partner ${lang}"]`);
    await expect(row.getByTestId('image-label')).toBeVisible();
    await expect(row.getByTestId('image-label')).toHaveText(/Read from an image: check it against the attachment|قُرئ من صورة: قارنوه بالمرفق/);
    await expect(row.getByTestId('image-file')).toContainText('rates-photo.jpg');
    await expect(page.getByTestId('image-confirm-panel')).toHaveCount(0);   // the figures to check appear with the option that holds them
    await rowOf(page, `E2E Image Read Partner ${lang}`).getByTestId('choose').check();
    await expect(page.getByTestId('image-confirm-panel')).toBeVisible();
    await expect(page.getByTestId('image-confirm')).not.toBeChecked();   // nothing is ticked for the person
  });

  test('round 4.0: the rate proved by the image\'s own sum is grouped "Confirmed by arithmetic" with the sum; a field two readings gave otherwise is flagged; nothing is filled or ticked for the person', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Read ${lang}`);
    await rowOf(page, `E2E Image Read Partner ${lang}`).getByTestId('choose').check();
    const panel = page.getByTestId('image-confirm-panel');
    const group = panel.getByTestId('image-group-arithmetic');
    await expect(group).toBeVisible();
    // round 4.0 W3: the editable Price stays in the main row, visible with the group closed; the group holds only the sum line
    await expect(panel.locator('input[name="imgAmount"]')).toBeVisible();
    await expect(panel.locator('input[name="imgAmount"]')).toHaveValue('800');   // the figure as read: nothing changed or suggested
    await expect(group.locator('input[name="imgAmount"]')).toHaveCount(0);
    await expect(group.locator('summary')).toHaveText(/Confirmed by arithmetic \(1\)|مؤكدة بالحساب \(1\)/);
    await group.locator('summary').click();   // collapsed, one click away
    await expect(group.getByTestId('image-arithmetic-rate')).toContainText('650 + 150 = 800');
    await expect(panel.getByTestId('image-group-need-h')).toBeVisible();
    await expect(panel.getByTestId('image-two-readings-transit_days')).toHaveText(/Two readings differ|القراءتان مختلفتان/);
    await expect(panel.getByTestId('image-two-readings-unit_amount')).toHaveCount(0);
    await expect(panel.getByTestId('image-far')).toHaveCount(0);   // no earlier confirmed quotes on this lane: no flag
    await expect(panel.getByTestId('image-arithmetic-broken')).toHaveCount(0);
    await expect(panel.getByTestId('image-confirm')).not.toBeChecked();   // the one tick still confirms every group
    await expect(panel.getByTestId('image-groups-note')).toBeVisible();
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

  test('in Compare it is Not confirmed, with the reason, and never the suggestion', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Read ${lang}`);
    await expect(page.getByTestId('compare-table')).toBeVisible();   // opened by the screen itself
    const img = rowOf(page, `E2E Image Read Partner ${lang}`);
    await expect(img).toHaveAttribute('data-eligible', 'no');
    await expect(img).toHaveAttribute('data-suggested', 'no');
    await expect(img.getByTestId('badge-ineligible')).toContainText(/Not confirmed|غير مؤكَّد/);
    await expect(img.getByTestId('ineligible-reason')).toHaveAttribute('data-code', 'image_unconfirmed');
    await expect(rowOf(page, `E2E Image Typed ${lang}`)).toHaveAttribute('data-suggested', 'yes');
  });

  test('the tick that the figures were checked is recorded with the one button, and the label becomes "confirmed by"', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Read ${lang}`);
    await rowOf(page, `E2E Image Read Partner ${lang}`).getByTestId('choose').check();
    await expect(page.getByTestId('quotation-make')).toBeDisabled();   // until the figures are ticked as checked
    await makeWithImage(page);
    await lookBack(page, 'compare');   // the pane moved on to "Send the quotation": the partners' prices are on "Compare prices"
    const row = page.locator(`[data-testid="quote-row"][data-partner="E2E Image Read Partner ${lang}"]`);
    await expect(row.getByTestId('image-confirmed')).toBeVisible();
    await expect(row.getByTestId('image-label')).toHaveCount(0);
    await expect(page.getByTestId('image-confirm-panel')).toHaveCount(0);
  });

  test('a file that could not be read says so and offers to enter the price by hand', async ({ page }, info) => {
    await openRfqOf(page, `Image Unreadable ${langOf(info)}`);
    const note = page.getByTestId('file-not-read');
    await expect(note).toContainText(/could not be read|تعذّرت قراءة/);
    await note.getByTestId('enter-by-hand').click();
    await expect(page.getByTestId('quote-form')).toBeVisible();
  });
});
