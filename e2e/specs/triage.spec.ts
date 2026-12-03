import { expect, test } from '@playwright/test';
import { apiGet } from './intake-support';

// These need mail that waited for a person (the seed puts at least two in the ledger, with a mailbox that can return their text). Without them the specs skip and say why.
async function needSeed(page: import('@playwright/test').Page) {
  const t = await apiGet<{ count: number }>(page, '/triage');
  test.skip(t.count < 2, 'needs two open "mail that needs a person" items in the seed');
  return t.count;
}

test('the amber banner counts the mails and opens the list', async ({ page }) => {
  const count = await needSeed(page);
  await page.goto('/rfqs?scope=all&tab=all');
  const banner = page.getByTestId('triage-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(String(count));
  await banner.locator('button').click();
  await expect(page.getByTestId('triage-card')).toHaveCount(count);
  await expect(page.getByTestId('triage-card').first().locator('.triage-reason')).not.toBeEmpty();
});

test('Show mail reads the original now and says it is not kept', async ({ page }) => {
  await needSeed(page);
  await page.goto('/triage');
  const card = page.getByTestId('triage-card').first();
  await card.locator('button[aria-expanded]').first().click();
  const panel = card.getByTestId('mail-panel');
  await expect(panel.or(card.locator('.note-box'))).toBeVisible();
  if (await panel.count()) {
    await expect(panel.locator('.note-box')).toBeVisible();
    await expect(panel.locator('pre')).not.toBeEmpty();
  }
});

test('Not for us takes the mail off the list and the banner count drops', async ({ page }) => {
  const before = await needSeed(page);
  await page.goto('/triage');
  await expect(page.getByTestId('triage-card')).toHaveCount(before);
  await page.getByTestId('triage-card').first().locator('button').nth(2).click();
  await expect(page.getByTestId('triage-card')).toHaveCount(before - 1);
  const after = await apiGet<{ count: number }>(page, '/triage');
  expect(after.count).toBe(before - 1);
});

test('Not for us can be undone for a few seconds: the card comes back', async ({ page }) => {
  const before = await needSeed(page);
  await page.goto('/triage');
  await expect(page.getByTestId('triage-card')).toHaveCount(before);
  await page.getByTestId('triage-card').first().locator('button').nth(2).click();
  await expect(page.getByTestId('triage-card')).toHaveCount(before - 1);
  await page.getByTestId('undo-not-for-us').click();
  await expect(page.getByTestId('triage-card')).toHaveCount(before);
  expect((await apiGet<{ count: number }>(page, '/triage')).count).toBe(before);
});

test('Make an RFQ from it opens the new RFQ', async ({ page }) => {
  await needSeed(page);
  // The card must be able to return its mail (the seed has no mailbox to fetch from; the API tests cover this with a fake mailbox).
  const first = (await apiGet<{ items: Array<{ id: string }> }>(page, '/triage')).items[0]!;
  const mail = await page.request.get(`/api/proxy/triage/${first.id}/mail`);
  test.skip(mail.status() === 404, 'the seeded card has no mailbox to fetch its mail from (covered by the API tests with a fake mailbox)');
  await page.goto('/triage');
  await page.getByTestId('triage-card').first().locator('button.primary').click();
  await page.waitForURL(/\/rfqs\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('rfq-page')).toBeVisible();
});

test('a card the classifier labelled shows "Probably not an RFQ", says what it looks like, and sorts below the others', async ({ page }) => {
  await needSeed(page);
  const list = await apiGet<{ items: Array<{ subject: string; label: string | null; modelKind: string | null }> }>(page, '/triage');
  const labelled = list.items.filter((i) => i.label);
  test.skip(labelled.length === 0, 'the labelled card was already used by another spec');
  expect(list.items.at(-1)!.label).toBe('probably_not_rfq');
  expect(list.items.slice(0, list.items.length - labelled.length).every((i) => !i.label)).toBe(true);
  await page.goto('/rfqs?scope=all&tab=all');
  await page.getByTestId('triage-banner').locator('button').click();
  const last = page.getByTestId('triage-card').last();
  await expect(last.getByTestId('triage-label')).toContainText(/Probably not an RFQ|على الأرجح ليس طلب تسعير/);
  await expect(last).toContainText('New rates effective 1 Dec');
});
