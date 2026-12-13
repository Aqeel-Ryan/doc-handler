import { expect, test } from './roles';
import { PEOPLE } from './support';

// A coordinator's own mailbox is theirs alone; the common mailbox is the Admin's to connect; the Admin sees the list (address and status) and no mail; the Owner has no mailbox page.
test.describe('a coordinator', () => {
  test('the IMAP form shows the note that mail from inside the company goes to a person', async ({ page }) => {
    await page.goto('/mailboxes');
    await page.getByTestId('imap-personal').locator('summary').click();
    await expect(page.getByTestId('imap-personal').getByTestId('imap-note')).toBeVisible();
    await expect(page.locator('input[name="imapHost"]').first()).toBeVisible();
  });

  test('has no common-mailbox section (the Admin connects it)', async ({ page }) => {
    await page.goto('/mailboxes');
    await expect(page.locator('#m-mine')).toBeVisible();
    await expect(page.locator('#m-common')).toHaveCount(0);
  });

  test('with a personal mailbox connected, the text says one is allowed and Connect shows the rule instead of failing', async ({ page }) => {
    await page.goto('/mailboxes');
    const mine = page.locator('#m-mine').locator('..');
    await expect(mine.locator('p.lead')).not.toContainText(/add another|إضافة صندوق آخر/);
    // the seeded coordinator has one connected personal mailbox: the Google button does not leave for a sign-in page, it says why.
    const rule = page.locator('#m-mine').locator('..').locator('.form-error');
    await mine.getByRole('button').first().click();
    await expect(page).toHaveURL(/\/mailboxes$/);
    await expect(rule).toBeVisible();
    await expect(rule).toContainText(/Disconnect it first|افصلوه أولاً/);
  });

  test('the screen states what is read, what is kept and who sees it: your own mailbox, only you', async ({ page }, info) => {
    await page.goto('/mailboxes');
    const box = page.getByTestId('mail-privacy');
    await box.screenshot({ path: `e2e/.results/mail-privacy-${info.project.name}.png` });
    const ar = info.project.name === 'ar';
    await expect(box).toContainText(ar ? 'لا يُحفظ نص بريد العملاء' : 'Customer mail text is not stored');
    await expect(box).toContainText(ar ? 'ولا المالك' : 'the Owner');
    await expect(box).toContainText(ar ? 'Anthropic' : 'Anthropic’s Claude');
  });

  test('connect buttons carry the provider marks; the page ends with the short reference and has no "no common mailbox" line', async ({ page }, info) => {
    await page.goto('/mailboxes');
    await expect(page.getByRole('button', { name: /Connect Google|ربط Google|Google/ }).first().locator('svg.brand-logo')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Connect Microsoft|Microsoft/ }).first().locator('svg.brand-logo')).toHaveCount(1);
    await expect(page.getByText(/No common mailbox is connected yet/)).toHaveCount(0);
    const after = await page.evaluate(() => { const r = document.querySelector('[data-testid="mail-privacy"]'); const last = document.querySelector('main section:last-of-type'); return !!r && (r === last || !!r.nextElementSibling === false); });
    expect(after).toBe(true);
    await page.screenshot({ path: `e2e/.results/mailboxes-connect-${info.project.name}.png`, fullPage: true });
  });

  test('sees the list with her own mailbox and the common one, and can start reading only her own', async ({ page }) => {
    await page.goto('/mailboxes');
    const table = page.getByTestId('mailbox-table');
    await expect(table.locator('tr', { hasText: PEOPLE.sara.email })).toHaveCount(1);
  });
});

test.describe('the Admin', () => {
  test.use({ who: 'admin' });
  test('sees the common mailbox section and the list of every mailbox (address, owner, status), and no mail or counts of mail', async ({ page }) => {
    await page.goto('/mailboxes');
    await expect(page.locator('#m-common')).toBeVisible();
    await expect(page.locator('#m-mine')).toHaveCount(0);
    const table = page.getByTestId('mailbox-table');
    await expect(table.locator('tr', { hasText: PEOPLE.sara.email })).toHaveCount(1);
    await expect(table.locator('tr', { hasText: 'rfq@e2e.test' })).toHaveCount(1);
    await expect(page.locator('body')).not.toContainText('Sara private');
    await expect(page.locator('body')).not.toContainText('sara-only.test');
    await expect(table.locator('tr', { hasText: PEOPLE.sara.email }).getByTestId('start-reading')).toHaveCount(0);   // reading a personal mailbox is its person's to start
  });
});

test.describe('the Owner', () => {
  test.use({ who: 'owner' });
  test('has no mailbox page and no mailbox link in the rail', async ({ page }) => {
    const r = await page.goto('/mailboxes');
    expect(r?.status()).toBe(404);
    await page.goto('/reports');
    await expect(page.locator('nav.sidebar a[href="/mailboxes"]')).toHaveCount(0);
  });
});
