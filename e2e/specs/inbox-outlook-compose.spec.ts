import { expect, test } from './roles';
import { apiSend, langOf } from './intake-support';
import { body, draftsOf, goInbox, openRow, outbox, resetAll, saved, typeAtTop } from './compose-support';
import { mailboxIdOf, state } from './inbox-support';

// Round 3.1 (decision 59): reading and writing behave like the usual web mail, in MARSA's own look. English first (decision 52, W7). Against the fake mail provider
// (apps/api/src/modules/inbox/fake-inbox.ts): GET /__e2e/inbox/state is the provider's own record of read flags and writes; GET /__e2e/inbox/outbox every mail a draft was sent as.
//  - the draft pops out into its own window (saved first; one draft, never two); the mail opens in its own window (decision 31 as in the reading pane; pictures load as in the pane)
//  - Ctrl/Cmd+Enter presses Send (added by decision 59; Send's checks and the one-send guard still hold); Ctrl+B/I/U/K in the body
//  - To/Cc/Bcc suggest up to five addresses from GET /inbox/suggest (Up/Down/Enter/Tab/Esc), and nothing is left in the browser
//  - "Download all" for two files or more; the conversation newest on top or at the bottom (a layout choice kept in localStorage)
test.beforeEach(async ({ page: _page }, info) => { test.skip(langOf(info) === 'ar', 'English first (decision 52)'); await resetAll(); });
test.afterAll(async () => { await resetAll(); });

const PLAIN = 'Plain unread enquiry';
const SARA = 'sara@e2e.test';
const SEND = process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

test.describe('the draft in its own window', () => {
  test('"Open in a new window" saves the draft, opens the SAME draft in a window of its own and closes the inline copy; the window sends it once with Ctrl+Enter', async ({ page }) => {
    await goInbox(page);
    await openRow(page, PLAIN);
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await typeAtTop(page, 'Written inline, finished in the window.');
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('compose-popout').click()]);
    await popup.waitForURL(/\/inbox\/compose\?/);
    expect(popup.url()).not.toContain('Written');   // the address carries ids only
    // the inline copy closed; one draft, holding the words typed inline
    await expect(page.getByTestId('compose')).toHaveCount(0);
    await expect(popup.getByTestId('popout-compose')).toBeVisible();
    await expect(popup.getByTestId('compose-popout')).toHaveCount(0);   // no second pop-out from the pop-out
    await expect(popup.getByTestId('compose-to')).toHaveValue('layla@carrier-one.test');
    await expect(popup.getByTestId('compose-subject')).toHaveValue(`Re: ${PLAIN}`);
    await expect(body(popup)).toContainText('Written inline, finished in the window.');
    expect(await draftsOf(SARA)).toHaveLength(1);
    await typeAtTop(popup, 'And a line in the window. ');
    await saved(popup);
    expect(await draftsOf(SARA)).toHaveLength(1);
    await popup.getByTestId('compose-subject').focus();
    await popup.keyboard.press(SEND);
    await expect.poll(async () => (await outbox()).mails.length).toBe(1);
    const m = (await outbox()).mails[0]!;
    expect(m.to).toEqual(['layla@carrier-one.test']);
    expect(m.text).toContain('And a line in the window.');
    expect(m.text).toContain('Written inline, finished in the window.');
    expect(m.inReplyTo).toBe('<m-plain@e2e.test>');
    expect(await draftsOf(SARA)).toHaveLength(0);
  });

  test('Escape in the window asks keep or discard as inline; Keep leaves the one draft in Drafts', async ({ page }) => {
    await goInbox(page);
    await page.getByTestId('new-mail').click();
    await page.getByTestId('compose-subject').fill('Kept from the window');
    await saved(page);
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('compose-popout').click()]);
    await expect(popup.getByTestId('compose-subject')).toHaveValue('Kept from the window');
    await popup.getByTestId('compose-subject').press('Escape');
    await expect(popup.getByTestId('leave-dialog')).toBeVisible();
    await popup.getByTestId('leave-keep').click();
    await expect(popup.getByTestId('popout-done')).toHaveAttribute('data-how', 'kept');
    const drafts = await draftsOf(SARA);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.subject).toBe('Kept from the window');
    expect((await outbox()).mails).toHaveLength(0);
  });
});

