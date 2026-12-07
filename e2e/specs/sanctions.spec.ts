import type { Page } from '@playwright/test';
import { expect, test } from './roles';
import { apiGet, langOf } from './intake-support';
import { expectDirection, expectNoSidewaysScroll } from './support';
import { paneUrl } from './review-support';

// The seed loads a tiny synthetic list ("E2E Watch", one entry) and, per language, two RFQs whose customer matches it: one to clear, one to confirm. A spec changes only its own.
const CUSTOMER = { en: { clear: 'Mohammed Al Rashid', stop: 'Mohammad Alrashid' }, ar: { clear: 'Muhammed Al Rashid', stop: 'Mohamed Al-Rashid' } } as const;

async function openRfqOf(page: Page, customer: string) {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id, 'check_request'));   // the sanctions review is on the RFQ's steps in the pane (round 3.2)
  await expect(page.getByTestId('sanctions-review')).toBeVisible();
  return row!.id;
}

test.describe('Sanctions lists', () => {
  test('a coordinator reads the loaded list with its date and age, the sentence and the blocked countries, and cannot load a file (the Admin does)', async ({ page }, info) => {
    await page.goto('/settings');
    await page.getByTestId('settings-sanctions-link').click();
    await page.waitForURL('**/settings/sanctions');
    await expectDirection(page, langOf(info));
    const row = page.locator('[data-testid="sanctions-list-row"][data-name="E2E Watch"]');
    await expect(row).toBeVisible();
    await expect(row).toContainText('1');
    await expect(page.getByTestId('sanctions-sentence')).toBeVisible();
    await expect(page.getByTestId('sanctions-none')).toHaveCount(0);
    await expect(page.getByTestId('sanctions-countries-none')).toBeVisible();
    await expect(page.getByTestId('sanctions-import')).toHaveCount(0);
    await expect(page.getByTestId('sanctions-owner-only')).toBeVisible();
    await expect(page.getByTestId('sanctions-reviewers')).toHaveCount(0);   // naming the reviewers is the Owner's
    await expectNoSidewaysScroll(page);
  });

  test.describe('the Admin loads the files', () => {
    test.use({ who: 'admin' });
    test('loading a file reads it in the browser; a list dated long ago is flagged as too old; the same file twice is refused', async ({ page }, info) => {
      const lang = langOf(info);
      await page.goto('/settings/sanctions');
      await expect(page.getByTestId('sanctions-import')).toBeVisible();
      const old = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10);
      const csv = `ref,type,name\nOLD-1,entity,Quillon Pemberton Holdings ${lang}\n`;
      const upload = async () => {
        await page.locator('input[name="listName"]').fill(`E2E Old ${lang}`);
        await page.locator('input[name="listDate"]').fill(old);
        await page.getByTestId('sanctions-file').setInputFiles({ name: `old-${lang}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
        await page.getByTestId('sanctions-import-submit').click();
      };
      await upload();
      await expect(page.getByTestId('sanctions-import-done')).toBeVisible();
      await expect(page.locator(`[data-testid="sanctions-list-row"][data-name="E2E Old ${lang}"]`)).toBeVisible();
      await expect(page.getByTestId('sanctions-stale-warning')).toBeVisible();
      await upload();
      await expect(page.getByTestId('sanctions-import-error')).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  });
});

test.describe('the review card on an RFQ', () => {
  test('shows the possible match; a note under 10 characters is not accepted; "not the same party" clears it', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, CUSTOMER[lang].clear);
    await expectDirection(page, lang);
    const hit = page.getByTestId('sanctions-open-hit');
    await expect(hit).toHaveCount(1);
    await expect(hit.getByTestId('hit-entry')).toContainText('Mohammed Al Rashid');
    await expect(hit.getByTestId('hit-remarks')).toContainText('SYNTHETIC');
    await expect(hit).toContainText('E2E Watch');
    await expect(page.getByTestId('sanctions-note')).toBeVisible();
    await hit.getByTestId('hit-not-same').click();
    await hit.getByTestId('hit-note').fill('too short');
    await expect(hit.getByTestId('hit-submit')).toBeDisabled();
    await hit.getByTestId('hit-note').fill('A different person: checked the passport.');
    await expect(hit.getByTestId('hit-submit')).toBeEnabled();
    await hit.getByTestId('hit-submit').click();
    await expect(page.getByTestId('sanctions-open-hit')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('sanctions-open-hit')).toHaveCount(0);
    await expect(page.getByTestId('sanctions-confirmed')).toHaveCount(0);
  });

  test('"Confirmed match" explains what it does, then stops the RFQ', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfqOf(page, CUSTOMER[lang].stop);
    const hit = page.getByTestId('sanctions-open-hit');
    await hit.getByTestId('hit-confirmed').click();
    await expect(hit.getByTestId('hit-confirm-warning')).toBeVisible();
    await hit.getByTestId('hit-note').fill('Same date of birth and passport number.');
    await hit.getByTestId('hit-submit').click();
    await expect(page.getByTestId('sanctions-confirmed')).toBeVisible();
    await expect(page.getByTestId('sanctions-open-hit')).toHaveCount(0);
    await page.goto(`/rfqs/${id}`);
    await expect(page.getByTestId('held-reason')).toBeVisible();
    await expect(page.getByTestId('timeline')).toContainText(/\S/);
    const status = await apiGet<{ blocked: boolean; confirmedMatch: boolean; rfqStatus: string }>(page, `/rfqs/${id}/sanctions`);
    expect(status).toMatchObject({ blocked: true, confirmedMatch: true, rfqStatus: 'paused' });
    await expectNoSidewaysScroll(page);
  });
});
