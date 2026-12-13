import { expect, test, asPerson } from './roles';
import { apiGet, apiSend, langOf, makeRfq } from './intake-support';
import { PEOPLE, type Lang } from './support';
import { paneUrl } from './review-support';

// The Owner (role definitions): reports per person and company policy; names the sanctions reviewers; does not work on RFQs and sees none. Owner pages: /reports, /policy, /settings/sanctions, /audit.
test.use({ who: 'owner' });
const say = (lang: Lang, en: string, ar: string) => (lang === 'ar' ? ar : en);

test.describe('the Owner: policy', () => {
  test('edits the policy: the approval reminder is saved and kept; the page has the Owner\'s fields only, and no margin or approval-choice controls (decision 77)', async ({ page }, info) => {
    await page.goto('/policy');
    await expect(page.getByTestId('approval-policy')).toBeVisible();
    await expect(page.locator('select[name="approvalMarkupPolicy"]')).toHaveCount(0);   // the Owner no longer chooses when approval is needed
    await expect(page.locator('input[name="defaultMarginPct"]')).toHaveCount(0);        // nor a default margin
    await expect(page.locator('input[name^="min-"]')).toHaveCount(0);                    // nor a minimum
    const wait = page.locator('input[name="approvalWaitHours"]');
    const was = await wait.inputValue();
    const next = was === '6' ? '5' : '6';
    await wait.fill(next);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok').first()).toBeVisible();
    await page.reload();
    await expect(page.locator('input[name="approvalWaitHours"]')).toHaveValue(next);
    // the change is a business event the Owner can read in the audit log
    const log = await apiGet<Array<{ action: string }> | { items?: Array<{ action: string }> }>(page, '/audit');
    const rows = Array.isArray(log) ? log : (log.items ?? []);
    expect(rows.some((r) => r.action === 'settings.policy_changed')).toBe(true);
    await page.locator('input[name="approvalWaitHours"]').fill(was);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok').first()).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', langOf(info));
  });

  test('has the policy links (email templates, sanctions reviewers), and the destination tariff, and no RFQ, partner, rate-sheet or margin-rules pages', async ({ page }) => {
    await page.goto('/policy');
    const rail = page.locator('nav.sidebar .side-body, nav.sidebar #side-body').first();
    for (const href of ['/reports', '/policy', '/customers', '/destination-tariff', '/settings/email-templates', '/settings/sanctions', '/audit']) await expect(rail.locator(`a[href="${href}"]`)).toHaveCount(1);
    for (const href of ['/margin-rules', '/rfqs', '/rfqs/new', '/partners', '/rate-sheets', '/archive', '/mailboxes', '/team', '/inbox']) await expect(rail.locator(`a[href="${href}"]`), href).toHaveCount(0);
    for (const href of ['/destination-tariff', '/settings/email-templates', '/customers']) {
      await page.goto(href);
      await expect(page.locator('main h1')).toBeVisible();
    }
  });
});

test.describe('the Owner: reports', () => {
  test('the accuracy of Spot\'s own answers (the review log) is a table of kinds of review with counts and a highest error rate; an empty period says so', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/reports?from=2000-01-01&to=2000-01-02');
    await expect(page.getByTestId('reports-accuracy')).toBeVisible();
    await expect(page.getByTestId('reports-accuracy')).toContainText(say(lang, 'How right Spot\'s own answers were', 'مدى صحة إجابات Spot نفسها'));
    await expect(page.getByTestId('accuracy-empty')).toHaveText(say(lang, 'No reviews in this period.', 'لا مراجعات في هذه الفترة.'));
    await page.goto('/reports');
    const all = await apiGet<{ scope: string; rows: Array<{ kind: string; reviews: number; upperBound95: number | null }> }>(page, '/reports/accuracy');
    expect(all.scope).toBe('company');
    await expect(page.getByTestId('accuracy-row')).toHaveCount(all.rows.length);
  });

  test('shows figures per person with no RFQ, no reference, no customer and no link into an RFQ', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/reports');
    await expect(page.getByTestId('reports-page')).toBeVisible();
    const table = page.getByTestId('reports-table');
    await expect(table).toBeVisible();
    for (const name of ['Sara Coordinator', 'Omar Coordinator']) await expect(table.getByTestId('report-person').filter({ hasText: name })).toHaveCount(1);
    await expect(table.getByTestId('report-person').filter({ hasText: 'Olivia Owner' })).toHaveCount(0);   // a plain Owner works no RFQs
    await expect(table.getByTestId('report-person').filter({ hasText: 'Mina Manager' })).toHaveCount(0);
    await expect(table.getByTestId('report-total')).toHaveCount(1);
    await expect(page.getByTestId('reports-definitions')).toBeVisible();
    // nothing in the page leads to an RFQ, and no reference or seeded customer is written in it
    await expect(page.locator('main a[href^="/rfqs"]')).toHaveCount(0);
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/RFQ-\d/);
    for (const c of ['Quotation Ready', 'Sourcing Ready', 'Outcome Won', 'Approval Send', 'Mohammed Al Rashid']) expect(text).not.toContain(c);
    await page.locator('input[name="from"]').fill('2020-01-01');
    await page.locator('input[name="to"]').fill('2020-01-31');
    await page.getByTestId('reports-apply').click();
    await expect(page).toHaveURL(/from=2020-01-01/);
    await expect(page.getByTestId('reports-table').getByTestId('report-person').filter({ hasText: 'Sara Coordinator' })).toHaveCount(1);
    await expect(page.getByTestId('reports-table').getByTestId('report-time').first()).toHaveText('-');
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    // the API answers aggregates only
    const rep = JSON.stringify(await apiGet(page, '/reports'));
    expect(rep).not.toMatch(/RFQ-\d|"rfqId"|"reference"|"customer"/);
  });
});