test.describe('the editor keys (decision 59)', () => {
  test('Ctrl/Cmd+Enter is the Send button: nothing without an address, one send on a double press', async ({ page }) => {
    await goInbox(page);
    await page.getByTestId('new-mail').click();
    await page.getByTestId('compose-subject').fill('Sent by the keys');
    await page.keyboard.press(SEND);
    await page.waitForTimeout(500);
    await expect(page.getByTestId('compose')).toBeVisible();   // no address: Send could not be pressed, so the key does nothing
    expect((await outbox()).mails).toHaveLength(0);
    await page.getByTestId('compose-to').fill('buyer@keys.test');
    await page.getByTestId('compose-subject').focus();
    await page.keyboard.press(SEND);
    await page.keyboard.press(SEND);
    await expect(page.getByTestId('compose')).toHaveCount(0);
    await expect.poll(async () => (await outbox()).mails.length).toBe(1);
    expect((await outbox()).mails[0]!.to).toEqual(['buyer@keys.test']);
  });

  test('Ctrl/Cmd+B, I, U style the words in the body; Ctrl/Cmd+K opens the link box; the change is saved like a click', async ({ page }) => {
    await goInbox(page);
    await page.getByTestId('new-mail').click();
    await typeAtTop(page, '');
    await page.keyboard.press(`${MOD}+b`);
    await page.keyboard.type('bold ');
    await page.keyboard.press(`${MOD}+b`);
    await page.keyboard.press(`${MOD}+i`);
    await page.keyboard.type('italic ');
    await page.keyboard.press(`${MOD}+i`);
    await page.keyboard.press(`${MOD}+u`);
    await page.keyboard.type('under');
    await page.keyboard.press(`${MOD}+u`);
    await expect(body(page).locator('b, strong').first()).toContainText('bold');
    await expect(body(page).locator('i, em').first()).toContainText('italic');
    await expect(body(page).locator('u').first()).toContainText('under');
    await saved(page);
    await page.keyboard.press(`${MOD}+k`);
    await expect(page.getByTestId('link-form')).toBeVisible();
    await page.getByTestId('link-input').press('Escape');
    await expect(page.getByTestId('link-form')).toHaveCount(0);
    await expect(page.getByTestId('leave-dialog')).toHaveCount(0);
  });
});

test.describe('address suggestions', () => {
  test('typing shows up to five matches; Down and Enter pick one into plain text; Escape closes the list only; nothing is left in the browser', async ({ page }) => {
    await goInbox(page);
    const before = await page.evaluate(() => ({ ls: Object.keys(localStorage), ss: Object.keys(sessionStorage) }));
    await page.getByTestId('new-mail').click();
    const to = page.getByTestId('compose-to');
    await to.pressSequentially('rates@e2e', { delay: 30 });
    const list = page.getByTestId('compose-to-suggest');
    await expect(list).toBeVisible();
    const options = list.getByTestId('suggest-option');
    await expect(options.first()).toBeVisible();
    expect(await options.count()).toBeLessThanOrEqual(5);   // the seed has many more "rates@e2e-…" partner addresses: five at most are offered
    await to.pressSequentially('-sea', { delay: 30 });   // narrowing down: the seed's Seaway partner
    await expect(list.locator('[data-email="rates@e2e-seaway.test"]')).toHaveCount(1);
    await expect(to).toHaveAttribute('aria-expanded', 'true');
    const i = (await options.evaluateAll((els) => els.map((e) => e.getAttribute('data-email')))).indexOf('rates@e2e-seaway.test');
    for (let n = 0; n <= i; n++) await to.press('ArrowDown');
    await expect(options.nth(i)).toHaveAttribute('aria-selected', 'true');
    await to.press('Enter');
    await expect(to).toHaveValue('rates@e2e-seaway.test, ');
    await expect(list).toHaveCount(0);
    // Cc: a colleague, picked with the mouse; Escape closes the list and does not ask about the draft
    const cc = page.getByTestId('compose-cc');
    await cc.pressSequentially('omar', { delay: 30 });
    await expect(page.getByTestId('compose-cc-suggest')).toBeVisible();
    await cc.press('Escape');
    await expect(page.getByTestId('compose-cc-suggest')).toHaveCount(0);
    await expect(page.getByTestId('leave-dialog')).toHaveCount(0);
    await cc.fill('');
    await cc.pressSequentially('omar', { delay: 30 });
    await page.getByTestId('compose-cc-suggest').locator('[data-email="omar@e2e.test"]').click();
    await expect(cc).toHaveValue('omar@e2e.test, ');
    // a whole address asks nothing
    await page.getByTestId('compose-show-bcc').click();
    await page.getByTestId('compose-bcc').fill('someone@whole.test');
    await page.waitForTimeout(500);
    await expect(page.getByTestId('compose-bcc-suggest')).toHaveCount(0);
    await expect(page.getByTestId('compose-summary')).toContainText('rates@e2e-seaway.test');
    await expect(page.getByTestId('compose-summary')).toContainText('omar@e2e.test');
    // Escape with no list open asks about the draft, as before
    await to.press('Escape');
    await expect(page.getByTestId('leave-dialog')).toBeVisible();
    await page.getByTestId('leave-discard').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    const after = await page.evaluate(() => ({ ls: Object.keys(localStorage), ss: Object.keys(sessionStorage), all: JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) }));
    expect(after.ls).toEqual(before.ls);
    expect(after.ss).toEqual(before.ss);
    expect(after.all).not.toContain('rates@');
  });
});

