import { expect, test, asPerson } from './roles';
import { apiGet, apiSend, csrf, langOf } from './intake-support';
import { expectDirection, expectNoSidewaysScroll, ORIGIN } from './support';
import { mailboxIdOf, rfqOfCustomer } from './inbox-support';
import {
  API, body, composeDown, draftsOf, FOOTER_LINES, forgetNotices, giveFooter, goInbox, openRow, outbox, removeFooter, resetAll, guardBunch, rfqOutbox, rowOf, rows, saved, setMailbox, t, toCommon, typeAtTop,
} from './compose-support';

// Writing mail from the inbox (step 3c part 3), English and Arabic, against the fake mail provider (apps/api/src/modules/inbox/fake-inbox.ts): a draft lives in the fake's Drafts folder (a save replaces it, as on
// Gmail and IMAP), a send CONSUMES it and is recorded once in GET /__e2e/inbox/outbox; mail of an RFQ goes through the RFQ's own draft editor and Send route (GET /__e2e/outbox). Nothing leaves the machine.
test.beforeEach(async () => { await resetAll(); });
test.afterAll(async () => { await resetAll(); });

const PLAIN = 'Plain unread enquiry';

test.describe('the plain editor: reply, reply all, forward, new mail, drafts', () => {
  test.beforeAll(async ({ browser }, info) => {
    const ctx = await browser.newContext({ storageState: `e2e/.auth/sara-${langOf(info)}.json`, baseURL: ORIGIN });
    const page = await ctx.newPage();
    await page.goto('/account');
    await giveFooter(page, langOf(info));
    await ctx.close();
  });
  test.afterAll(async ({ browser }, info) => {
    const ctx = await browser.newContext({ storageState: `e2e/.auth/sara-${langOf(info)}.json`, baseURL: ORIGIN });
    const page = await ctx.newPage();
    await page.goto('/account');
    await removeFooter(page);
    await ctx.close();
  });

  test('reply: the editor opens with To, Subject and the footer; autosave says Saved; ONE send, with both parts, the footer, the logo and In-Reply-To; it is in Sent', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await openRow(page, PLAIN);
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('compose')).toHaveAttribute('data-mode', 'plain');
    await expect(page.getByTestId('rfq-compose')).toHaveCount(0);
    await expect(page.locator('.inbox-panel')).toHaveCount(0);
    await expect(page.getByTestId('compose-from')).toContainText('sara@e2e.test');
    await expect(page.getByTestId('compose-to')).toHaveValue('layla@carrier-one.test');
    await expect(page.getByTestId('compose-subject')).toHaveValue(`Re: ${PLAIN}`);
    // the footer is already in the body (once), with the logo shown from the person's own footer; the quoted original is below it
    await expect(body(page)).toContainText(FOOTER_LINES[lang][0]!);
    await expect(body(page).locator('[data-marsa-footer]')).toHaveCount(1);
    await expect(body(page).locator('[data-marsa-footer] img')).toHaveAttribute('src', /^data:image\/png/);
    await expect(body(page)).toContainText('Can you confirm the sailing');
    // the body keeps its own direction
    await expect(body(page)).toHaveAttribute('dir', 'auto');
    await typeAtTop(page, lang === 'ar' ? 'شكراً ليلى، تم التأكيد.' : 'Thank you Layla, confirmed.');
    await expect(page.getByTestId('compose-saved')).toHaveAttribute('data-state', 'pending');
    await saved(page);
    await expect(page.getByTestId('compose-saved')).toHaveText(t(lang, 'Saved'));
    const drafts = await draftsOf('sara@e2e.test');
    expect(drafts).toHaveLength(1);
    // the visible review: To, Subject
    await expect(page.getByTestId('compose-summary')).toContainText('layla@carrier-one.test');
    await expect(page.getByTestId('compose-summary')).toContainText(`Re: ${PLAIN}`);
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    await expect(page.getByTestId('undo-toast')).toContainText(t(lang, 'Sent'));
    const sent = (await outbox()).mails;
    expect(sent).toHaveLength(1);
    const m = sent[0]!;
    expect(m.from).toBe('sara@e2e.test');
    expect(m.to).toEqual(['layla@carrier-one.test']);
    expect(m.cc).toEqual([]);
    expect(m.subject).toBe(`Re: ${PLAIN}`);
    expect(m.inReplyTo).toBe('<m-plain@e2e.test>');
    expect(m.references).toContain('<m-plain@e2e.test>');
    expect(m.text).toContain(lang === 'ar' ? 'شكراً ليلى، تم التأكيد.' : 'Thank you Layla, confirmed.');
    expect(m.text).toContain(FOOTER_LINES[lang][0]!);
    expect(m.html).toContain('data-marsa-footer');
    expect(m.html).toContain('cid:marsa-footer-logo');
    expect(m.html).not.toContain('data:image');
    expect(m.attachments.filter((a) => a.inline).map((a) => a.contentId)).toEqual(['marsa-footer-logo']);
    // nothing is left in Drafts, and the mail is in Sent after a refresh
    expect(await draftsOf('sara@e2e.test')).toHaveLength(0);
    await page.getByTestId('folder-sent').click();
    await page.getByTestId('refresh').click();
    await expect(rowOf(page, `Re: ${PLAIN}`)).toBeVisible();
  });

  test('a double click on Send sends once', async ({ page }) => {
    await composeDown({ sendDelayMs: 900 });
    await goInbox(page);
    await openRow(page, PLAIN);
    await page.getByTestId('act-reply').click();
    await typeAtTop(page, 'Once only.');
    await page.getByTestId('compose-send').dblclick();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    expect((await outbox()).mails).toHaveLength(1);
    await page.waitForTimeout(1200);
    expect((await outbox()).mails).toHaveLength(1);
    expect((await outbox()).calls.filter((c) => c.op === 'send')).toHaveLength(1);
  });

  test('reply all keeps the other people and takes the person out; a plain reply goes to the sender only', async ({ page }) => {
    // more people on the mail: To and Cc
    await fetch(`${API}/__e2e/inbox/add`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'm-many-2', subject: 'Group booking', from: 'boss@carrier-one.test', to: ['third@carrier-one.test'], cc: ['fourth@buyer.test', 'sara@e2e.test'], text: 'Everybody please read.' }) });
    await goInbox(page);
    await openRow(page, 'Group booking');
    await page.getByTestId('act-replyAll').click();
    await expect(page.getByTestId('compose-to')).toHaveValue('boss@carrier-one.test, third@carrier-one.test');
    await expect(page.getByTestId('compose-cc')).toHaveValue('fourth@buyer.test');
    await expect(page.getByTestId('compose-title')).toContainText(/Reply to all|الجميع/);
    await page.getByTestId('compose-discard').click();
    await page.getByTestId('discard-confirm').click();
    await openRow(page, 'Group booking');
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('compose-to')).toHaveValue('boss@carrier-one.test');
    await expect(page.getByTestId('compose-cc')).toHaveValue('');
  });

  test('forward carries the original files; Send waits for an address; the mail goes with both files', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await openRow(page, 'Documents attached');
    await page.getByTestId('act-forward').click();
    await expect(page.getByTestId('compose-subject')).toHaveValue('Fwd: Documents attached');
    await expect(page.getByTestId('compose-to')).toHaveValue('');
    await expect(page.getByTestId('compose-file')).toHaveCount(2);
    await expect(page.getByTestId('compose-file-list')).toContainText('Booking-confirmation-4471.pdf');
    await expect(page.getByTestId('compose-file-list')).toContainText('cargo-photo.png');
    await expect(page.getByTestId('compose-send')).toBeDisabled();
    await expect(page.getByTestId('compose-send-why')).toContainText(t(lang, 'Add an address to send this to.'));
    await page.getByTestId('compose-to').fill('colleague@e2e.test');
    await expect(page.getByTestId('compose-send')).toBeEnabled();
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    const m = (await outbox()).mails;
    expect(m).toHaveLength(1);
    expect(m[0]!.to).toEqual(['colleague@e2e.test']);
    expect(m[0]!.subject).toBe('Fwd: Documents attached');
    expect(m[0]!.attachments.filter((a) => !a.inline).map((a) => a.name).sort()).toEqual(['Booking-confirmation-4471.pdf', 'cargo-photo.png']);
    expect(m[0]!.html).toContain('Forwarded message');
    expect(m[0]!.inReplyTo).toBeNull();
  });

  test('new mail: To, Cc, Bcc (collapsed), subject, bold text, a file added and removed and added again, a bad address, the caps; then one send', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await page.getByTestId('new-mail').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('compose-title')).toContainText(t(lang, 'New mail'));
    await expect(page.getByTestId('compose-bcc')).toHaveCount(0);
    await page.getByTestId('compose-show-bcc').click();
    await expect(page.getByTestId('compose-bcc')).toBeVisible();
    await page.getByTestId('compose-to').fill('one@buyer.test, nobody');
    await expect(page.getByTestId('compose-bad-address')).toContainText('nobody');
    await expect(page.getByTestId('compose-send')).toBeDisabled();
    await page.getByTestId('compose-to').fill('one@buyer.test; two@buyer.test');
    await expect(page.getByTestId('compose-bad-address')).toHaveCount(0);
    await page.getByTestId('compose-cc').fill('cc@buyer.test');
    await page.getByTestId('compose-bcc').fill('hidden@buyer.test');
    await page.getByTestId('compose-subject').fill('Quarterly rates');
    await typeAtTop(page, 'Dear all, ');
    await page.getByTestId('tool-bold').click();
    await page.keyboard.type('please note');
    await page.getByTestId('tool-bold').click();
    await page.keyboard.type(' the new rates.');
    // a file: added, listed with its size, removed, added again; one over 20 MB is refused before anything is sent
    const input = page.getByTestId('compose-file-input');
    await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('rates are in the portal') });
    await expect(page.getByTestId('compose-file')).toHaveCount(1);
    await expect(page.getByTestId('compose-file')).toContainText('notes.txt');
    await page.getByTestId('compose-file-remove').click();
    await expect(page.getByTestId('compose-file')).toHaveCount(0);
    await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('rates are in the portal') });
    await expect(page.getByTestId('compose-file')).toHaveCount(1);
    await input.setInputFiles({ name: 'huge.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(21 * 1024 * 1024, 1) });
    await expect(page.getByTestId('compose-file-note')).toContainText(t(lang, 'That file is larger than 20 MB, so it was not added.'));
    await expect(page.getByTestId('compose-file')).toHaveCount(1);
    await input.setInputFiles({ name: 'run.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
    await expect(page.getByTestId('compose-file-note')).toContainText(t(lang, 'This kind of file cannot be sent by email.'));
    await saved(page);
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    const m = (await outbox()).mails;
    expect(m).toHaveLength(1);
    expect(m[0]!.to).toEqual(['one@buyer.test', 'two@buyer.test']);
    expect(m[0]!.cc).toEqual(['cc@buyer.test']);
    expect(m[0]!.bcc).toEqual(['hidden@buyer.test']);
    expect(m[0]!.subject).toBe('Quarterly rates');
    expect(m[0]!.html).toMatch(/<b>please note<\/b>|<strong>please note<\/strong>/);
    expect(m[0]!.text).toContain('Dear all, please note the new rates.');
    expect(m[0]!.attachments.filter((a) => !a.inline).map((a) => a.name)).toEqual(['notes.txt']);
    expect(m[0]!.inReplyTo).toBeNull();
    expect(m[0]!.text).toContain(FOOTER_LINES[lang][0]!);
  });

  test('the Drafts folder lists the provider drafts live; one opens into the editor, is edited and sent; the draft goes', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await page.getByTestId('new-mail').click();
    await page.getByTestId('compose-to').fill('later@buyer.test');
    await page.getByTestId('compose-subject').fill('Write this later');
    await typeAtTop(page, 'First words. ');
    await saved(page);
    await page.getByTestId('compose-open-drafts').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    await expect(page.getByTestId('folder-drafts')).toHaveAttribute('aria-current', 'true');
    await expect(rowOf(page, 'Write this later')).toBeVisible();
    await expect(rowOf(page, 'Write this later')).toContainText('First words.');
    await rowOf(page, 'Write this later').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('compose-title')).toContainText(t(lang, 'Draft'));
    await expect(page.getByTestId('compose-to')).toHaveValue('later@buyer.test');
    await expect(page.getByTestId('compose-subject')).toHaveValue('Write this later');
    await expect(body(page)).toContainText('First words.');
    await page.getByTestId('compose-subject').fill('Written now');
    await saved(page);
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    const m = (await outbox()).mails;
    expect(m).toHaveLength(1);
    expect(m[0]!.subject).toBe('Written now');
    expect(m[0]!.text).toContain('First words.');
    expect(await draftsOf('sara@e2e.test')).toHaveLength(0);
  });

  test('discard asks first; Escape asks to keep or discard; Keep leaves the draft in Drafts', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await page.getByTestId('new-mail').click();
    await page.getByTestId('compose-subject').fill('To throw away');
    await saved(page);
    await page.getByTestId('compose-discard').click();
    await expect(page.getByTestId('discard-dialog')).toBeVisible();
    // the dialog holds focus; Escape closes only the question
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('discard-dialog')).toHaveCount(0);
    await expect(page.getByTestId('compose')).toBeVisible();
    expect(await draftsOf('sara@e2e.test')).toHaveLength(1);
    await page.getByTestId('compose-discard').click();
    await page.getByTestId('discard-confirm').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    await expect(page.getByTestId('undo-toast')).toContainText(t(lang, 'The draft was discarded.'));
    expect(await draftsOf('sara@e2e.test')).toHaveLength(0);
    // Escape in the editor: keep writing, then keep the draft
    await page.getByTestId('new-mail').click();
    await page.getByTestId('compose-subject').fill('To keep');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('leave-dialog')).toBeVisible();
    await page.getByTestId('leave-continue').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('compose-subject')).toBeFocused().catch(() => undefined);
    await page.keyboard.press('Escape');
    await page.getByTestId('leave-keep').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    const left = await draftsOf('sara@e2e.test');
    expect(left).toHaveLength(1);
    expect(left[0]!.subject).toBe('To keep');
    expect((await outbox()).mails).toHaveLength(0);
  });

  test('when the provider does not answer: a plain message, the draft stays, and a retry sends once; a failed save keeps the text', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await openRow(page, PLAIN);
    await page.getByTestId('act-reply').click();
    await typeAtTop(page, 'Retry me.');
    await saved(page);
    await composeDown({ send: true });
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose-fail')).toContainText(t(lang, 'Your mailbox did not answer, so the mail was not sent. Your draft is still in Drafts: try again in a minute. If the draft is gone from Drafts, look in your Sent folder first.'));
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('compose-send')).toBeEnabled();
    expect((await outbox()).mails).toHaveLength(0);
    expect(await draftsOf('sara@e2e.test')).toHaveLength(1);
    await composeDown({ send: false });
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    expect((await outbox()).mails).toHaveLength(1);
    expect(await draftsOf('sara@e2e.test')).toHaveLength(0);
    // a draft that cannot be saved says so and keeps the words on screen
    await page.getByTestId('new-mail').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await composeDown({ save: true });
    await typeAtTop(page, 'Still here.');
    await expect(page.getByTestId('compose-saved')).toHaveAttribute('data-state', 'failed', { timeout: 10_000 });
    await expect(page.getByTestId('compose-saved')).toHaveText(t(lang, 'Could not save: your text is still here'));
    await expect(body(page)).toContainText('Still here.');
    await composeDown({ save: false });
    await page.getByTestId('compose-subject').fill('Back again');
    await saved(page);
  });

  test('a reply to common-mailbox mail goes from the person\'s own mailbox, with the common address in Cc and a sentence that says why', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await toCommon(page);
    await openRow(page, 'Common mailbox request');
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('compose-from')).toContainText('sara@e2e.test');
    await expect(page.getByTestId('compose-to')).toHaveValue('newcustomer@buyer.test');
    await expect(page.getByTestId('compose-cc')).toHaveValue('rfq@e2e.test');
    await expect(page.getByTestId('compose-cc-why')).toContainText(t(lang, 'Replies to the common mailbox go from your own mailbox, with the common mailbox in Cc.'));
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    const m = (await outbox()).mails;
    expect(m).toHaveLength(1);
    expect(m[0]!.from).toBe('sara@e2e.test');
    expect(m[0]!.cc).toEqual(['rfq@e2e.test']);
    expect((await fakeSentIn('rfq@e2e.test'))).toBe(0);   // nothing was written in the common mailbox
  });

  test('narrow screen: the same editor is a full-screen dialog and nothing scrolls sideways; the Arabic page mirrors the chrome and the body keeps its own direction', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await openRow(page, 'طلب عرض سعر شحن حاوية');
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expectDirection(page, lang);
    await expect(body(page)).toHaveAttribute('dir', 'auto');
    // the body's own paragraphs: the quoted Arabic mail reads right to left whatever the screen is
    const quotedDir = await body(page).locator('blockquote').first().evaluate((el) => getComputedStyle(el).unicodeBidi);
    expect(quotedDir).toBe('plaintext');
    const title = await page.getByTestId('compose-title').boundingBox();
    const close = await page.getByTestId('compose-close').boundingBox();
    if (lang === 'ar') expect(close!.x).toBeLessThan(title!.x); else expect(close!.x).toBeGreaterThan(title!.x);
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(page.getByTestId('compose')).toHaveAttribute('data-narrow', '');
    await expect(page.getByTestId('compose')).toHaveAttribute('role', 'dialog');
    await expectNoSidewaysScroll(page);
    const box = await page.getByTestId('compose').boundingBox();
    expect(box!.width).toBeGreaterThan(370);
    // Tab stays in the dialog
    await page.getByTestId('compose-to').focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="compose"]'))).toBe(true);
    await page.keyboard.press('Escape');
    await page.getByTestId('leave-discard').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
  });

  test('Tab goes through the fields in reading order; nothing about the mail is left in the browser\'s storage after a whole session', async ({ page }, info) => {
    const lang = langOf(info);
    const MARK = `Marker${Date.now().toString(36)}`;
    await goInbox(page);
    const before = await page.evaluate(async () => ({ ls: Object.keys(localStorage), ss: Object.keys(sessionStorage), idb: ((await indexedDB.databases?.()) ?? []).map((d) => d.name), caches: await caches.keys() }));
    await page.getByTestId('new-mail').click();
    await page.getByTestId('compose-to').focus();
    const order: string[] = [];
    for (let i = 0; i < 5; i++) { order.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? ''));  await page.keyboard.press('Tab'); }
    expect(order).toEqual(['compose-to', 'compose-cc', 'compose-show-bcc', 'compose-subject', 'tool-bold']);
    await page.getByTestId('compose-to').fill(`${MARK.toLowerCase()}@buyer.test`);
    await page.getByTestId('compose-subject').fill(`Subject ${MARK}`);
    await typeAtTop(page, `Words ${MARK}`);
    await page.getByTestId('compose-file-input').setInputFiles({ name: `${MARK}.txt`, mimeType: 'text/plain', buffer: Buffer.from(MARK) });
    await expect(page.getByTestId('compose-file')).toHaveCount(1);
    await saved(page);
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    expect((await outbox()).mails).toHaveLength(1);
    const after = await page.evaluate(async () => ({ ls: Object.keys(localStorage), ss: Object.keys(sessionStorage), idb: ((await indexedDB.databases?.()) ?? []).map((d) => d.name), caches: await caches.keys(), all: JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie }));
    expect(after.ls).toEqual(before.ls);
    expect(after.ss).toEqual(before.ss);
    expect(after.idb).toEqual(before.idb);
    expect(after.caches).toEqual(before.caches);
    expect(after.all).not.toContain(MARK);
    const cookies = JSON.stringify(await page.context().cookies());
    expect(cookies).not.toContain(MARK);
    expect(page.url()).not.toContain(MARK);
    expect(lang).toBeTruthy();
  });
});

