import { auditAreaOf } from '@spot/kernel';
import { expect, test, asPerson, system } from './roles';
import { apiGet, langOf, makeRfq } from './intake-support';
import { PEOPLE } from './support';

// The Admin (IT): users and invitations, deactivation, mailboxes (the list, never the mail), company domains, integrations, security, caps, sanctions list files, the Managers switch and who manages
// whom. The Admin sees no RFQ, price, markup or report; the audit log shows the security and set-up events and none of the business ones.
test.use({ who: 'admin' });

test.describe('the Admin: people', () => {
  test('invites a person in each role, sees the invites waiting, and cancels one', async ({ page }, info) => {
    await page.goto('/team');
    const roles = ['coordinator', 'manager', 'owner', 'admin'] as const;
    const emails: string[] = [];
    for (const role of roles) {
      const email = `${role}-${Date.now().toString(36)}@e2e.test`;
      emails.push(email);
      await page.locator('select[name="inviteRole"]').selectOption(role);
      await page.locator('input[name="inviteEmail"]').fill(email);
      await page.locator('input[name="inviteEmail"]').press('Enter');
      await expect(page.getByTestId('invite-link')).toHaveValue(/\/invite\/.+/);
    }
    for (const email of emails) await expect(page.locator('li', { hasText: email })).toHaveCount(1);
    // the "also a coordinator" choice is offered for an Owner only
    await page.locator('select[name="inviteRole"]').selectOption('owner');
    await expect(page.locator('input[name="inviteAlso"]')).toBeVisible();
    await page.locator('select[name="inviteRole"]').selectOption('coordinator');
    await expect(page.locator('input[name="inviteAlso"]')).toHaveCount(0);
    // cancel the last one
    const row = page.locator('li', { hasText: emails[0]! });
    await row.getByRole('button').click();
    await expect(page.locator('li', { hasText: emails[0]! })).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', langOf(info));
  });

  test('the team table lists all five seeded people with their roles; the Owner is not marked also a coordinator', async ({ page }) => {
    await page.goto('/team');
    const table = page.getByTestId('team-table');
    for (const who of ['admin', 'owner', 'sara', 'omar', 'mina'] as const) await expect(table.locator('tr', { hasText: PEOPLE[who].email })).toHaveCount(1);
    const owner = await apiGet<{ users: Array<{ email: string; alsoCoordinator: boolean; role: string }> }>(page, '/team');
    expect(owner.users.find((u) => u.email === PEOPLE.owner.email)).toMatchObject({ role: 'owner', alsoCoordinator: false });
  });
});

test.describe.serial('the Admin: the Managers switch and the assignment', () => {
  test.afterAll(async ({ browser }, info) => {
    await system(browser, info, { managersEnabled: false });
  });
  test('switching Managers on shows the Manager column; one manager per coordinator, or none; off hides it again', async ({ page }) => {
    await page.goto('/team');
    const head = page.getByTestId('team-table').locator('thead th');
    const count = await head.count();
    const flip = page.getByTestId('managers-switch').locator('input[name="managersEnabled"]');
    await flip.click({ force: true });
    await expect(flip).toBeChecked();
    await expect(head).toHaveCount(count + 1);
    const sara = page.getByTestId('team-table').locator('tr', { hasText: PEOPLE.sara.email });
    const pick = sara.locator('select').nth(1);
    const options = await pick.locator('option').allInnerTexts();
    expect(options.join('|')).toContain('Mina Manager');
    expect(options.join('|')).not.toContain('Omar');   // only managers are offered
    await pick.selectOption({ label: 'Mina Manager' });
    await expect(pick).toHaveValue(/[0-9a-f-]{36}/);
    await pick.selectOption('');   // a coordinator may have none
    await expect(pick).toHaveValue('');
    await flip.click({ force: true });
    await expect(flip).not.toBeChecked();
    await expect(head).toHaveCount(count);
  });
});

test.describe('the Admin: set-up pages and caps', () => {
  test('integrations show the common mailbox address; caps save a number and keep it; Aqeel\'s usage is counts only', async ({ page }) => {
    await page.goto('/system/integrations');
    await expect(page.locator('input[name="commonMailboxAddress"]')).toHaveValue('rfq@e2e.test');
    await page.goto('/system/caps');
    const cap = page.locator('input[name="imageReadsPerDay"]');
    const before = await cap.inputValue();
    const next = before === '60' ? '61' : '60';
    await cap.fill(next);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok').first()).toBeVisible();
    await page.reload();
    await expect(page.locator('input[name="imageReadsPerDay"]')).toHaveValue(next);
    await page.locator('input[name="imageReadsPerDay"]').fill(before);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok').first()).toBeVisible();
    await expect(page.getByTestId('aqeel-usage')).toBeVisible();
    const usage = await page.getByTestId('aqeel-usage').innerText();
    expect(usage).not.toMatch(/RFQ-\d/);
  });

  test('security: the two-step switch for everyone else is the Admin\'s; the Admin and the Owner are always required', async ({ page }) => {
    await page.goto('/system/security');
    await expect(page.locator('input[name="mfaRequired"]')).not.toBeChecked();
    await expect(page.locator('main')).toContainText(/always required|إلزامي دائماً|دائمًا/);
  });

  test('the sanctions list files are loaded by the Admin (the import form is here)', async ({ page }) => {
    await page.goto('/settings/sanctions');
    await expect(page.getByTestId('sanctions-import')).toBeVisible();
    await expect(page.getByTestId('sanctions-reviewers')).toHaveCount(0);   // naming reviewers is the Owner's
    await expect(page.locator('[data-testid="sanctions-list-row"][data-name="E2E Watch"]')).toBeVisible();
  });
});

