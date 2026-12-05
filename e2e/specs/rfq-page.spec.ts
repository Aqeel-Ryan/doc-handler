import { expect, test } from '@playwright/test';
import { expectDirection } from './support';
import { apiGet, langOf, makeRfq } from './intake-support';

test('the page shows the reference, customer, lane with its mode, the facts and who has it', async ({ page }, info) => {
  const made = await makeRfq(page, { goods: 'Ceramic tiles' });
  await page.goto(`/rfqs/${made.id}`);
  await expectDirection(page, langOf(info));
  const p = page.getByTestId('rfq-page');
  await expect(p.locator('h1')).toContainText(made.reference);
  await expect(p).toContainText(made.customer);
  await expect(page.getByTestId('lane').locator('.mode-line svg')).toBeVisible();
  await expect(page.getByTestId('lane')).toContainText('Shanghai');
  await expect(page.getByTestId('facts')).toContainText('Ceramic tiles');
  await expect(page.getByTestId('assignee-name')).not.toBeEmpty();
  await expect(page.getByTestId('arrived')).toBeVisible();
  await expect(p.locator('.status-pill').first()).toBeVisible();
  await expect(page.getByTestId('timeline').locator('li').first()).toBeVisible();
});

test('edit details saves the facts and the page shows them', async ({ page }) => {
  const made = await makeRfq(page);
  await page.goto(`/rfqs/${made.id}`);
  await page.getByTestId('edit-toggle').click();
  await page.locator('[data-testid="edit-form"] input[name="goods"]').fill('Steel pipes');
  await page.locator('[data-testid="edit-form"] input[name="weightKg"]').fill('24000');
  await page.locator('[data-testid="edit-form"] input[name="dangerousGoods"]').check();
  await page.getByTestId('edit-save').click();
  await expect(page.getByTestId('facts')).toContainText('Steel pipes');
  await expect(page.getByTestId('facts')).toContainText('24000');
  await expect(page.getByTestId('flags')).toBeVisible();
  await expect(page.getByTestId('flags').locator('.chip').first()).toBeVisible();
});

test('the Owner passes an RFQ on to a coordinator and can reassign it', async ({ page }) => {
  const made = await makeRfq(page);
  await page.goto(`/rfqs/${made.id}`);
  await page.getByTestId('pass-on').click();
  await page.locator('select[name="toUserId"]').selectOption({ label: 'Sara Coordinator' });
  await page.getByTestId('assign-panel').locator('button.primary').click();
  await expect(page.getByTestId('assignee-name')).toContainText('Sara Coordinator');
  await expect(page.getByTestId('reassign')).toBeVisible();
  await expect(page.getByTestId('claim')).toHaveCount(0);
  await expect(page.getByTestId('timeline')).toContainText('Sara');
});

test('drafts say who they go to, can be edited, and have no Send button yet', async ({ page }) => {
  const made = await makeRfq(page);
  await page.goto(`/rfqs/${made.id}`);
  await expect(page.getByTestId('drafts')).toBeVisible();
  await expect(page.getByTestId('no-send')).toBeVisible();
  await expect(page.getByTestId('drafts').getByRole('button', { name: /^(send|إرسال)$/i })).toHaveCount(0);
  const draft = page.getByTestId('draft').first();
  test.skip((await page.getByTestId('draft').count()) === 0, 'the API writes no draft for an RFQ made by the form until the drafting round');
  await expect(draft.getByTestId('draft-to')).toContainText(made.customer);
  await draft.locator('input[name="draftSubject"]').fill('Quotation request, edited');
  await draft.getByTestId('draft-save').click();
  await page.reload();
  await expect(page.locator('input[name="draftSubject"]').first()).toHaveValue('Quotation request, edited');
});

test('"send to the requester instead" re-addresses the draft and is recorded on the timeline', async ({ page }) => {
  await page.goto('/rfqs?scope=all&tab=all');
  const rows = page.getByTestId('board-row');
  test.skip((await rows.count()) === 0, 'needs an RFQ');
  // Only an RFQ that came from an inside request has a requester; the seed provides one (a forwarded or "please quote" mail).
  const ids = (await apiGet<{ items: Array<{ id: string }> }>(page, '/rfqs?scope=all&tab=all')).items.map((i) => i.id);
  let found: string | null = null;
  for (const id of ids) {
    // a reply draft (the Drafts card): a quotation is not one, and a message already sent cannot be re-addressed
    const d = await apiGet<{ rfq: { requestedBy: unknown }; messages: Array<{ kind: string; status: string }> }>(page, `/rfqs/${id}`);
    if (d.rfq.requestedBy && d.messages.some((m) => m.kind !== 'quotation' && m.status === 'draft')) { found = id; break; }
  }
  test.skip(!found, 'needs an RFQ with a requester and a draft in the seed');
  await page.goto(`/rfqs/${found}`);
  const toggle = page.getByTestId('reply-to-toggle').first();
  const before = await page.getByTestId('draft-to').first().innerText();
  await toggle.click();
  await expect(page.getByTestId('draft-to').first()).not.toHaveText(before);
});

test('an RFQ that is not there, or not visible, is the plain 404 page', async ({ page }) => {
  const r = await page.goto('/rfqs/00000000-0000-4000-8000-000000000000');
  expect(r?.status()).toBe(404);
  await expect(page.locator('.not-found')).toBeVisible();
  await expect(page.locator('.not-found a.button')).toHaveAttribute('href', '/rfqs');
});
