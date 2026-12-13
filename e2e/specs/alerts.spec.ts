import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { langOf } from './intake-support';

// The bell. These make their own alerts straight in the database (the app writes alerts from mail and sourcing, which these journeys do not run), after clearing the coordinator's (Sara's),
// so the count is known whatever ran before. Both language projects use the same coordinator: each test starts from its own set.
const KINDS: Array<[string, string, string, string]> = [
  // kind, the line as the server writes it, English label, Arabic label
  ['rfq_new', 'a new RFQ for you.', 'New RFQ for you', 'طلب سعر جديد لكم'],
  ['mail_on_rfq', 'a new mail arrived on this RFQ.', 'New mail on your RFQ', 'رسالة جديدة على طلبكم'],
  ['partner_replied', 'E2E Seaway Lines sent a quote.', 'A partner answered', 'ردّ أحد الشركاء'],
  ['review_open', 'the reply from E2E Seaway Lines needs a person to read it.', 'Needs a person to read', 'يحتاج إلى شخص ليقرأه'],
  ['draft_ready', 'reminder 1 to E2E Seaway Lines is ready to review.', 'Draft ready to review', 'مسودة جاهزة للمراجعة'],
  ['chase_exhausted', 'E2E Seaway Lines has not answered after 2 reminders. Please call.', 'Partner has not answered', 'الشريك لم يردّ'],
  ['rfq_unclaimed', 'has waited 4 working hours and nobody has claimed it.', 'RFQ nobody has taken', 'طلب سعر لم يأخذه أحد'],
  ['sanctions', 'A possible sanctions match is waiting for review.', 'Sanctions', 'العقوبات'],
];

async function withDb<T>(fn: (c: pg.Client, tenant: string, owner: string) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenant = (await c.query(`SELECT tenant_id FROM company_directory LIMIT 1`)).rows[0].tenant_id as string;
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    const owner = (await c.query(`SELECT id FROM app_user WHERE email = 'sara@e2e.test'`)).rows[0].id as string;
    const out = await fn(c, tenant, owner);
    await c.query('COMMIT');
    return out;
  } finally { await c.end(); }
}
/** Sara's alerts become exactly these (newest first); `rfq` links the first. Returns the RFQ id used. */
async function freshAlerts(n: number, tag: string, withRfq = true): Promise<string | null> {
  return withDb(async (c, _t, owner) => {
    await c.query(`DELETE FROM alert WHERE user_id = $1`, [owner]);
    const rfq = (await c.query(`SELECT id, reference FROM rfq ORDER BY created_at LIMIT 1`)).rows[0] as { id: string; reference: string } | undefined;
    for (let i = 0; i < n; i++) {
      const [kind, line] = KINDS[i % KINDS.length]!;
      const ref = rfq?.reference ?? 'RFQ-0';
      await c.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text, created_at) VALUES (app_current_tenant(), $1, $2, $3, $4, now() - ($5 || ' minutes')::interval)`,
        [owner, kind, withRfq && i === 0 ? (rfq?.id ?? null) : null, kind === 'sanctions' ? `${ref}: ${line}` : `${ref}${/^has waited/.test(line) ? ' ' : ': '}${line}`, String(i)]);
    }
    void tag;
    return rfq?.id ?? null;
  });
}
const bell = (page: Page) => page.getByTestId('alert-bell');

test('the bell shows the unread count, the page lists each alert in plain words with its icon, and refreshes the count on focus', async ({ page }, info) => {
  const lang = langOf(info);
  await freshAlerts(KINDS.length, lang);
  await page.goto('/rfqs');
  await expect(bell(page)).toHaveAttribute('data-unread', String(KINDS.length));
  await expect(page.getByTestId('alert-count')).toHaveText(String(KINDS.length));
  await bell(page).click();
  await page.waitForURL('**/alerts');
  const items = page.getByTestId('alert-item');
  await expect(items).toHaveCount(KINDS.length);
  for (const [i, k] of KINDS.entries()) {
    const row = items.nth(i);
    await expect(row).toHaveAttribute('data-kind', k[0]);
    await expect(row).toContainText(lang === 'ar' ? k[3] : k[2]);
    await expect(row.locator('svg').first()).toBeVisible();
  }
  if (lang === 'ar') await expect(items.nth(0).getByTestId('alert-text')).toContainText('طلب سعر جديد لكم');   // the sentence the server always writes reads in Arabic
  // opening the page was the read; a new alert arrives while it is open: the count follows when the window is focused again
  await expect(bell(page)).toHaveAttribute('data-unread', '0');
  await withDb(async (c, _t, owner) => { await c.query(`INSERT INTO alert (tenant_id, user_id, kind, text) VALUES (app_current_tenant(), $1, 'mail_on_rfq', 'RFQ-9: a new mail arrived on this RFQ.')`, [owner]); });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(bell(page)).toHaveAttribute('data-unread', '1');
});

test('opening the page is the read: the bell clears, the next visit lists only what is new, and an alert about an RFQ links to it', async ({ page }) => {
  const rfq = await freshAlerts(3, 'link');
  test.skip(!rfq, 'needs an RFQ in the seed');
  await page.goto('/alerts');
  await expect(page.getByTestId('alert-item')).toHaveCount(3);
  await expect(bell(page)).toHaveAttribute('data-unread', '0');
  await expect(page.getByTestId('alert-count')).toHaveCount(0);
  await page.getByTestId('alert-link').click();
  await page.waitForURL(new RegExp(`/inbox\\?rfq=${rfq}`));   // the RFQ's pane in the inbox (round 3.2)
  await page.goto('/alerts');
  await expect(page.getByTestId('alert-item')).toHaveCount(0);
  await expect(page.getByTestId('alerts-empty')).toBeVisible();
  await withDb(async (c, _t, owner) => { await c.query(`INSERT INTO alert (tenant_id, user_id, kind, text) VALUES (app_current_tenant(), $1, 'mail_on_rfq', 'RFQ-9: a new mail arrived on this RFQ.')`, [owner]); });
  await page.goto('/alerts');
  await expect(page.getByTestId('alert-item')).toHaveCount(1);
  await expect(bell(page)).toHaveAttribute('data-unread', '0');
});

test('with no alerts the page says so', async ({ page }) => {
  await freshAlerts(0, 'empty');
  await page.goto('/alerts');
  await expect(page.getByTestId('alerts-empty')).toBeVisible();
  await expect(page.getByTestId('alert-item')).toHaveCount(0);
  await expect(bell(page)).toHaveAttribute('data-unread', '0');
});
