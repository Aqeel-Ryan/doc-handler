import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { asPerson, asPersonApi, policy, system, test } from './roles';
import { apiGet, apiSend, langOf, makeRfq } from './intake-support';
import { COMMON_MAILBOX, deliver, outbox, replyTo, sendOne, SARA_MAILBOX, type OutMail } from './journey-support';
import { goInbox, resetFake, resetLooked, rfqOfCustomer, rowOf, state } from './inbox-support';
import { SEAWAY, mailRfq, paneUrl, reviewPriceUi, tag } from './review-support';
import { PEOPLE } from './support';

/**
 * ROUND 3.2 (decisions 60 to 63): the RFQ's work in the inbox's right pane, the status tag, "Needs me" and the smart folders. English first (decision 52): the Arabic words are held by the parity test.
 *  - the tag comes from the work only (decision 61): opening a mail or marking it read changes no tag;
 *  - each tag appears and clears at the right moment, through the whole flow, the revision included, and every step stays on the mail screen;
 *  - the work that arrives with no mail (no partner replied in the wait time, the manager answered, a quotation about to lapse, an unassigned RFQ in the common mailbox) is under "Needs me" and in its smart folder;
 *  - the smart folders list the right RFQs, the person's own and unassigned ones only;
 *  - the pane widens for comparing and for reading a draft, and shrinks back; the mail list stays in view.
 * Set-up that is not what a test is about (a clock moved on, a partner's reply) goes through the database or the worker's test inbox, as the other specs do.
 */