test.describe('the Admin: sees no RFQ, price, markup or report', () => {
  test('the board address leads to Team; RFQ, report, customer, markup, tariff and archive pages are not found; the API says no', async ({ page, browser }, info) => {
    const sara = await asPerson(browser, 'sara', info);
    const made = await makeRfq(sara.page);
    await sara.ctx.close();
    await page.goto('/rfqs');
    await page.waitForURL('**/team');
    for (const path of [`/rfqs/${made.id}`, '/reports', '/policy', '/margin-rules', '/destination-tariff', '/archive', '/customers', '/partners', '/inbox']) {
      const r = await page.goto(path);
      expect(r?.status(), path).toBe(404);
    }
    const rail = page.locator('nav.sidebar');
    await expect(rail.locator('a[href="/rfqs"]')).toHaveCount(0);
    await expect(rail.locator('a[href="/reports"]')).toHaveCount(0);
    for (const path of ['/rfqs', `/rfqs/${made.id}`, `/rfqs/${made.id}/quotation`, '/reports', '/customers', '/archive']) {
      const r = await page.request.get(`/api/proxy${path}`);
      expect([403, 404], `GET ${path} answered ${r.status()}`).toContain(r.status());
    }
    // the inbox (mail, bunches, the pane, Needs me) is for those who work RFQs: the Admin gets no mail, no pane and no Needs me, only a plain refusal
    // the smart folders, "Needs me" and the tags (round 3.2, decisions 62 and 63) are the inbox's too: a plain refusal
    for (const path of ['/inbox/rfqs?folder=needs_me', '/inbox/rfqs?folder=won', `/inbox/work?ids=${made.id}`]) expect((await page.request.get(`/api/proxy${path}`)).status(), path).toBe(403);
    expect((await page.request.get('/api/proxy/inbox/todo')).status(), 'the To do list is gone').toBe(404);
    for (const path of ['/inbox/mailboxes', `/inbox/panel?rfqId=${made.id}`, `/inbox/bunch/${made.id}`]) {
      const r = await page.request.get(`/api/proxy${path}`);
      expect([403, 404], `GET ${path} answered ${r.status()}`).toContain(r.status());
    }
    // the settings the Admin reads carry no markup, payment-terms or margin field
    const settings = await apiGet<Record<string, unknown>>(page, '/settings');
    for (const k of ['defaultMarginPct', 'minMarginPct', 'paymentTermsEnabled', 'approvalMarkupPolicy', 'fxMaxAgeDays', 'volumetricDivisor']) expect(settings, k).not.toHaveProperty(k);
    expect(settings).toHaveProperty('managersEnabled');
  });
});

test.describe('the Admin: the audit log', () => {
  test('shows security and set-up events only, never an RFQ or a policy change; the Owner\'s shows the business events', async ({ page, browser }, info) => {
    await system(browser, info, { sendHourlyCap: 200 });   // a set-up event the log must show
    const read = async (p: typeof page) => {
      const log = await apiGet<Array<{ action: string }> | { items?: Array<{ action: string }> }>(p, '/audit');
      return (Array.isArray(log) ? log : (log.items ?? [])).map((r) => r.action);
    };
    const mine = await read(page);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.some((a) => a === 'settings.system_changed')).toBe(true);
    for (const a of mine) expect(auditAreaOf(a), `${a} in the Admin's log`).toBe('security');
    expect(mine.some((a) => a.startsWith('rfq.') || a === 'settings.policy_changed')).toBe(false);
    const owner = await asPerson(browser, 'owner', info);
    const theirs = await read(owner.page);
    for (const a of theirs) expect(auditAreaOf(a), `${a} in the Owner's log`).toBe('business');
    expect(theirs.some((a) => a.startsWith('rfq.'))).toBe(true);
    expect(theirs.some((a) => a === 'settings.system_changed' || a.startsWith('auth.') || a.startsWith('mailbox.'))).toBe(false);
    await owner.ctx.close();
    await page.goto('/audit');
    await expect(page.getByTestId('audit-table')).toBeVisible();
  });
});
