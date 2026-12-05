import { expect, test } from '@playwright/test';
import pg from 'pg';
import { apiGet, apiSend, COORDINATOR, langOf, makeRfq, signInAs, unique } from './intake-support';

// The product owner's answers of 5 Dec 2026, as people see them: the duplicate note (the other RFQ's reference and its person, nothing else), the timeline entry and the alert
// when the Owner makes an RFQ from a colleague's own mailbox, who changes a customer, and who starts reading a personal mailbox. The entries the app writes from mail are put in the
// database here (these journeys run no mail).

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
const saraId = async () => (await sql<{ id: string }>(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`))[0]!.id;

test('the duplicate note names only the other RFQ and its person; the timeline says the RFQ came from a colleague’s own mailbox', async ({ page }, info) => {
  const ar = langOf(info) === 'ar';
  const first = await makeRfq(page), second = await makeRfq(page);
  const sara = await saraId();
  const me = await apiGet<{ user: { id: string } }>(page, '/me');
  await sql(`UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [first.id, sara]);
  await sql(`UPDATE rfq SET possible_duplicate_of = $2 WHERE id = $1`, [second.id, first.id]);
  await sql(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, data) VALUES (app_current_tenant(), $1, $2, 'rfq.made_from_colleague_mailbox', $3)`,
    [second.id, `user:${me.user.id}`, JSON.stringify({ mailboxOwnerId: sara, mailboxOwnerName: 'Sara Coordinator' })]);
  await page.goto(`/rfqs/${second.id}`);
  const note = page.getByTestId('duplicate-note');
  await expect(note).toContainText(first.reference);
  await expect(note.getByTestId('duplicate-assignee')).toContainText('Sara Coordinator');
  await expect(note.locator('a')).toHaveCount(0);   // no link to an RFQ the reader may not open
  await expect(page.getByTestId('timeline')).toContainText(ar ? 'صُنع من رسالة في صندوق البريد الخاص بزميل' : 'Made from a mail in a colleague’s own mailbox');
  await expect(page.getByTestId('timeline-mailbox-owner')).toContainText('Sara Coordinator');
});

test('a coordinator reads a customer someone else owns but cannot change it, takes an unowned one, starts only her own mailbox, and is told of an RFQ made from it', async ({ page, browser }, info) => {
  const lang = langOf(info), ar = lang === 'ar';
  const me = await apiGet<{ user: { id: string } }>(page, '/me');
  const owned = await apiSend<{ id: string }>(page, 'POST', '/customers', { name: unique('E2E Owner Owned'), contacts: [{ name: 'Ali', email: `ali-${Date.now().toString(36)}@owned.test` }] });
  await apiSend(page, 'PATCH', `/customers/${owned.id}`, { accountOwnerId: me.user.id });
  const free = await apiSend<{ id: string }>(page, 'POST', '/customers', { name: unique('E2E Unowned') });
  // the Owner sees Sara's mailbox but cannot start reading it
  await page.goto('/mailboxes');
  const saraRow = page.locator('tr', { hasText: 'sara@e2e.test' });
  await expect(saraRow.getByTestId('reading-not-yours')).toBeVisible();
  await expect(saraRow.getByTestId('start-reading')).toHaveCount(0);
  const rfq = await makeRfq(page);
  const sara = await saraId();
  await sql(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'mail_made_rfq_by_other', $2, $3)`, [sara, rfq.id, `${rfq.reference}: Olivia Owner made an RFQ from a mail in your mailbox.`]);

  const { ctx, page: s } = await signInAs(browser, lang, COORDINATOR.email, COORDINATOR.password);
  await s.goto(`/customers/${owned.id}`);
  await expect(s.getByTestId('customer-read-only')).toContainText('Olivia Owner');
  await expect(s.getByTestId('customer-edit')).toHaveCount(0);
  await expect(s.getByTestId('contact-add')).toHaveCount(0);
  await expect(s.getByTestId('contacts')).toContainText('Ali');

  await s.goto(`/customers/${free.id}`);
  await expect(s.getByTestId('customer-edit')).toBeVisible();
  await s.getByTestId('customer-take').click();
  await expect(s.getByTestId('account-owner')).toContainText('Sara Coordinator');
  await expect(s.getByTestId('customer-take')).toHaveCount(0);

  await s.goto('/mailboxes');
  await expect(s.locator('tr', { hasText: 'sara@e2e.test' }).getByTestId('start-reading')).toBeVisible();

  await s.goto('/alerts');
  const item = s.locator('[data-testid="alert-item"][data-kind="mail_made_rfq_by_other"]').filter({ hasText: rfq.reference });
  await expect(item).toHaveCount(1);
  await expect(item.getByTestId('alert-text')).toContainText(ar ? `${rfq.reference}: صنع Olivia Owner، من رسالة في صندوق بريدك، طلب تسعير.` : `${rfq.reference}: Olivia Owner made an RFQ from a mail in your mailbox.`);
  await ctx.close();
});