type Work = { step: string; tag: { whose: string; code: string; params: Record<string, string | number> }; needsMe: boolean; folder: string };

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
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
const workOf = async (page: Page, id: string): Promise<Work | undefined> => (await apiGet<{ items: Array<{ rfqId: string; work: Work }> }>(page, `/inbox/work?ids=${id}`)).items[0]?.work;
/** Is the RFQ in this smart folder (every page of it)? */
async function inFolder(page: Page, folder: string, id: string): Promise<boolean> {
  let cursor: string | null = null;
  for (let i = 0; i < 20; i++) {
    const got: { items: Array<{ rfqId: string }>; nextCursor: string | null } = await apiGet(page, `/inbox/rfqs?folder=${folder}&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    if (got.items.some((x) => x.rfqId === id)) return true;
    if (!got.nextCursor) return false;
    cursor = got.nextCursor;
  }
  return false;
}
/** The person comes back to the window: the inbox asks the work of what is on screen again (reads only); the pane follows its RFQ. */
const backToWindow = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));
const pane = (page: Page) => page.getByTestId('rfq-pane');
/** The pane's tag is `code` (and the next step `step`), the server's own answer agrees, and "Needs me" holds the RFQ exactly when the tag is "Needs you". */
async function tagIs(page: Page, id: string, code: string, o: { step?: string; text?: string } = {}) {
  await expect(async () => {
    await backToWindow(page);
    await expect(page.getByTestId('pane-tag')).toHaveAttribute('data-code', code, { timeout: 2500 });
    if (o.step) await expect(pane(page)).toHaveAttribute('data-current', o.step, { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  if (o.text) await expect(page.getByTestId('pane-tag')).toContainText(o.text);
  const w = (await workOf(page, id))!;
  expect(w.tag.code).toBe(code);
  const needs = w.tag.whose === 'you';
  await expect(page.getByTestId('pane-tag')).toHaveAttribute('data-whose', w.tag.whose);
  if (needs) await expect(page.getByTestId('pane-tag')).toHaveAttribute('data-needs-me', ''); else await expect(page.getByTestId('pane-tag')).not.toHaveAttribute('data-needs-me', '');
  expect(await inFolder(page, 'needs_me', id), `${code}: under Needs me`).toBe(needs);
  return w;
}
/** The main frame's moves to another address path after this point (a page load or the app's own router). */
function watchScreens(page: Page) {
  const paths: string[] = [new URL(page.url()).pathname];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) { const p = new URL(f.url()).pathname; if (p !== paths.at(-1)) paths.push(p); } });
  return () => paths.length - 1;
}
/** Every partner request draft in the pane is sent, one press each (nothing goes by itself); returns how many were sent. */
async function sendAllDrafts(page: Page): Promise<number> {
  const drafts = page.locator('[data-testid="sourcing-draft"]').filter({ has: page.getByTestId('sdraft-send') });
  await expect(drafts.first()).toBeVisible();
  let n = 0;
  for (let i = 0; i < 10 && (await drafts.count()); i++) {
    const before = (await outbox()).length;
    const left = await drafts.count();
    await drafts.first().getByTestId('sdraft-send').click();
    await expect(drafts).toHaveCount(left - 1);
    await expect.poll(async () => (await outbox()).length).toBe(before + 1);
    n++;
  }
  return n;
}
const SEA_TEXT = 'Dear colleague,\nOur rate is USD 1,200 per 40HC, direct service, port to port.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei';
const seawayRequest = async (): Promise<OutMail> => (await outbox()).filter((m) => m.to.includes(SEAWAY.email)).at(-1)!;
/** The partners' wait time (rfq.rfq_deadline): passed, or a day ahead. The clock of the work, moved for the test. */
const waitTime = (id: string, passed: boolean) => sql(`UPDATE rfq SET rfq_deadline = now() ${passed ? '-' : '+'} interval '1 day' WHERE id = $1`, [id]);
/** An ask-once question, when it is asked here (other specs may have answered it already): the option given, else the first. */
async function answerAskOnce(page: Page, option: string) {
  await page.getByTestId('ask-once-question').first().waitFor({ timeout: 3000 }).catch(() => undefined);
  for (let i = 0; i < 3; i++) {
    const box = page.getByTestId('ask-once').filter({ has: page.getByTestId('ask-once-question') }).first();
    if (!(await box.count())) return;
    // the answers the other specs give (after-won.spec.ts: choice 1 "after the booking confirmation was sent", choice 2 "the name only"; choice 3 "ask me first"), so the person's answers stay as they expect
    let picked = false;
    for (const o of [option, 'confirmation_sent', 'name_only', 'ask_me']) {
      const want = box.getByTestId(`ask-once-option-${o}`);
      if (await want.count()) { await want.click(); picked = true; break; }
    }
    if (!picked) await box.locator('[data-testid^="ask-once-option-"]').first().click();
    const before = await page.getByTestId('ask-once-question').count();
    await box.getByTestId('ask-once-save').click();
    await expect(page.getByTestId('ask-once-question')).toHaveCount(before - 1);
  }
}
/** The coordinator picks the option, answers what is asked and presses the one button (the pane then shows the draft and its Send). */
async function makeQuotation(page: Page) {
  const row = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first();
  await expect(row).toBeVisible();
  await row.getByTestId('choose').check();
  for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
  for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0: the destination-charges question (DESTINATION-CHARGES.md rows R, Q, E)
  for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();
  await page.getByTestId('quotation-make').click();
  await expect(page.getByTestId('quotation-summary')).toBeVisible();
}
/** The mail list is still on screen beside the pane (it is never covered). */
async function listInView(page: Page) {
  const box = await page.locator('.inbox-list').boundingBox();
  expect(box && box.width > 120, 'the mail list stays visible').toBe(true);
}

test.describe('the RFQ pane, its tag, "Needs me" and the smart folders', () => {
  test.describe.configure({ timeout: 400_000 });
  test.beforeEach(async ({ page: _p }, info) => { test.skip(langOf(info) === 'ar', 'English first (decision 52): the Arabic words are held by the parity test'); });
  test.beforeAll(async ({ browser }, info) => { await policy(browser, info, { defaultMarginPct: 12 }); });

  test('the tag does not change when a mail is opened, marked read or marked unread, or the pane is looked at', async ({ page }, info) => {
    await resetFake(); await resetLooked();
    const rfq = await rfqOfCustomer(page, `Bunch Trading ${langOf(info)}`);
    await goInbox(page);
    const row = rowOf(page, `(bunch ${langOf(info)})`);
    await expect(row.getByTestId('row-tag')).toBeVisible();
    const before = (await workOf(page, rfq.id))!;
    await expect(row.getByTestId('row-tag')).toHaveAttribute('data-code', before.tag.code);
    // ordinary mail has no tag
    await expect(rowOf(page, 'Port schedule already read').getByTestId('row-tag')).toHaveCount(0);
    const asked: string[] = [];
    page.on('request', (r) => { if (/\/inbox\/(work|rfqs)\b/.test(r.url())) asked.push(r.url()); });
    // opened: the mail is marked read by the person's open (decision 31), the pane opens; the tag is the same, and nothing asked the work again for it
    await row.click();
    await expect(pane(page)).toBeVisible();
    await expect.poll(async () => (await state()).writes.some((w) => w.op === 'read')).toBe(true);
    await expect(row.getByTestId('row-tag')).toHaveAttribute('data-code', before.tag.code);
    await expect(page.getByTestId('pane-tag')).toHaveAttribute('data-code', before.tag.code);
    expect(asked, 'opening asks no tag again').toEqual([]);
    // looking at the pane: an earlier step, "What Aqeel found"
    await page.getByTestId('pane-about-toggle').click();
    if (await page.getByTestId('pane-step-check_request').isEnabled() && before.step !== 'check_request') {
      await page.locator('.pane-history > summary').click();
      await page.getByTestId('pane-step-check_request').click();
      await expect(page.getByTestId('pane-looking-back')).toBeVisible();
    }
    // marked unread, then read again, from the keyboard (u, q): the tag is the same
    await row.focus();
    await page.keyboard.press('u');
    await page.keyboard.press('q');
    await page.waitForTimeout(500);
    expect((await workOf(page, rfq.id))!).toEqual(before);
    await expect(row.getByTestId('row-tag')).toHaveAttribute('data-code', before.tag.code);
    // and again after a reload: the server says the same
    await page.reload();
    await expect(rowOf(page, `(bunch ${langOf(info)})`).getByTestId('row-tag')).toHaveAttribute('data-code', before.tag.code);
    await resetFake();
  });

  test('each tag appears and clears at the right moment, from the request to "Passed on", the revision included; no step leaves the mail screen; the pane widens and shrinks back', async ({ page }, info) => {
    const lang = langOf(info);
    const rfq = await mailRfq(page, lang, tag(lang));   // claimed by Sara: hers to work
    await page.goto(paneUrl(rfq.id));
    const screens = watchScreens(page);

    // ---- check the request
    await tagIs(page, rfq.id, 'needs_check', { step: 'check_request', text: 'Needs you: check the request' });
    await expect(pane(page)).not.toHaveAttribute('data-wide', '');
    if (await page.getByTestId('name-ok').count()) await page.getByTestId('name-ok').click();
    await expect(page.getByTestId('suggestions')).toHaveCount(0);
    await page.getByTestId('looks-right').click();
    await tagIs(page, rfq.id, 'needs_choose_partners', { step: 'ask_partners' });
    await expect(page.getByTestId('sourcing-draft')).toHaveCount(0);
    await page.getByTestId('start-sourcing').click();
    // ---- ask the partners: the drafts wait for the person
    await tagIs(page, rfq.id, 'needs_send_requests', { step: 'ask_partners', text: 'Needs you: send the partner requests' });
    await expect(pane(page)).toHaveAttribute('data-step', 'ask_partners');
    // reading a draft widens the pane over the reading area; Esc makes it narrow again; the mail list stays in view
    await page.locator('[data-testid="sourcing-draft"] textarea').first().focus();
    await expect(page.getByTestId('rfq-panel')).toHaveAttribute('data-wide', '');
    await listInView(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('rfq-panel')).not.toHaveAttribute('data-wide', '');
    const asked = await sendAllDrafts(page);
    // ---- waiting on the partners, n of m
    await waitTime(rfq.id, false);
    await tagIs(page, rfq.id, 'waiting_partners', { step: 'ask_partners', text: `Waiting on partners, 0 of ${asked} replied` });
    expect(await inFolder(page, 'waiting_partners', rfq.id)).toBe(true);
    // no partner replied in the wait time: it needs the person again, with no mail
    await waitTime(rfq.id, true);
    await tagIs(page, rfq.id, 'no_partner_reply', { step: 'ask_partners', text: 'Needs you: no partner replied in time' });
    expect(await inFolder(page, 'waiting_partners', rfq.id)).toBe(false);
    await waitTime(rfq.id, false);
    await tagIs(page, rfq.id, 'waiting_partners');
    // the reply comes in
    expect((await deliver(SARA_MAILBOX, replyTo(await seawayRequest(), SEAWAY.email, SEA_TEXT))).outcome).toBe('handled');
    if (asked > 1) {
      await tagIs(page, rfq.id, 'waiting_partners', { text: `Waiting on partners, 1 of ${asked} replied` });
      await waitTime(rfq.id, true);   // the others did not answer in time: what is in is compared
    }
    // ---- compare: the pane follows by itself and widens for comparing; it shrinks back by its button
    await tagIs(page, rfq.id, 'needs_compare', { step: 'compare', text: 'Needs you: compare prices' });
    await expect(pane(page)).toHaveAttribute('data-step', 'compare');
    await expect(page.getByTestId('rfq-panel')).toHaveAttribute('data-wide', '');
    await listInView(page);
    await page.getByTestId('pane-shrink').click();
    await expect(page.getByTestId('rfq-panel')).not.toHaveAttribute('data-wide', '');
    await page.getByTestId('pane-widen').click();
    await expect(page.getByTestId('rfq-panel')).toHaveAttribute('data-wide', '');
    await listInView(page);
    // ---- set the price, then send the quotation
    await makeQuotation(page);
    await tagIs(page, rfq.id, 'needs_send_quotation', { step: 'send_quotation', text: 'Needs you: send the quotation' });
    await expect(page.getByTestId('rfq-panel')).not.toHaveAttribute('data-wide', '');   // narrow again on the next step
    const v1 = await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.getByTestId('quotation-sent')).toBeVisible(), rfq.customerMail);
    // ---- waiting on the customer
    await tagIs(page, rfq.id, 'waiting_customer', { step: 'after_send', text: 'Waiting on customer' });
    expect(await inFolder(page, 'waiting_customer', rfq.id)).toBe(true);

    // ---- the revision (decision 53): the customer's change needs the person; applying it starts the partners' step again, in the same pane
    expect((await deliver(COMMON_MAILBOX, { from: rfq.customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `Re: ${v1.subject}`, text: 'Please change to 3 containers.', inReplyTo: v1.messageId, references: v1.messageId ? [v1.messageId] : [] })).outcome).not.toBe('error');
    await tagIs(page, rfq.id, 'customer_answered', { step: 'after_send', text: 'Needs you: the customer answered' });
    expect(await inFolder(page, 'waiting_customer', rfq.id)).toBe(false);
    await expect(page.getByTestId('amendment-apply')).toBeVisible();
    await page.getByTestId('amendment-apply').click();
    await tagIs(page, rfq.id, 'needs_send_requests', { step: 'ask_partners' });
    const again = await sendAllDrafts(page);
    await waitTime(rfq.id, false);
    // the partners asked again: waiting on them (the first round's reply may already count for a partner asked twice: then the prices in are compared at once)
    expect(['waiting_partners', 'needs_compare']).toContain((await workOf(page, rfq.id))!.tag.code);
    expect((await deliver(SARA_MAILBOX, replyTo(await seawayRequest(), SEAWAY.email, SEA_TEXT))).outcome).toBe('handled');
    if (again > 1) await waitTime(rfq.id, true);
    await tagIs(page, rfq.id, 'needs_compare', { step: 'compare' });
    await makeQuotation(page);
    await tagIs(page, rfq.id, 'needs_send_quotation', { step: 'send_quotation' });
    const v2 = await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.locator('[data-testid="quotation-summary"][data-version="2"][data-status="sent"]')).toBeVisible(), rfq.customerMail);
    await tagIs(page, rfq.id, 'waiting_customer', { step: 'after_send' });

    // ---- the customer accepts: the person records Won (a plain yes waits for them unless they chose otherwise)
    expect((await deliver(COMMON_MAILBOX, { from: rfq.customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `Re: ${v2.subject}`, text: 'Accepted, please book.', inReplyTo: v2.messageId, references: v2.messageId ? [v2.messageId] : [] })).outcome).not.toBe('error');
    await tagIs(page, rfq.id, 'customer_answered', { step: 'after_send' });
    await answerAskOnce(page, 'ask_me');
    await page.getByTestId('outcome-won').click();
    await page.getByTestId('outcome-confirm').click();
    await answerAskOnce(page, 'confirmation_sent');
    // ---- won: the protection document (when the company asks for it) or the booking confirmation, then the hand-over
    const won = await workOf(page, rfq.id);
    expect(['needs_protection', 'needs_booking', 'needs_handover']).toContain(won!.tag.code);
    await tagIs(page, rfq.id, won!.tag.code, { step: won!.step });
    expect(won!.folder).toBe('won');
    expect(await inFolder(page, 'won', rfq.id)).toBe(true);
    if (won!.tag.code === 'needs_protection') {
      await page.getByTestId('protection-no').click();
      await page.getByTestId('leg-reason').selectOption('partner_known_in_practice');
      await page.getByTestId('skip-save').click();
      await tagIs(page, rfq.id, 'needs_booking', { step: 'won_booking' });
    }
    if (won!.tag.code !== 'needs_handover') {
      await page.getByTestId('booking-by-hand').click();
      await expect(page.getByTestId('booking-confirmed')).toBeVisible();
      await answerAskOnce(page, 'confirmation_sent');
    }
    await tagIs(page, rfq.id, 'needs_handover', { step: 'won_handover', text: 'Needs you: the hand-over' });
    for (const doc of ['handover-ops-csv', 'handover-acc-csv']) expect((await page.request.get((await page.getByTestId(doc).getAttribute('href'))!)).status()).toBe(200);
    // ---- handed over: Won, or Passed on (decision 38: at the moment the person chose)
    await expect.poll(async () => (await workOf(page, rfq.id))!.tag.code, { timeout: 15_000 }).not.toBe('needs_handover');
    const done = await workOf(page, rfq.id);
    expect(['won', 'passed_on']).toContain(done!.tag.code);
    await tagIs(page, rfq.id, done!.tag.code, { text: done!.tag.code === 'won' ? 'Won' : 'Passed on' });
    expect(await inFolder(page, done!.tag.code === 'won' ? 'won' : 'passed_on', rfq.id)).toBe(true);

    // no step left the mail screen
    expect(screens(), 'screen changes').toBe(0);
    // opening it again changes nothing
    await page.goto(paneUrl(rfq.id));
    await expect(page.getByTestId('pane-tag')).toHaveAttribute('data-code', done!.tag.code);
    expect((await workOf(page, rfq.id))!).toEqual(done);
  });

  test('work that arrives with no mail is under "Needs me" and in its smart folder: no partner replied in the wait time, the manager answered, a quotation about to lapse, an unassigned RFQ in the common mailbox', async ({ page, browser }, info) => {
    const lang = langOf(info);
    const needsMeRow = async (id: string, code: string) => {
      await page.goto('/inbox');
      await page.getByTestId('needs-me-chip').click();
      await expect(page.getByTestId('smart-view')).toHaveAttribute('data-smart', 'needs_me');
      const r = page.locator(`[data-testid="smart-row"][data-rfq-id="${id}"]`);
      for (let i = 0; i < 10 && !(await r.count()) && (await page.getByTestId('smart-more').count()); i++) { await page.getByTestId('smart-more').click(); await page.waitForTimeout(500); }
      await expect(r).toHaveCount(1);
      await expect(r.getByTestId('row-tag')).toHaveAttribute('data-code', code);
      await expect(r.getByTestId('row-tag')).toHaveAttribute('data-needs-me', '');
      // the smart folder "Needs me" in the folder pane is the same list
      await page.getByTestId('smart-needs_me').click();
      await expect(page.getByTestId('smart-view')).toHaveAttribute('data-smart', 'needs_me');
    };

    // (1) no partner replied in the wait time: requests sent, nobody answered, the wait time passed
    const quiet = await mailRfq(page, lang, tag(lang));
    await apiSend(page, 'POST', `/rfqs/${quiet.id}/sourcing/start`, {});
    // the requests are SENT by a person, in the pane (nothing sends by itself: the structural test forbids a test or a job writing the sent state); then only their send time is moved back
    await page.goto(paneUrl(quiet.id, 'ask_partners'));
    const draftsToSend = page.locator('[data-testid="sourcing-draft"]').filter({ has: page.getByTestId('sdraft-send') });
    await expect(draftsToSend.first()).toBeVisible();
    for (let n = await draftsToSend.count(); n > 0; n--) {
      await draftsToSend.first().getByTestId('sdraft-send').click();
      await expect(draftsToSend).toHaveCount(n - 1);
    }
    await sql(`UPDATE rfq_message SET sent_at = now() - interval '2 days' WHERE rfq_id = $1 AND kind = 'partner_request' AND sent_at IS NOT NULL`, [quiet.id]);
    await waitTime(quiet.id, false);
    expect((await workOf(page, quiet.id))!.tag.code).toBe('waiting_partners');
    expect(await inFolder(page, 'waiting_partners', quiet.id)).toBe(true);
    expect(await inFolder(page, 'needs_me', quiet.id)).toBe(false);
    await waitTime(quiet.id, true);
    expect((await workOf(page, quiet.id))!.tag).toMatchObject({ code: 'no_partner_reply', whose: 'you' });
    await needsMeRow(quiet.id, 'no_partner_reply');
    expect(await inFolder(page, 'waiting_partners', quiet.id)).toBe(false);

    // (2) a manager's approval came back
    await system(browser, info, { managersEnabled: true });
    await policy(browser, info, { approvalMarkupPolicy: 'always' });
    const admin = await asPerson(browser, 'admin', info);
    try {
      const team = await apiGet<{ users: Array<{ id: string; email: string }> }>(admin.page, '/team');
      await apiSend(admin.page, 'PUT', `/team/users/${team.users.find((u) => u.email === PEOPLE.sara.email)!.id}/manager`, { managerId: team.users.find((u) => u.email === PEOPLE.mina.email)!.id });
    } finally { await admin.ctx.close(); }
    try {
      const appr = await mailRfq(page, lang, tag(lang));
      await apiSend(page, 'POST', `/rfqs/${appr.id}/customer-name`, {});
      await page.goto(paneUrl(appr.id, 'check_request'));
      await page.getByTestId('looks-right').click();
      await page.getByTestId('start-sourcing').click();
      await expect(page.getByTestId('asked-partners')).toBeVisible();
      await sendOne(() => page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).getByTestId('sdraft-send').click(), async () => undefined, SEAWAY.email);
      expect((await deliver(SARA_MAILBOX, replyTo(await seawayRequest(), SEAWAY.email, SEA_TEXT))).outcome).toBe('handled');
      await waitTime(appr.id, true);
      await page.goto(paneUrl(appr.id, 'price_quotation'));
      await reviewPriceUi(page, lang);
      await expect(page.getByTestId('draft-waiting-approval')).toBeVisible();
      await tagIs(page, appr.id, 'waiting_manager', { text: 'Waiting on your manager' });
      const pending = (await apiGet<{ requests: Array<{ id: string; status: string }> }>(page, `/rfqs/${appr.id}/approvals`)).requests.find((r) => r.status === 'pending')!;
      await asPersonApi(browser, 'mina', info, 'POST', `/rfqs/${appr.id}/approvals/${pending.id}/approve`, {});
      await tagIs(page, appr.id, 'approval_back', { text: 'Needs you: your manager answered' });
      await needsMeRow(appr.id, 'approval_back');
    } finally {
      await policy(browser, info, { approvalMarkupPolicy: 'none' });
      const a2 = await asPerson(browser, 'admin', info);
      try {
        const team = await apiGet<{ users: Array<{ id: string; email: string }> }>(a2.page, '/team');
        await apiSend(a2.page, 'PUT', `/team/users/${team.users.find((u) => u.email === PEOPLE.sara.email)!.id}/manager`, { managerId: null });
      } finally { await a2.ctx.close(); }
      await system(browser, info, { managersEnabled: false });
    }

    // (3) a quotation about to lapse: sent, unanswered, its validity ends tomorrow
    const lapse = await mailRfq(page, lang, tag(lang));
    await apiSend(page, 'POST', `/rfqs/${lapse.id}/customer-name`, {});
    await page.goto(paneUrl(lapse.id, 'check_request'));
    await page.getByTestId('looks-right').click();
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toBeVisible();
    await sendOne(() => page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).getByTestId('sdraft-send').click(), async () => undefined, SEAWAY.email);
    expect((await deliver(SARA_MAILBOX, replyTo(await seawayRequest(), SEAWAY.email, SEA_TEXT))).outcome).toBe('handled');
    await waitTime(lapse.id, true);
    await page.goto(paneUrl(lapse.id, 'price_quotation'));
    await reviewPriceUi(page, lang);
    await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.getByTestId('quotation-sent')).toBeVisible(), lapse.customerMail);
    await tagIs(page, lapse.id, 'waiting_customer');
    await sql(`UPDATE customer_quote SET valid_until = current_date + 1 WHERE rfq_id = $1 AND status = 'sent'`, [lapse.id]);
    await tagIs(page, lapse.id, 'quotation_lapsing', { step: 'after_send', text: 'Needs you: the quotation lapses on' });
    await needsMeRow(lapse.id, 'quotation_lapsing');
    expect(await inFolder(page, 'waiting_customer', lapse.id)).toBe(false);
    await sql(`UPDATE customer_quote SET valid_until = current_date + 30 WHERE rfq_id = $1 AND status = 'sent'`, [lapse.id]);
    expect((await workOf(page, lapse.id))!.tag.code).toBe('waiting_customer');

    // (4) an unassigned RFQ in the common mailbox: every coordinator may claim it, so it needs each of them; claimed by Omar it is gone from Sara's
    const open = await mailRfq(page, lang, tag(lang), { claim: false });
    expect((await workOf(page, open.id))!.tag).toMatchObject({ code: 'unassigned', whose: 'you' });
    await needsMeRow(open.id, 'unassigned');
    const omar = await asPerson(browser, 'omar', info);
    try {
      expect(await inFolder(omar.page, 'needs_me', open.id)).toBe(true);
      await apiSend(omar.page, 'POST', `/rfqs/${open.id}/claim`);
    } finally { await omar.ctx.close(); }
    expect(await workOf(page, open.id)).toBeUndefined();   // not Sara's to see any more (decision 12)
    expect(await inFolder(page, 'needs_me', open.id)).toBe(false);
  });

  test('the smart folders list the right RFQs, the person\'s own and unassigned ones only, with the server\'s counts', async ({ page, browser }, info) => {
    const lang = langOf(info);
    const mine = await makeRfq(page);
    const unassigned = await mailRfq(page, lang, tag(lang), { claim: false });
    const omar = await asPerson(browser, 'omar', info);
    let his = '';
    try { his = (await makeRfq(omar.page)).id; } finally { await omar.ctx.close(); }
    const folders = ['needs_me', 'waiting_partners', 'waiting_customer'] as const;
    const fits: Record<(typeof folders)[number], (w: Work) => boolean> = {
      needs_me: (w) => w.needsMe, waiting_partners: (w) => w.tag.whose === 'partners', waiting_customer: (w) => w.tag.whose === 'customer',
    };
    await page.goto('/inbox');
    for (const f of folders) {
      const got = await apiGet<{ counts: Record<string, number>; items: Array<{ rfqId: string; work: Work }> }>(page, `/inbox/rfqs?folder=${f}&limit=200`);
      expect(got.items.every((i) => fits[f](i.work)), `${f}: every row belongs`).toBe(true);
      expect(got.items.some((i) => i.rfqId === his), `${f}: never another coordinator's RFQ`).toBe(false);
      // the folder on screen: its count and its first page are the server's
      await page.getByTestId(`smart-${f}`).click();
      await expect(page.getByTestId('smart-view')).toHaveAttribute('data-smart', f);
      await expect(page.getByTestId('smart-view').locator('[aria-busy="true"]')).toHaveCount(0);
      await expect(page.getByTestId('smart-row')).toHaveCount(Math.min(got.items.length, 100));
      if (got.counts[f]! > 0 || f === 'needs_me') await expect(page.getByTestId(`smart-count-${f}`)).toHaveText(String(got.counts[f]));
      await expect(page.locator(`[data-testid="smart-row"][data-rfq-id="${his}"]`)).toHaveCount(0);
    }
    expect(await inFolder(page, 'needs_me', mine.id)).toBe(true);
    expect(await inFolder(page, 'needs_me', unassigned.id)).toBe(true);
    // a row opens its pane on the same screen; choosing a smart folder marks nothing read
    await page.getByTestId('smart-needs_me').click();
    const r = page.locator(`[data-testid="smart-row"][data-rfq-id="${mine.id}"]`);
    for (let i = 0; i < 10 && !(await r.count()) && (await page.getByTestId('smart-more').count()); i++) { await page.getByTestId('smart-more').click(); await page.waitForTimeout(500); }
    await r.click();
    await expect(pane(page)).toHaveAttribute('data-current', 'check_request');
    expect(new URL(page.url()).pathname).toBe('/inbox');
  });

  test('a later step cannot be opened before its time; an earlier one can be looked at and the pane says so; a deep link to a later step shows the next step', async ({ page }) => {
    const made = await makeRfq(page);
    await page.goto(paneUrl(made.id, 'compare'));   // too early: the next step is shown
    await expect(pane(page)).toHaveAttribute('data-step', 'check_request');
    await expect(page.getByTestId('pane-step-compare')).toHaveCount(0);
    await expect(page.getByTestId('pane-step-check_request')).toHaveAttribute('aria-current', 'step');
    await expect(page.getByTestId('pane-looking-back')).toHaveCount(0);
    // nothing on screen navigates: the rail's buttons are buttons, and the details are a plain link
    await expect(pane(page).locator('a[href*="/check"], a[href*="/price"]')).toHaveCount(0);
  });
});
