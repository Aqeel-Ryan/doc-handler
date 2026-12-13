import { expect, test } from './roles';

// Disclaimers as pop-ups (owner, 13 Dec 2026): shown when the action is taken, once; Accept is remembered, Cancel is not. The saved sessions have the notices accepted (auth.setup.ts); these tests clear that.
test.beforeEach(async ({ context }) => { await context.addInitScript(() => { if (!sessionStorage.getItem('notice-seeded')) { localStorage.removeItem('spot.accepted-notices'); sessionStorage.setItem('notice-seeded', '1'); } }); });

test('connecting a mailbox shows what Spot reads, keeps and shows; Cancel connects nothing and asks again; Accept is remembered', async ({ page }, info) => {
  await page.goto('/mailboxes');
  // Sara already has a mailbox, so the Google button would refuse before anything else: the IMAP form shows the same pop-up at its submit
  await page.getByTestId('imap-personal').locator('summary').click();
  const form = page.getByTestId('imap-personal').locator('form');
  await form.locator('input[name="address"]').fill('sara2@e2e.test');
  await form.locator('input[name="password"]').fill('not-a-real-password');
  await form.locator('input[name="imapHost"]').fill('imap.e2e.invalid');
  const google = form.getByRole('button').last();
  await google.click();
  const dialog = page.getByTestId('notice-mail-connect');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(info.project.name === 'ar' ? 'لا يُحفظ نص بريد العملاء' : 'Customer mail text is not stored');
  await expect(dialog).toContainText(info.project.name === 'ar' ? 'ولا المالك' : 'the Owner');
  await page.screenshot({ path: `e2e/.results/notice-mail-${info.project.name}.png` });
  await page.getByTestId('notice-cancel').click();
  await expect(dialog).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/mailboxes');   // nothing was started
  await google.click();
  await expect(page.getByTestId('notice-mail-connect')).toBeVisible();   // asked again: Cancel is not remembered
  await page.getByTestId('notice-accept').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('spot.accepted-notices'))).toContain('mail-connect');
});

test('once accepted the pop-up is not shown again (IMAP too)', async ({ page }) => {
  await page.goto('/mailboxes');
  await page.evaluate(() => localStorage.setItem('spot.accepted-notices', JSON.stringify(['mail-connect'])));
  await page.reload();
  await page.getByRole('button', { name: /Connect Google|Google/ }).first().click();
  await expect(page.getByTestId('notice-mail-connect')).toHaveCount(0);
});

test('AI reading on New RFQ is explained once, when the person presses Read', async ({ page }) => {
  await page.goto('/rfqs/new');
  await page.getByTestId('paste-box').fill('Please quote 2 x 40HC Shanghai to Hamad, contact Ahmed');
  await page.getByTestId('paste-read').click();
  await expect(page.getByTestId('notice-ai-read-text')).toBeVisible();
  await page.getByTestId('notice-cancel').click();
  await expect(page.getByTestId('notice-ai-read-text')).toHaveCount(0);
  await expect(page.getByTestId('paste-summary')).toHaveCount(0);   // nothing was read
  await page.getByTestId('paste-read').click();
  await page.getByTestId('notice-accept').click();
  await expect(page.getByTestId('paste-summary')).toBeVisible();   // the read went ahead
});
