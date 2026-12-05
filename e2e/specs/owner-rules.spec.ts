import { expect, test } from '@playwright/test';
import pg from 'pg';
import { apiGet, apiSend, makeRfq, unique } from './intake-support';
import { asPerson } from './roles';

// The product owner's answers of 5 Dec 2026, as people see them: the duplicate note (the other RFQ's reference and its person, nothing else), who changes a customer, and who starts reading a
// personal mailbox. (The Owner's old "make an RFQ from a colleague's mailbox", with its timeline line and its alert, is gone by decision: a personal mailbox's mail is its person's alone;
// the walk and ignored.spec.ts hold that.) The entries the app writes from mail are put in the database here (these journeys run no mail).

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenant = (await c.query(`SELECT tenant_id FROM company_directory LIMIT 1`)).rows[0].tenant_id as string;
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    const rows = (await c.query(text, params)).rows as T[];
    await c.query('COMMIT');
    return rows;
  } finally { await c.end(); }
}

test('the duplicate note names only the other RFQ and its person, and nothing else about it', async ({ page }) => {
  const first = await makeRfq(page), second = await makeRfq(page);
  // the first RFQ is Omar's: Sara reads that it is the possible duplicate, with its reference and who has it, and has no way into it
  const omar = (await sql<{ id: string }>(`SELECT id FROM app_user WHERE email = 'omar@e2e.test'`))[0]!.id;
  await sql(`UPDATE rfq SET assignee_id = $2, created_by_id = $2 WHERE id = $1`, [first.id, omar]);
  await sql(`UPDATE rfq SET possible_duplicate_of = $2 WHERE id = $1`, [second.id, first.id]);
  await page.goto(`/rfqs/${second.id}`);
  const note = page.getByTestId('duplicate-note');
  await expect(note).toContainText(first.reference);
  await expect(note.getByTestId('duplicate-assignee')).toContainText('Omar Coordinator');
  await expect(note.locator('a')).toHaveCount(0);   // no link to an RFQ the reader may not open
  expect((await page.request.get(`/api/proxy/rfqs/${first.id}`)).status()).toBe(404);
  await expect(page.getByTestId('timeline-mailbox-owner')).toHaveCount(0);
});

test('a coordinator reads a customer another coordinator owns but cannot change it, takes an unowned one, and starts reading only her own mailbox', async ({ page, browser }, info) => {
  // Omar owns one customer and leaves one without an owner
  const omar = await asPerson(browser, 'omar', info);
  const omarMe = await apiGet<{ user: { id: string } }>(omar.page, '/me');
  const owned = await apiSend<{ id: string }>(omar.page, 'POST', '/customers', { name: unique('E2E Owner Owned'), contacts: [{ name: 'Ali', email: `ali-${Date.now().toString(36)}@owned.test` }] });
  await apiSend(omar.page, 'PATCH', `/customers/${owned.id}`, { accountOwnerId: omarMe.user.id });
  const free = await apiSend<{ id: string }>(omar.page, 'POST', '/customers', { name: unique('E2E Unowned') });
  // the Admin sees Sara's mailbox in the list but cannot start reading it (only its person does)
  const admin = await asPerson(browser, 'admin', info);
  await admin.page.goto('/mailboxes');
  const saraRow = admin.page.locator('tr', { hasText: 'sara@e2e.test' });
  await expect(saraRow.getByTestId('reading-not-yours')).toBeVisible();
  await expect(saraRow.getByTestId('start-reading')).toHaveCount(0);
  await admin.ctx.close();
  await omar.ctx.close();

  const s = page;
  await s.goto(`/customers/${owned.id}`);
  await expect(s.getByTestId('customer-read-only')).toContainText('Omar Coordinator');
  await expect(s.getByTestId('customer-edit')).toHaveCount(0);
  await expect(s.getByTestId('contact-add')).toHaveCount(0);
  await expect(s.getByTestId('contacts')).toContainText('Ali');

  await s.goto(`/customers/${free.id}`);
  await expect(s.getByTestId('customer-edit')).toBeVisible();
  await s.getByTestId('customer-take').click();
  await expect(s.getByTestId('customer-take')).toHaveCount(0);
  await expect(s.locator('select[name="accountOwnerId"] option:checked')).toHaveText('Sara Coordinator');   // hers now: she may hand it on or let it go

  await s.goto('/mailboxes');
  await expect(s.locator('tr', { hasText: 'sara@e2e.test' }).getByTestId('start-reading')).toBeVisible();
});
