import { expect, test } from './roles';

// Batch 7 (owner, 13 Dec): the page a new person sees when no mailbox is connected yet. The mailbox list is answered empty, as for a person whose mailbox is not connected.
test('a person with no mailbox connected sees a clear first page with the way to connect one', async ({ page }, info) => {
  await page.route('**/inbox/mailboxes', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) }));
  await page.goto('/inbox');
  await expect(page.getByTestId('no-mailbox')).toBeVisible();
  await page.screenshot({ path: `e2e/.results/no-mailbox-${info.project.name}.png` });
  await page.getByTestId('connect-mailbox').click();
  await expect(page).toHaveURL(/\/mailboxes/);
  await expect(page.locator('.side-col .sidebar')).toBeVisible();
});