test.describe('reading', () => {
  test('"Download all" sits beside a mail with two files or more and gives one zip; a mail with one file has none', async ({ page }) => {
    await goInbox(page);
    await openRow(page, 'Documents attached');
    await expect(page.getByTestId('attachment')).toHaveCount(2);
    const all = page.getByTestId('att-download-all');
    await expect(all).toBeVisible();
    const href = (await all.getAttribute('href'))!;
    expect(href).toMatch(/\/messages\/m-attach\/attachments\.zip$/);
    const r = await page.request.get(href);
    expect(r.status()).toBe(200);
    expect(r.headers()['content-type']).toMatch(/zip/);
    expect((await r.body()).subarray(0, 2).toString('latin1')).toBe('PK');
    await openRow(page, 'Invitation: Weekly freight sync');
    await expect(page.getByTestId('attachment')).toHaveCount(1);
    await expect(page.getByTestId('att-download-all')).toHaveCount(0);
  });

  test('the conversation shows the newest at the bottom by default; "Newest on top" turns it round, keeps the folding, and is remembered by this browser', async ({ page }) => {
    await goInbox(page);
    await openRow(page, 'Re: Pricing for Jebel Ali');
    const msgs = page.getByTestId('msg');
    await expect(msgs).toHaveCount(3);
    await expect(page.getByTestId('msgs')).toHaveAttribute('data-order', 'oldest_first');
    await expect(msgs.first().getByTestId('msg-fold')).toBeVisible();   // the oldest, folded, on top
    await expect(msgs.last()).toHaveAttribute('data-open', '');   // the newest, open, at the bottom
    await page.getByTestId('convo-order').click();
    await expect(page.getByTestId('convo-order')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('msgs')).toHaveAttribute('data-order', 'newest_first');
    await expect(msgs.first()).toHaveAttribute('data-open', '');
    await expect(msgs.first().frameLocator('iframe').locator('body')).toContainText('before noon');   // the body is in its own frame
    await expect(msgs.last().getByTestId('msg-fold')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('marsa.inbox.convoOrder'))).toBe('newest_first');
    await page.reload();
    await openRow(page, 'Re: Pricing for Jebel Ali');
    await expect(page.getByTestId('msgs')).toHaveAttribute('data-order', 'newest_first');
    await page.getByTestId('convo-order').click();
    await expect(page.getByTestId('msgs')).toHaveAttribute('data-order', 'oldest_first');
    await page.evaluate(() => localStorage.removeItem('marsa.inbox.convoOrder'));
  });

  test('a mail in its own window: opening it there is opening the mail (marked read once, decision 31); a reload marks nothing; pictures load', async ({ page, context }) => {
    await goInbox(page);
    const mb = await mailboxIdOf(page, SARA);
    const flag = async (id: string) => (await state()).boxes[SARA]!.messages.find((x) => x.id === id)!.read;
    const readWrites = async (id: string) => (await state()).writes.filter((w) => w.id === id && w.op === 'read').length;
    expect(await flag('m-plain')).toBe(false);
    const win = await context.newPage();
    await win.goto(`/inbox/read?mb=${mb}&id=m-plain`);
    await expect(win.getByTestId('popout-read')).toBeVisible();
    await expect(win.getByTestId('mail-frame')).toBeVisible();
    await expect.poll(() => flag('m-plain')).toBe(true);
    expect(await readWrites('m-plain')).toBe(1);
    // the person marks it unread again; a reload of the window is not an opening
    await apiSend(page, 'POST', `/inbox/${mb}/messages/m-plain/unread`);
    expect(await flag('m-plain')).toBe(false);
    await win.reload();
    await expect(win.getByTestId('mail-frame')).toBeVisible();
    await win.waitForTimeout(800);
    expect(await flag('m-plain')).toBe(false);
    expect(await readWrites('m-plain')).toBe(1);
    // pictures from the internet load when the mail is opened (owner ruling 12 Dec 2026)
    await win.goto(`/inbox/read?mb=${mb}&id=m-remote`);
    await expect(win.getByTestId('mail-frame')).toBeVisible();
    await expect(win.getByTestId('images-blocked')).toHaveCount(0);
    // and the picture really shows in that window (the page's own policy allows it there too)
    await expect(win.frameLocator('[data-testid="mail-frame"]').locator('img[src^="https://images.e2e.invalid/"]')).toHaveCount(1);
    await win.close();
  });

  test('"Open in a new window" on a message opens it in its own window', async ({ page }) => {
    await goInbox(page);
    await openRow(page, 'Port schedule already read');
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('msg-popout').first().click()]);
    await popup.waitForURL(/\/inbox\/read\?mb=.+&id=m-read/);
    await expect(popup.getByTestId('popout-read')).toBeVisible();
    await expect(popup.getByTestId('convo-subject')).toHaveText('Port schedule already read');
    await popup.close();
  });
});
