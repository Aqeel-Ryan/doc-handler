import { expect, test, asPerson } from './roles';
import { apiGet, apiSend, langOf, makeRfq } from './intake-support';
import { COMMON_MAILBOX, deliver } from './journey-support';
import { ORIGIN } from './support';

// Visibility (decision 12): a coordinator sees their own RFQs and the unassigned ones; there is no "all RFQs" option for anybody; an RFQ is passed on only by the coordinator who has it; when the Admin
// deactivates a person their open RFQs go to unassigned, and nothing else releases an RFQ.
/** Is the RFQ in any of this person's smart folders (decision 63: the board's lists are the inbox's smart folders now)? Every page of each is read. */
async function inSmartFolders(page: import('@playwright/test').Page, id: string): Promise<boolean> {
  for (const f of ['needs_me', 'waiting_partners', 'waiting_customer', 'won', 'passed_on']) {
    let cursor: string | null = null;
    for (let i = 0; i < 20; i++) {
      const got: { items: Array<{ rfqId: string }>; nextCursor: string | null } = await apiGet(page, `/inbox/rfqs?folder=${f}&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      if (got.items.some((x) => x.rfqId === id)) return true;
      if (!(cursor = got.nextCursor)) break;
    }
  }
  return false;
}

const tag = () => Date.now().toString(36).slice(-6);

test.describe('who sees which RFQ', () => {
  test('Sara cannot open Omar\'s RFQ by its address, and Omar cannot open Sara\'s: the plain not-found page, never "forbidden"', async ({ browser }, info) => {
    const sara = await asPerson(browser, 'sara', info), omar = await asPerson(browser, 'omar', info);
    const hers = await makeRfq(sara.page), his = await makeRfq(omar.page);
    const r = await sara.page.goto(`/rfqs/${his.id}`);
    expect(r?.status()).toBe(404);
    await expect(sara.page.locator('.not-found')).toBeVisible();
    await expect(sara.page.locator('body')).not.toContainText(his.reference);
    await expect(sara.page.locator('body')).not.toContainText(his.customer);
    const back = await omar.page.goto(`/rfqs/${hers.id}`);
    expect(back?.status()).toBe(404);
    await expect(omar.page.locator('.not-found')).toBeVisible();
    // the pane (round 3.2: the review steps are in the inbox) shows nothing of an RFQ one may not see: a deep link opens no pane and names nothing
    for (const step of ['check_request', 'compare']) {
      await sara.page.goto(`/inbox?rfq=${his.id}&step=${step}`);
      await expect(sara.page.getByTestId('inbox')).toBeVisible();
      await sara.page.waitForTimeout(1500);
      await expect(sara.page.getByTestId('rfq-pane')).toHaveCount(0);
      await expect(sara.page.locator('body')).not.toContainText(his.reference);
      expect([204, 404], 'the panel of his RFQ').toContain((await sara.page.request.get(`/api/proxy/inbox/panel?rfqId=${his.id}`)).status());
      expect((await (await sara.page.request.get(`/api/proxy/inbox/work?ids=${his.id}`)).json()).items, 'no tag of his RFQ').toEqual([]);
    }
    // and the new routes of the screens say "not found" too (POST check-request, review-price, compare/open)
    const csrf = ((await (await sara.page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
    for (const [path, data] of [['check-request', { address: { confirm: true } }], ['review-price', { option: { id: '00000000-0000-4000-8000-000000000001' }, quotation: { validUntil: '2099-12-31', marginPct: 12, language: 'en', showRouting: false } }], ['compare/open', {}]] as const) {
      const x = await sara.page.request.fetch(`/api/proxy/rfqs/${his.id}/${path}`, { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, data: JSON.stringify(data) });
      expect([403, 404], `POST /rfqs/<Omar's>/${path} answered ${x.status()}`).toContain(x.status());
    }
    // every route that carries an RFQ id says "not found" (the walk of the API tests, here for the ones the pages use)
    for (const path of ['', '/messages', '/quotation', '/approvals', '/sanctions', '/timeline', '/compare', '/sourcing']) {
      const x = await sara.page.request.get(`/api/proxy/rfqs/${his.id}${path}`);
      expect([404], `GET /rfqs/<Omar's>${path} answered ${x.status()}`).toContain(x.status());
    }
    // her smart folders and search never list it
    expect(await inSmartFolders(sara.page, his.id)).toBe(false);
    const list = await apiGet<{ items: Array<{ id: string }> }>(sara.page, '/rfqs?tab=all');
    expect(list.items.some((i) => i.id === his.id)).toBe(false);
    expect(list.items.some((i) => i.id === hers.id)).toBe(true);
    await sara.ctx.close(); await omar.ctx.close();
  });

  test('an unassigned RFQ is visible to both coordinators, to the one who claims it only afterwards', async ({ browser }, info) => {
    const lang = langOf(info), t = tag();
    const arrived = await deliver(COMMON_MAILBOX, { from: `buyer@visibility-${t}.test`, fromName: 'Vera Buyer', to: [COMMON_MAILBOX], subject: `RFQ Shanghai to Hamad ${t}`, text: `Dear team,\nPlease quote 1 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 18 tons. FOB.\nRegards,\nVera ${lang}` });
    expect(arrived.outcome, arrived.reason).toBe('rfq');
    const sara = await asPerson(browser, 'sara', info), omar = await asPerson(browser, 'omar', info);
    const detail = await apiGet<{ rfq: { assignee: { id: string } | null } }>(sara.page, `/rfqs/${arrived.rfqId}`);
    expect(detail.rfq.assignee).toBeNull();
    for (const p of [sara.page, omar.page]) {
      expect(await inSmartFolders(p, arrived.rfqId!), 'under "Needs me": anyone may claim it').toBe(true);
      const r = await p.goto(`/rfqs/${arrived.rfqId}`);
      expect(r?.status()).toBe(200);
    }
    // Omar claims it (in its pane, round 3.2): it is his, and Sara no longer finds it
    await omar.page.goto(`/inbox?rfq=${arrived.rfqId}`);
    await omar.page.getByTestId('claim').click();
    await expect(omar.page.getByTestId('assignee-name')).toHaveText('Omar Coordinator');
    const gone = await sara.page.goto(`/rfqs/${arrived.rfqId}`);
    expect(gone?.status()).toBe(404);
    expect(await inSmartFolders(sara.page, arrived.rfqId!)).toBe(false);
    await sara.ctx.close(); await omar.ctx.close();
  });

  test('nobody has an "All" list: the smart folders are Needs me, Waiting on partners, Waiting on customer, Won and Passed on by me; "all" is refused by the API for a coordinator and a manager', async ({ browser }, info) => {
    const sara = await asPerson(browser, 'sara', info);
    await sara.page.goto('/inbox');
    await expect(sara.page.getByTestId('smart-folders').locator('button')).toHaveCount(5);   // wait for the folders (the read below does not wait: a race seen in round 4.0)
    const labels = await sara.page.getByTestId('smart-folders').locator('button').allInnerTexts();
    expect(labels).toHaveLength(5);
    for (const l of labels) expect(l.replace(/\d+/g, '').trim()).not.toMatch(/^(all|الكل|الجميع)$/i);
    expect((await sara.page.request.get('/api/proxy/inbox/rfqs?folder=all')).status(), 'no "all" smart folder').toBe(400);
    await sara.ctx.close();
    for (const who of ['sara', 'omar', 'mina'] as const) {
      const p = await asPerson(browser, who, info);
      const r = await p.page.request.get('/api/proxy/rfqs?scope=all&tab=all');
      expect(r.status(), `${who}: scope=all`).toBe(400);
      await p.ctx.close();
    }
    for (const who of ['owner', 'admin'] as const) {
      const p = await asPerson(browser, who, info);
      const r = await p.page.request.get('/api/proxy/rfqs?tab=all');
      expect([403, 404], `${who} sees no RFQ`).toContain(r.status());
      await p.ctx.close();
    }
  });

  test('passing on: only the coordinator who has the RFQ passes it on, to another coordinator; after that the RFQ is Omar\'s and only Omar can pass it on', async ({ browser }, info) => {
    const sara = await asPerson(browser, 'sara', info), omar = await asPerson(browser, 'omar', info);
    const made = await makeRfq(sara.page);
    const me = await apiGet<{ user: { id: string } }>(omar.page, '/me');
    // Omar cannot pass on or take an RFQ that is Sara's: it is not even found
    const csrf = ((await (await omar.page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
    const steal = await omar.page.request.fetch(`/api/proxy/rfqs/${made.id}/pass-on`, { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, data: JSON.stringify({ toUserId: me.user.id }) });
    expect(steal.status()).toBe(404);
    await apiSend(sara.page, 'POST', `/rfqs/${made.id}/pass-on`, { toUserId: me.user.id });
    const now = await apiGet<{ rfq: { assignee: { id: string } | null } }>(omar.page, `/rfqs/${made.id}`);
    expect(now.rfq.assignee?.id).toBe(me.user.id);
    // Sara still READS it (read only: the person who passed an RFQ on keeps read access, decision 12; the list "Passed on by me" now means decision 38, see after-won.spec.ts) and cannot pass it again
    await sara.page.goto(`/rfqs/${made.id}`);
    await expect(sara.page.getByTestId('pass-on')).toHaveCount(0);
    await expect(sara.page.getByTestId('edit-toggle')).toHaveCount(0);
    const again = await sara.page.request.fetch(`/api/proxy/rfqs/${made.id}/pass-on`, { method: 'POST', headers: { 'x-csrf-token': ((await (await sara.page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf, 'content-type': 'application/json' }, data: JSON.stringify({ toUserId: me.user.id }) });
    expect(again.status()).toBeGreaterThanOrEqual(400);
    await sara.ctx.close(); await omar.ctx.close();
  });
});

test.describe('deactivation', () => {
  test('when the Admin turns a coordinator off, their open RFQs go to unassigned (the timeline says so), others see them, and the person is signed out', async ({ browser }, info) => {
    const lang = langOf(info);
    const admin = await asPerson(browser, 'admin', info);
    const email = `leaver-${lang}-${tag()}@e2e.test`;
    const invite = await apiSend<{ token: string }>(admin.page, 'POST', '/team/invites', { email, role: 'coordinator' });
    // the new person accepts the invitation in a browser of their own and makes an RFQ
    const ctx = await browser.newContext({ baseURL: ORIGIN, locale: lang === 'ar' ? 'ar-QA' : 'en-GB' });
    await ctx.addCookies([{ name: 'lang', value: lang, url: ORIGIN }]);
    const leaver = await ctx.newPage();
    await leaver.goto(`/invite/${invite.token}`);
    await leaver.locator('input[name="name"]').fill('Leila Leaver');
    await leaver.locator('input[name="password"]').fill('e2e-leaver-password-1');
    await leaver.locator('form button[type="submit"]').click();
    await leaver.waitForURL(/\/(inbox|rfqs)/);
    const made = await makeRfq(leaver);
    expect((await apiGet<{ rfq: { assignee: { id: string } | null } }>(leaver, `/rfqs/${made.id}`)).rfq.assignee).not.toBeNull();
    const sara = await asPerson(browser, 'sara', info);
    expect((await sara.page.request.get(`/api/proxy/rfqs/${made.id}`)).status()).toBe(404);   // hers alone for now

    // the Admin turns her off
    await admin.page.goto('/team');
    const row = admin.page.getByTestId('team-table').locator('tr', { hasText: email });
    await row.locator('button.small', { hasText: /Turn off|إيقاف/ }).click();
    await expect(row.locator('.status-pill')).toContainText(/Turned off|موقوف|معطّل/);

    // the RFQ is unassigned now, visible to the other coordinators, with the event on its timeline
    await expect.poll(async () => (await sara.page.request.get(`/api/proxy/rfqs/${made.id}`)).status()).toBe(200);
    const after = await apiGet<{ rfq: { assignee: { id: string } | null }; timeline: Array<{ kind: string }> }>(sara.page, `/rfqs/${made.id}`);
    expect(after.rfq.assignee).toBeNull();
    expect(after.timeline.some((e) => /unassign|released|deactiv/i.test(e.kind))).toBe(true);
    expect(await inSmartFolders(sara.page, made.id), 'unassigned: under Sara\'s "Needs me"').toBe(true);
    // and she can no longer use the app
    expect((await leaver.request.get('/api/proxy/me')).status()).toBe(401);
    await ctx.close(); await sara.ctx.close(); await admin.ctx.close();
  });
});
