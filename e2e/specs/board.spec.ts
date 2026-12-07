import { asPerson, expect, test } from './roles';
import { expectDirection } from './support';
import { apiGet, langOf, makeRfq } from './intake-support';

// THE BOARD IS GONE (round 3.2, decisions 60 and 63): its scopes became the inbox's smart folders and its work the right pane. What stays of it: an old link to /rfqs lands where the person works now (a coordinator
// in the inbox, a manager on Approvals), and the smart folders do the board's job in both languages (the short Arabic check runs this spec; the full walk of the tags is e2e/specs/rfq-pane.spec.ts).

test('an old link to the board lands where the person works: a coordinator in the inbox, a manager on Approvals', async ({ page, browser }, info) => {
  await page.goto('/rfqs');
  await expect(page).toHaveURL(/\/inbox$/);
  await page.goto('/rfqs?scope=passed&tab=all');
  await expect(page).toHaveURL(/\/inbox$/);
  const mina = await asPerson(browser, 'mina', info);
  try {
    await mina.page.goto('/rfqs');
    await expect(mina.page).toHaveURL(/\/approvals$/);
  } finally { await mina.ctx.close(); }
});

test('the smart folders take the board\'s place: a new RFQ of mine is under "Needs me" with its tag, and opens in the pane on the same screen', async ({ page }, info) => {
  const lang = langOf(info);
  const made = await makeRfq(page);
  await page.goto('/inbox');
  await expectDirection(page, lang);
  const folders = page.getByTestId('smart-folders');
  await expect(folders).toBeVisible();
  for (const f of ['needs_me', 'waiting_partners', 'waiting_customer', 'won', 'passed_on']) await expect(folders.getByTestId(`smart-${f}`)).toBeVisible();
  await folders.getByTestId('smart-needs_me').click();
  await expect(page.getByTestId('smart-view')).toHaveAttribute('data-smart', 'needs_me');
  const row = page.locator(`[data-testid="smart-row"][data-rfq-id="${made.id}"]`);
  for (let i = 0; i < 10 && !(await row.count()) && (await page.getByTestId('smart-more').count()); i++) await page.getByTestId('smart-more').click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(made.reference);
  await expect(row.getByTestId('row-tag')).toHaveAttribute('data-needs-me', '');
  const url = page.url();
  await row.click();
  await expect(page.getByTestId('rfq-pane')).toBeVisible();
  await expect(page.getByTestId('rfq-pane')).toHaveAttribute('data-current', 'check_request');
  expect(new URL(page.url()).pathname).toBe(new URL(url).pathname);   // the same screen
  // the counts are the server's
  const server = await apiGet<{ counts: Record<string, number> }>(page, '/inbox/rfqs?folder=needs_me');
  await expect(folders.getByTestId('smart-count-needs_me')).toHaveText(String(server.counts.needs_me));
});

test('under 760px the inbox keeps the smart rows readable and nothing scrolls sideways', async ({ page }) => {
  await makeRfq(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/inbox');
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
});