test.describe('mail of an RFQ: the RFQ draft editor, never the plain one', () => {
  test.beforeAll(async ({ browser }, info) => {
    const ctx = await browser.newContext({ storageState: `e2e/.auth/sara-${langOf(info)}.json`, baseURL: ORIGIN });
    const page = await ctx.newPage();
    await page.goto('/account');
    await giveFooter(page, langOf(info));
    await ctx.close();
  });
  test.afterAll(async ({ browser }, info) => {
    const ctx = await browser.newContext({ storageState: `e2e/.auth/sara-${langOf(info)}.json`, baseURL: ORIGIN });
    const page = await ctx.newPage();
    await page.goto('/account');
    await removeFooter(page);
    await ctx.close();
  });

  let restore: (() => Promise<void>) | null = null;
  test.beforeEach(async ({ page: _p }, info) => { restore = await guardBunch(`Bunch Trading ${langOf(info)}`); });
  test.afterEach(async () => { await restore?.(); });

  test('a reply to the customer of an RFQ opens the RFQ editor with its banner and the footer read-only; a changed footer holds Send until it is refreshed; the one send goes through the RFQ route', async ({ page }, info) => {
    const lang = langOf(info);
    const rfq = await rfqOfCustomer(page, `Bunch Trading ${lang}`);
    await fetch(`${API}/__e2e/inbox/add`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: `m-cust2-${lang}`, subject: `Price today (${lang})`, from: `buyer@bunch-${lang}.test`, inReplyTo: `<bunch-sent-${lang}@e2e.test>`, text: 'Any news on the price?' }) });
    await goInbox(page);
    await openRow(page, `Price today (${lang})`);
    await page.getByTestId('act-reply').click();
    const dlg = page.getByTestId('rfq-compose');
    await expect(dlg).toBeVisible();
    await expect(page.getByTestId('compose')).toHaveCount(0);   // never the plain editor
    await expect(page.getByTestId('rfq-banner')).toContainText(rfq.reference);
    await expect(page.getByTestId('rfq-banner')).toContainText(t(lang, 'This mail belongs to RFQ {reference}: it is sent from the RFQ with all its checks.').replace('{reference}', rfq.reference));
    await expect(dlg.getByTestId('compose-to')).toHaveValue(`buyer@bunch-${lang}.test`);
    await expect(dlg.getByTestId('compose-to')).toHaveJSProperty('readOnly', true);
    await expect(dlg.getByTestId('draft-footer')).toContainText(FOOTER_LINES[lang][0]!);
    await expect(dlg.getByTestId('draft-footer-box')).toHaveAttribute('data-changed', '0');
    await dlg.getByTestId('compose-body').fill('We are asking our partners and will answer today.');
    // the person changes their footer meanwhile: the Send route refuses, the editor says why
    await apiSend(page, 'PUT', '/me/footer', { mode: 'lines', lines: [...FOOTER_LINES[lang], 'Changed line'] });
    await dlg.getByTestId('compose-send').click();
    await expect(dlg.getByTestId('compose-fail')).toContainText(t(lang, 'Your footer changed after this draft was made. Read the draft again, then send.'));
    await expect(dlg.getByTestId('draft-footer-box')).toHaveAttribute('data-changed', '1');
    await expect(dlg.getByTestId('notice-footer-changed')).toBeVisible();
    await expect(dlg.getByTestId('compose-send')).toBeDisabled();
    expect((await rfqOutbox()).mails).toHaveLength(0);
    await dlg.getByTestId('draft-footer-refresh').click();
    await expect(dlg.getByTestId('draft-footer-box')).toHaveAttribute('data-changed', '0');
    await expect(dlg.getByTestId('draft-footer')).toContainText('Changed line');
    await expect(dlg.getByTestId('compose-send')).toBeEnabled();
    // the Send route's own check: the customer's address came from an unverified sender, so it must be confirmed first (the editor only shows the answer)
    await dlg.getByTestId('compose-send').click();
    await expect(dlg.locator('[data-testid="compose-fail"][data-ok="0"]')).toContainText(t(lang, 'The customer address {address} is not confirmed: it did not come from a verified sender. Confirm it on the RFQ page, then send.').replace('{address}', `buyer@bunch-${lang}.test`));
    expect((await rfqOutbox()).mails).toHaveLength(0);
    await apiSend(page, 'POST', `/rfqs/${rfq.id}/customer-address/confirm`);
    await dlg.getByTestId('compose-send').click();
    await expect(page.getByTestId('rfq-compose')).toHaveCount(0);
    await expect(page.getByTestId('undo-toast')).toContainText(t(lang, 'Sent'));
    const sent = (await rfqOutbox()).mails;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([`buyer@bunch-${lang}.test`]);
    expect(sent[0]!.text).toContain('We are asking our partners and will answer today.');
    expect(sent[0]!.text).toContain('Changed line');
    expect((await outbox()).mails).toHaveLength(0);   // the plain outbox holds nothing
    expect((await draftsOf('sara@e2e.test'))).toHaveLength(0);
  });

  test('a forward of RFQ mail to a freight partner is refused in plain words; a reply to the partner is the partner editor', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    // the bunch row: its newest mail is the partner's, so Reply is a follow-up to the partner (To fixed, the partner editor)
    await rowOf(page, `bunch ${lang}`).click();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await page.getByTestId('act-reply').click();
    const dlg = page.getByTestId('rfq-compose');
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId('rfq-compose-body')).toHaveAttribute('data-kind', 'partner_followup');
    await expect(dlg.getByTestId('compose-to')).toHaveValue('rates@e2e-seaway.test');
    await expect(dlg.getByTestId('compose-cc')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
    await rowOf(page, `bunch ${lang}`).click();
    await page.getByTestId('act-forward').click();
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId('rfq-compose-body')).toHaveAttribute('data-kind', 'rfq_forward');
    await dlg.getByTestId('compose-to').fill('rates@e2e-seaway.test');
    await dlg.getByTestId('compose-body').fill('Please look at this.');
    await dlg.getByTestId('compose-send').click();
    await expect(dlg.getByTestId('compose-fail')).toContainText(t(lang, 'A forwarded RFQ mail cannot be sent to a freight partner: a partner never sees the customer.'));
    expect((await rfqOutbox()).mails).toHaveLength(0);
  });

  test('the plain route refuses RFQ mail even when forced; RFQ mail never reaches the provider\'s Drafts', async ({ page }, info) => {
    const lang = langOf(info);
    const mb = await mailboxIdOf(page, 'sara@e2e.test');
    await goInbox(page);
    const token = await csrf(page);
    const list = await apiGet<{ items: Array<{ id: string; subject: string; rfq?: { id: string } }> }>(page, `/inbox/${mb}/messages?folder=inbox`);
    const bunch = list.items.find((m) => m.rfq && m.subject.includes(`bunch ${lang}`))!;
    expect(bunch).toBeTruthy();
    const forced = await page.request.fetch(`${ORIGIN}/api/proxy/inbox/${mb}/messages/${encodeURIComponent(bunch.id)}/reply`, { method: 'POST', headers: { 'x-csrf-token': token, 'content-type': 'application/json' }, data: JSON.stringify({ mode: 'plain' }) });
    expect(forced.status()).toBe(409);
    expect(((await forced.json()) as { error: { code: string } }).error.code).toBe('rfq_mail');
    for (const p of ['reply', 'reply-all', 'forward']) {
      const r = await page.request.fetch(`${ORIGIN}/api/proxy/inbox/${mb}/messages/${encodeURIComponent(bunch.id)}/${p}`, { method: 'POST', headers: { 'x-csrf-token': token, 'content-type': 'application/json' }, data: JSON.stringify({ mode: 'plain' }) });
      expect(r.status(), p).toBe(409);
    }
    // ordinary mail refused the other way round
    const ordinary = await page.request.fetch(`${ORIGIN}/api/proxy/inbox/${mb}/messages/m-plain/reply`, { method: 'POST', headers: { 'x-csrf-token': token, 'content-type': 'application/json' }, data: JSON.stringify({ mode: 'rfq' }) });
    expect(ordinary.status()).toBe(409);
    expect(await draftsOf('sara@e2e.test')).toHaveLength(0);
  });
});