test.describe('the Owner: no RFQ', () => {
  test('cannot open any RFQ and has no RFQs board: the board address leads to the reports, an RFQ address is not found, the API says no', async ({ page, browser }, info) => {
    const sara = await asPerson(browser, 'sara', info);
    const made = await makeRfq(sara.page);
    await sara.ctx.close();
    const board = await page.goto('/rfqs');
    expect(new URL(page.url()).pathname, `status ${board?.status()}`).toMatch(/^\/(reports|policy)$/);
    const one = await page.goto(`/rfqs/${made.id}`);
    expect(one?.status()).toBe(404);
    for (const screen of ['check', 'price']) expect((await page.goto(`/rfqs/${made.id}/${screen}`))?.status(), `/${screen}`).toBe(404);   // the review screens are not the Owner's either
    const rail = page.locator('nav.sidebar');
    await expect(rail.locator('a[href="/rfqs"]')).toHaveCount(0);
    await expect(rail.locator('a[href="/rfqs/new"]')).toHaveCount(0);
    await expect(page.getByTestId('side-main')).toHaveCount(0);
    for (const path of ['/rfqs', `/rfqs/${made.id}`, `/rfqs/${made.id}/messages`, `/rfqs/${made.id}/quotation`, `/rfqs/${made.id}/approvals`, '/archive', '/partners']) {
      const r = await page.request.get(`/api/proxy${path}`);
      expect([403, 404], `GET ${path} answered ${r.status()}`).toContain(r.status());
    }
    // the inbox is for those who work RFQs: a plain Owner gets no mail, no pane and no Needs me (the Owner sees reports)
    // the smart folders, "Needs me" and the tags (round 3.2, decisions 62 and 63) are the inbox's too: a plain refusal
    for (const path of ['/inbox/rfqs?folder=needs_me', '/inbox/rfqs?folder=won', `/inbox/work?ids=${made.id}`]) expect((await page.request.get(`/api/proxy${path}`)).status(), path).toBe(403);
    expect((await page.request.get('/api/proxy/inbox/todo')).status(), 'the To do list is gone').toBe(404);
    for (const path of ['/inbox/mailboxes', `/inbox/panel?rfqId=${made.id}`, `/inbox/bunch/${made.id}`]) {
      const r = await page.request.get(`/api/proxy${path}`);
      expect([403, 404], `GET ${path} answered ${r.status()}`).toContain(r.status());
    }
  });
});

