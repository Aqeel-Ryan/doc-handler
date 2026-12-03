import { expect, test } from '@playwright/test';

test('the IMAP form shows the note that mail from inside the company goes to a person', async ({ page }) => {
  await page.goto('/mailboxes');
  await page.getByTestId('imap-personal').locator('summary').click();
  await expect(page.getByTestId('imap-personal').getByTestId('imap-note')).toBeVisible();
  await expect(page.locator('input[name="imapHost"]').first()).toBeVisible();
});

test('the Owner sees the common mailbox section', async ({ page }) => {
  await page.goto('/mailboxes');
  await expect(page.locator('#m-common')).toBeVisible();
});

test('with a personal mailbox connected, the text says one is allowed and Connect shows the rule instead of failing', async ({ page }) => {
  await page.goto('/mailboxes');
  const mine = page.locator('#m-mine').locator('..');
  await expect(mine.locator('p.lead')).not.toContainText(/add another|إضافة صندوق آخر/);
  // The seeded Owner has one connected personal mailbox: the Google button does not leave for a sign-in page, it says why.
  const rule = page.locator('#m-mine').locator('..').locator('.form-error');
  await mine.getByRole('button').first().click();
  await expect(page).toHaveURL(/\/mailboxes$/);
  await expect(rule).toBeVisible();
  await expect(rule).toContainText(/Disconnect it first|افصلوه أولاً/);
});
