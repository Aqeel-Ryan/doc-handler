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