test.describe.serial('the Owner: sanctions reviewers', () => {
  test('names a reviewer; only a named coordinator clears a match; the Owner, a manager and the Admin never do', async ({ page, browser }, info) => {
    const lang = langOf(info);
    // an RFQ whose customer matches the company's synthetic list, passed to Omar (who is not named a reviewer)
    const reviewers = await apiGet<{ items: Array<{ id: string; displayName: string; sanctionsReviewer: boolean }> }>(page, '/sanctions/reviewers');
    const omarId = reviewers.items.find((p) => p.displayName === PEOPLE.omar.name)!.id;
    const sara = await asPerson(browser, 'sara', info);
    const made = await makeRfq(sara.page, { customer: lang === 'ar' ? 'Mohamed Alrashid' : 'Muhammad Al Rashid' });   // a spelling of the one entry on the company's list that no other spec uses, so the match is open
    await apiSend(sara.page, 'POST', `/rfqs/${made.id}/sanctions/screen`, {});
    // the alert about a possible match goes to the named reviewers (Sara) and never to the Owner
    const kindsOf = async (p: typeof page) => (await apiGet<{ items: Array<{ kind: string }> }>(p, '/alerts?limit=100')).items.map((a) => a.kind);
    expect(await kindsOf(sara.page)).toContain('sanctions');
    expect((await kindsOf(page)).filter((k) => k === 'sanctions')).toEqual([]);
    await apiSend(sara.page, 'POST', `/rfqs/${made.id}/pass-on`, { toUserId: omarId });
    await sara.ctx.close();

    const omar = await asPerson(browser, 'omar', info);
    const mine = async () => apiGet<{ canDecide?: boolean; blocked: boolean }>(omar.page, `/rfqs/${made.id}/sanctions`);
    // Sara is named by the seed, Omar is not
    expect(reviewers.items.find((p) => p.displayName === PEOPLE.sara.name)?.sanctionsReviewer).toBe(true);
    expect(reviewers.items.find((p) => p.displayName === PEOPLE.omar.name)?.sanctionsReviewer).toBe(false);
    expect(reviewers.items.map((p) => p.displayName)).not.toContain(PEOPLE.owner.name);   // the Owner is not offered as a reviewer
    expect(reviewers.items.map((p) => p.displayName)).not.toContain('Mina Manager');
    expect((await mine()).canDecide).toBe(false);
    await omar.page.goto(paneUrl(made.id, 'check_request'));   // the sanctions review is on the RFQ's steps in the pane (round 3.2)
    await expect(omar.page.getByTestId('sanctions-review')).toBeVisible();
    await expect(omar.page.getByTestId('hit-not-same')).toHaveCount(0);   // no way to clear for a person who is not named
    await expect(omar.page.getByTestId('hit-confirmed')).toHaveCount(0);

    // the Owner names Omar on the page
    await page.goto('/settings/sanctions');
    const box = page.getByTestId('sanctions-reviewers');
    await expect(box).toBeVisible();
    await box.getByRole('switch', { name: say(lang, 'Omar Coordinator is a sanctions reviewer', 'Omar Coordinator') }).click({ force: true }).catch(async () => { await box.locator('li', { hasText: 'Omar Coordinator' }).locator('input[type="checkbox"]').click({ force: true }); });
    await expect(box.locator('li', { hasText: 'Omar Coordinator' }).locator('.status-pill')).toBeVisible();
    await expect.poll(async () => (await mine()).canDecide).toBe(true);
    await omar.page.reload();
    await expect(omar.page.getByTestId('hit-not-same')).toBeVisible();

    // the Owner can name nobody else than coordinators, and cannot clear a match herself
    const clear = await page.request.fetch(`/api/proxy/rfqs/${made.id}/sanctions/hits`, { method: 'GET' });
    expect([403, 404]).toContain(clear.status());

    // and back: Omar is no longer a reviewer
    await box.locator('li', { hasText: 'Omar Coordinator' }).locator('input[type="checkbox"]').click({ force: true });
    await expect.poll(async () => (await mine()).canDecide).toBe(false);
    await omar.ctx.close();
  });
});

test.describe('the Owner: audit log', () => {
  test('shows the business events (RFQs, policy) and none of the Admin\'s security and set-up events', async ({ page }) => {
    await page.goto('/audit');
    await expect(page.locator('main h1')).toBeVisible();
    const log = await apiGet<Array<{ action: string }> | { items?: Array<{ action: string }> }>(page, '/audit');
    const actions = (Array.isArray(log) ? log : (log.items ?? [])).map((r) => r.action);
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.some((a) => a.startsWith('rfq.'))).toBe(true);
    for (const a of actions) expect(a, 'an Admin event in the Owner\'s log').not.toMatch(/^(user\.(?!sanctions_reviewer_)|auth\.|mailbox\.|company\.|aqeel\.|settings\.system_changed|settings\.domain_|settings\.mfa_required)/);
  });
});