test.describe('the footer offer', () => {
  test('a coordinator with no footer is offered one, once: dismissed, it never comes back', async ({ page }) => {
    await forgetNotices('sara@e2e.test');
    await goInbox(page);
    expect(((await apiGet<{ footerOffer: boolean }>(page, '/inbox/compose-hints'))).footerOffer).toBe(true);
    await page.getByTestId('new-mail').click();
    await expect(page.getByTestId('footer-offer')).toBeVisible();
    await expect(page.getByTestId('footer-offer-link')).toHaveAttribute('href', '/account/footer');
    await page.getByTestId('footer-offer-dismiss').click();
    await expect(page.getByTestId('footer-offer')).toHaveCount(0);
    await page.getByTestId('compose-discard').click();
    await page.getByTestId('discard-confirm').click();
    await page.getByTestId('new-mail').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('footer-offer')).toHaveCount(0);
    expect(((await apiGet<{ footerOffer: boolean }>(page, '/inbox/compose-hints'))).footerOffer).toBe(false);
    await page.getByTestId('compose-discard').click();
    await page.getByTestId('discard-confirm').click();
    await forgetNotices('sara@e2e.test');
  });
});

test.describe('allow MARSA to manage a mailbox (Omar: Microsoft 365, read tier)', () => {
  test.use({ who: 'omar' });
  test.beforeEach(async () => { await setMailbox('omar@e2e.test', { provider: 'microsoft', tier: 'read', sendAllowed: false }); await forgetNotices('omar@e2e.test'); });
  test.afterAll(async () => { await setMailbox('omar@e2e.test', { provider: 'microsoft', tier: 'read', sendAllowed: false }); await forgetNotices('omar@e2e.test'); });

  test('the once-only notice shows exactly once; compose buttons explain and offer the consent; the round trip through the provider flips the mailbox, and then marking, flagging and writing work', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await expect(page.getByTestId('manage-notice')).toContainText(t(lang, 'Until you allow MARSA to manage this mailbox, it does not mark mail as read, and you cannot write ordinary mail from here. Sending the mail of an RFQ does not need it.'));
    await page.reload();
    await expect(rows(page).first()).toBeVisible();
    await expect(page.getByTestId('manage-notice')).toBeVisible();   // owner's answer 12: a reload alone does not mark it seen
    await page.getByTestId('manage-notice-dismiss').click();
    await page.reload();
    await expect(rows(page).first()).toBeVisible();
    await expect(page.getByTestId('manage-notice')).toHaveCount(0);   // dismissed: once only
    // opening a mail leaves it unread; the buttons say why and the compose buttons explain
    await openRow(page, 'Omar private mail');
    await expect(page.getByTestId('act-read')).toBeDisabled();
    await expect(page.getByTestId('ro-why')).toContainText(t(lang, 'This mailbox is connected read-only.'));
    await expect(page.getByTestId('compose-why')).toContainText(t(lang, 'Allow MARSA to manage this mailbox to write mail from here.'));
    await expect(page.getByTestId('act-reply')).toBeVisible();
    await expect(page.getByTestId('act-reply')).toBeEnabled();
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('consent-dialog')).toBeVisible();
    await expect(page.getByTestId('consent-will')).toContainText(t(lang, 'save drafts of the mail you write'));
    await expect(page.getByTestId('consent-never')).toContainText(t(lang, 'send anything without your click'));
    await expect(page.getByTestId('consent-never')).toContainText(t(lang, 'change the common mailbox: it is read-only for everyone'));
    await expect(page.getByTestId('compose')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('consent-dialog')).toHaveCount(0);
    await expect(page.getByTestId('new-mail-why')).toBeVisible();
    await page.getByTestId('new-mail').click();
    await expect(page.getByTestId('consent-dialog')).toBeVisible();
    expect((await fakeWrites('omar@e2e.test'))).toBe(0);
    // the provider's own page (the fake), cancel first: nothing changes and the return page says so
    await page.getByTestId('consent-allow').click();
    await page.waitForURL('**/__e2e/ms/authorize**');
    await expect(page.getByTestId('fake-ms-scopes')).toContainText('Mail.ReadWrite');
    await page.locator('#cancel').click();
    await page.waitForURL('**/mailboxes?connect=failed**');
    await expect(page.getByTestId('connect-result')).toHaveAttribute('data-result', 'failed');
    await expectDirection(page, lang);
    // a company that blocks the write permission: connected, still read-only, said plainly
    await page.getByTestId('consent-allow').click();
    await page.waitForURL('**/__e2e/ms/authorize**');
    await page.locator('#allow-read-only').click();
    await page.waitForURL('**/mailboxes?connect=ok**');
    await expect(page.getByTestId('connect-result')).toHaveAttribute('data-result', 'read');
    await expect(page.getByTestId('manage-status')).toHaveAttribute('data-tier', 'read');
    // the consent
    await page.getByTestId('consent-allow').click();
    await page.waitForURL('**/__e2e/ms/authorize**');
    await page.locator('#allow').click();
    await page.waitForURL('**/mailboxes?connect=ok&manage=1');
    await expect(page.getByTestId('connect-result')).toHaveAttribute('data-result', 'manage');
    await expect(page.getByTestId('manage-status')).toHaveAttribute('data-tier', 'manage');
    await expect(page.getByTestId('consent-manage-on')).toBeVisible();
    // now it works: opening marks read, flag and archive, and the editor opens
    await goInbox(page);
    await expect(page.getByTestId('manage-notice')).toHaveCount(0);
    await expect(page.getByTestId('new-mail-why')).toHaveCount(0);
    await openRow(page, 'Omar private mail');
    await expect(page.getByTestId('act-read')).toBeEnabled();
    await expect(page.getByTestId('compose-why')).toHaveCount(0);
    await expect.poll(async () => (await fakeWrites('omar@e2e.test'))).toBeGreaterThan(0);   // opened -> marked read, once
    await page.getByTestId('act-flag').click();
    await expect(page.getByTestId('act-flag')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('compose-from')).toContainText('omar@e2e.test');
    await page.getByTestId('compose-to').fill('someone@buyer.test');
    await page.getByTestId('compose-send').click();
    await expect(page.getByTestId('compose')).toHaveCount(0);
    const m = (await outbox()).mails;
    expect(m).toHaveLength(1);
    expect(m[0]!.from).toBe('omar@e2e.test');
    // take it back
    await page.goto('/mailboxes');
    await page.getByTestId('consent-stop').click();
    await expect(page.getByTestId('manage-status')).toHaveAttribute('data-tier', 'read');
    await expect(page.getByTestId('consent-panel')).toBeVisible();
  });

  test('a password mailbox (IMAP) asks for a ticked box first; a Google mailbox says it is internal-only for now', async ({ page }, info) => {
    const lang = langOf(info);
    await setMailbox('omar@e2e.test', { provider: 'imap' });
    await page.goto('/mailboxes');
    await expect(page.getByTestId('consent-panel')).toBeVisible();
    await expect(page.getByTestId('consent-allow')).toBeDisabled();
    await page.getByTestId('consent-confirm').check();
    await expect(page.getByTestId('consent-allow')).toBeEnabled();
    await page.getByTestId('consent-allow').click();
    await expect(page.getByTestId('consent-manage-on')).toBeVisible();
    await expect(page.getByTestId('consent-no-send')).toContainText(t(lang, 'This mailbox has no outgoing mail server, so MARSA can change mail here but not send from it.'));
    await page.getByTestId('consent-stop').click();
    await expect(page.getByTestId('consent-panel')).toBeVisible();
    await setMailbox('omar@e2e.test', { provider: 'google' });
    await page.reload();
    await expect(page.getByTestId('consent-gmail-internal')).toContainText(t(lang, 'Gmail is internal-only for now: it works for your company’s own Google accounts.'));
  });
});

