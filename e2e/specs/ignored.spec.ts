import { expect, test } from '@playwright/test';
import { langOf } from './intake-support';
import { asPerson } from './roles';

// The seed puts two noise rows per language project in the ledger (an invoice and a thank-you), with no mailbox, so the make button is disabled.
test('the list shows the seeded rows, search narrows to one, and the make button is disabled with its reason', async ({ page }, info) => {
  const lang = langOf(info);
  await page.goto('/triage/ignored');
  const rows = page.getByTestId('ignored-row');
  await expect(page.getByTestId('ignored-list')).toBeVisible();
  const invoice = rows.filter({ hasText: `Invoice 4471 ${lang}` });
  const thanks = rows.filter({ hasText: `Thank you ${lang}` });
  await expect(invoice).toHaveCount(1);
  await expect(thanks).toHaveCount(1);
  await expect(invoice.getByTestId('ignored-reason')).toContainText('an invoice or receipt');
  await expect(invoice.locator('button')).toBeDisabled();
  await expect(invoice.getByTestId('ignored-cannot')).toBeVisible();

  await page.getByTestId('ignored-search').fill(`thanks-${lang}@`);
  await expect(rows.filter({ hasText: `Thank you ${lang}` })).toHaveCount(1);
  await expect(rows.filter({ hasText: `Invoice 4471 ${lang}` })).toHaveCount(0);
  await page.getByTestId('ignored-search').fill('zzz-no-such-mail');
  await expect(page.getByTestId('ignored-empty')).toBeVisible();
});

test('the Mail that needs a person page links to the list', async ({ page }) => {
  await page.goto('/triage');
  await page.getByTestId('ignored-link').click();
  await page.waitForURL(/\/triage\/ignored$/);
  await expect(page.getByTestId('ignored-list')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', /rtl|ltr/);
});

test('a personal mailbox: only its person sees the rows; another coordinator, the Owner and the Admin see none of them and no count', async ({ page, browser }, info) => {
  const lang = langOf(info);
  await page.goto('/triage/ignored');
  await expect(page.getByTestId('ignored-row').filter({ hasText: `Sara private ${lang}` })).toHaveCount(1);
  await expect(page.getByTestId('ignored-others')).toHaveCount(0);
  const omar = await asPerson(browser, 'omar', info);
  await omar.page.goto('/triage/ignored');
  await expect(omar.page.getByTestId('ignored-list')).toBeVisible();
  await expect(omar.page.getByTestId('ignored-row').filter({ hasText: `Sara private ${lang}` })).toHaveCount(0);
  await expect(omar.page.getByTestId('ignored-others')).toHaveCount(0);
  await expect(omar.page.locator('body')).not.toContainText('Sara private');
  await expect(omar.page.locator('body')).not.toContainText('sara-only.test');
  // the common-mailbox rows (no mailbox) are the coordinators': Omar reads them too
  await expect(omar.page.getByTestId('ignored-row').filter({ hasText: `Invoice 4471 ${lang}` })).toHaveCount(1);
  await omar.ctx.close();
  for (const who of ['owner', 'admin'] as const) {
    const p = await asPerson(browser, who, info);
    const r = await p.page.goto('/triage/ignored');
    expect(r?.status(), `${who} has no such page`).toBe(404);
    const api = await p.page.request.get('/api/proxy/triage/ignored');
    if (api.status() === 200) expect(((await api.json()) as { items: unknown[] }).items, `${who} gets an empty list from the API`).toEqual([]);
    else expect([403, 404], `${who} gets no list from the API`).toContain(api.status());
    await p.ctx.close();
  }
});