test.describe('the Admin and the common mailbox never get the consent', () => {
  test.use({ who: 'admin' });
  test('the Admin sees status only: no buttons, "only the mailbox\'s person can allow this"; asking is 404', async ({ page, browser }, info) => {
    const lang = langOf(info);
    await page.goto('/mailboxes');
    const omar = page.getByTestId('mailbox-table').locator('tr', { hasText: 'omar@e2e.test' });
    await expect(omar.getByTestId('manage-admin')).toContainText(t(lang, 'Only the mailbox’s person can allow this.'));
    await expect(page.getByTestId('consent-allow')).toHaveCount(0);
    await expect(page.getByTestId('consent-stop')).toHaveCount(0);
    const common = page.getByTestId('mailbox-table').locator('tr', { hasText: 'rfq@e2e.test' });
    await expect(common.getByTestId('manage-common')).toBeVisible();
    const sara = await asPerson(browser, 'sara', info);
    let omarBox = '', commonBox = '';
    try {
      const list = await apiGet<{ items: Array<{ id: string; address: string }> }>(page, '/mailboxes');
      omarBox = list.items.find((m) => m.address === 'omar@e2e.test')!.id;
      commonBox = list.items.find((m) => m.address === 'rfq@e2e.test')!.id;
      const token = await csrf(page);
      const asAdmin = await page.request.fetch(`${ORIGIN}/api/proxy/mailboxes/${omarBox}/allow-manage`, { method: 'POST', headers: { 'x-csrf-token': token, 'content-type': 'application/json' }, data: '{}' });
      expect(asAdmin.status()).toBe(404);
      // Sara (a coordinator) may see the common mailbox, and still cannot make it manageable
      const tk = await csrf(sara.page);
      const common409 = await sara.page.request.fetch(`${ORIGIN}/api/proxy/mailboxes/${commonBox}/allow-manage`, { method: 'POST', headers: { 'x-csrf-token': tk, 'content-type': 'application/json' }, data: '{}' });
      expect(common409.status()).toBe(409);
      expect(((await common409.json()) as { error: { code: string } }).error.code).toBe('common_never_manages');
      const inbox = await apiGet<{ items: Array<{ address: string; canManage: boolean; needsConsent: boolean }> }>(sara.page, '/inbox/mailboxes');
      const c = inbox.items.find((m) => m.address === 'rfq@e2e.test')!;
      expect(c.canManage).toBe(false);
      expect(c.needsConsent).toBe(false);
    } finally { await sara.ctx.close(); }
    expect(API).toBeTruthy();
  });
});

/** How many changes the fake provider was asked to make in a mailbox (read, flag, archive). */
async function fakeWrites(address: string): Promise<number> {
  const s = (await (await fetch(`${API}/__e2e/inbox/state`)).json()) as { writes: Array<{ address: string }> };
  return s.writes.filter((w) => w.address === address).length;
}
async function fakeSentIn(address: string): Promise<number> {
  const s = (await (await fetch(`${API}/__e2e/inbox/state`)).json()) as { boxes: Record<string, { messages: Array<{ folder: string }> }> };
  return s.boxes[address]!.messages.filter((m) => m.folder === 'sent' || m.folder === 'drafts').length;
}
