import { expect, test, asPerson } from './roles';
import { expectDirection, expectNoSidewaysScroll, type Lang } from './support';
import type { Locator, Page } from '@playwright/test';

// The inbox (step 3a), English and Arabic, against the fake mail provider (apps/api/src/modules/inbox/fake-inbox.ts, E2E_FAKE_MAIL): a seeded mailbox for Sara (manage tier), for Omar (read tier) and
// the common mailbox. GET /__e2e/inbox/state is the provider's own record of every mail's read state and of every change that was asked of it: the evidence for "read once" and "nothing marked".
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
interface State {
  boxes: Record<string, { unread: number; messages: Array<{ id: string; subject: string; folder: string; read: boolean; flagged: boolean }> }>;
  writes: Array<{ address: string; id: string; op: string }>; reads: { lists: number; opens: number; folders: number; attachments: number }; down: boolean;
}
const state = async (): Promise<State> => (await fetch(`${API}/__e2e/inbox/state`)).json() as Promise<State>;
const reset = async () => { await fetch(`${API}/__e2e/inbox/reset`, { method: 'POST' }); await fetch(`${API}/__e2e/inbox/down`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":false}' }); };
const flags = (s: State, address: string) => Object.fromEntries(s.boxes[address]!.messages.map((m) => [m.id, `${m.read ? 'r' : 'u'}${m.flagged ? 'f' : ''}:${m.folder}`]));

/** The newest mails of Sara's inbox, in the provider's order (newest first). */
const SARA_ORDER = ['Plain unread enquiry', 'Port schedule already read', 'Customs paperwork flagged', 'Re: Pricing for Jebel Ali', 'Documents attached', 'Offer with a picture', 'طلب عرض سعر شحن حاوية', 'Script payload test', 'Invitation: Weekly freight sync'];

// Nothing here counts on a constant: the unread count the provider holds is read from the provider's own state at the start of each test (`UNREAD0`), and rows are found by their own subject, never by their place.
// RFQ mail is bunched, one row per RFQ, so the number of rows the list must show is worked out from the provider's own pages (rowsExpected).
let UNREAD0 = 0;
const unreadOf = async () => (await state()).boxes['sara@e2e.test']!.unread;
/** The rows the list must show, worked out from the provider's own pages: one row per RFQ bunch, one per other mail (the RFQs other specs make from mail change which mails are bunched). */
async function rowsExpected(page: Page, firstPageOnly: boolean): Promise<number> {
  const box = ((await (await page.request.get('/api/proxy/inbox/mailboxes')).json()) as { items: Array<{ id: string; address: string }> }).items.find((m) => m.address === 'sara@e2e.test')!.id;
  let cursor: string | null = null, n = 0;
  const seen = new Set<string>();
  do {
    const r = await page.request.get(`/api/proxy/inbox/${box}/messages?folder=inbox${cursor ? `&cursor=${cursor}` : ''}`);
    const body = (await r.json()) as { items: Array<{ rfq?: { id: string } }>; nextCursor: string | null };
    for (const m of body.items) { if (!m.rfq) n++; else if (!seen.has(m.rfq.id)) { seen.add(m.rfq.id); n++; } }
    cursor = firstPageOnly ? null : body.nextCursor;
  } while (cursor);
  return n;
}
/** Asks for older mail until there is no more (51 mails are three pages). */
const loadAll = async (page: Page) => { for (let i = 0; i < 4 && (await page.getByTestId('older').count()); i++) { await page.getByTestId('older').click(); await page.waitForTimeout(400); } };
const rows = (page: Page) => page.getByTestId('mail-row');
const row = (page: Page, subject: string) => page.getByTestId('mail-row').filter({ hasText: subject }).first();
const open = async (page: Page, subject: string) => { await row(page, subject).click(); await expect(page.getByTestId('conversation')).toBeVisible(); await expect(page.locator('[data-own] iframe')).toBeVisible(); };
const ownFrame = (page: Page) => page.locator('[data-own]').frameLocator('iframe');
const go = async (page: Page) => { await page.goto('/inbox'); await expect(rows(page).first()).toBeVisible(); };
/** The text shown in the frame has been drawn (the moment the mail may be marked read). */
const frameText = (page: Page) => ownFrame(page).locator('body').innerText();
const badge = (page: Page) => page.getByTestId('unread-inbox');
const toCommon = async (page: Page) => { const sw = page.getByTestId('mailbox-switch'); await sw.selectOption({ label: (await sw.locator('option').allInnerTexts()).find((t) => t.includes('rfq@e2e.test'))! }); };

test.beforeEach(async () => { await reset(); UNREAD0 = await unreadOf(); });
test.afterAll(async () => { await reset(); });

test('the coordinator lands in the inbox; the board is gone from the rail (round 3.2: its lists are the smart folders) and its old address leads back here', async ({ page }, info) => {
  const lang = info.project.name as Lang;
  await page.goto('/');
  await page.waitForURL('**/inbox');
  await expectDirection(page, lang);
  await expect(page.locator('main h1')).toBeAttached();
  const rail = page.locator('nav.sidebar');
  await expect(rail.locator('a.side-link[href="/inbox"]')).toHaveAttribute('aria-current', 'page');
  await expect(rail.locator('a.side-link[href="/rfqs"]')).toHaveCount(0);
  await expect(page.getByTestId('smart-folders')).toBeVisible();
  await page.goto('/rfqs');
  await page.waitForURL('**/inbox');
});

test('the list is the mailbox\'s own order, its unread count equals the provider\'s, and older mail pages in', async ({ page }, info) => {
  const lang = info.project.name as Lang;
  await go(page);
  // the seeded mails are in the provider's order (newest first): each is found by its subject, and the order among them is the provider's own
  const subjects = await rows(page).locator('.subj').allInnerTexts();
  const at = SARA_ORDER.map((subject) => subjects.findIndex((x) => x.includes(subject)));
  expect(at.every((i) => i >= 0), `every seeded subject is in the list: ${JSON.stringify(at)}`).toBe(true);
  expect(at, 'the seeded mails keep the provider\'s order').toEqual([...at].sort((a, b) => a - b));
  expect(await rows(page).count()).toBe(await rowsExpected(page, true));
  const s = await state();
  await expect(badge(page)).toHaveText(String(s.boxes['sara@e2e.test']!.unread));
  expect(s.boxes['sara@e2e.test']!.unread).toBe(UNREAD0);   // the provider's own count, read at the start
  // unread: dot + bold; flagged and attachment marks; the sender's address on hover
  await expect(row(page, 'Plain unread enquiry')).toHaveAttribute('data-unread', '');
  await expect(row(page, 'Port schedule already read')).not.toHaveAttribute('data-unread', '');
  expect(await row(page, 'Plain unread enquiry').locator('.row-subject').evaluate((e) => getComputedStyle(e).fontWeight)).toBe('700');
  expect(await row(page, 'Plain unread enquiry').locator('.dot').evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await expect(row(page, 'Customs paperwork flagged').locator('.mark.flag')).toHaveCount(1);
  await expect(row(page, 'Documents attached').locator('.mark')).toHaveCount(1);
  await expect(row(page, 'Plain unread enquiry').locator('.row-from')).toHaveAttribute('title', 'layla@carrier-one.test');
  await expect(row(page, 'Plain unread enquiry').locator('time')).toHaveText(/\d/);
  // Scrolling loads older mail without clicking Show older.
  const firstPageCount = await rows(page).count();
  const list = page.getByTestId('mail-panel');
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect.poll(() => rows(page).count()).toBeGreaterThan(firstPageCount);
  await loadAll(page);
  await expect(rows(page)).toHaveCount(await rowsExpected(page, false));
  await expect(page.getByTestId('older')).toHaveCount(0);
  expect((await rows(page).locator('.subj').allInnerTexts()).some((x) => x.includes('Weekly rates bulletin 22'))).toBe(true);   // an old mail is found by its subject once the older pages are in
  // the chrome flips in Arabic: folders on the leading (right) side, the list in the middle, the conversation on the trailing side
  const f = (await page.locator('.inbox-folders').boundingBox())!, l = (await page.locator('.inbox-list').boundingBox())!, c = (await page.locator('.inbox-convo').boundingBox())!;
  if (lang === 'ar') { expect(f.x).toBeGreaterThan(l.x); expect(l.x).toBeGreaterThan(c.x); } else { expect(f.x).toBeLessThan(l.x); expect(l.x).toBeLessThan(c.x); }
  // there is no right-hand panel in this step: not even a blank gap (three areas only)
  expect(await page.getByTestId('inbox').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length)).toBe(3);
  await expectNoSidewaysScroll(page);
  expect((await state()).writes).toEqual([]);
});

test('no tabs any more: the smart folders (Needs me first) above the mail folders, and a search box', async ({ page }) => {
  await go(page);
  await expect(page.getByRole('tab')).toHaveCount(0);   // "To do" and "All" are gone (decision 62: "Needs me" is a filter and a smart folder)
  await expect(page.getByTestId('tab-todo')).toHaveCount(0);
  for (const f of ['needs_me', 'waiting_partners', 'waiting_customer']) await expect(page.getByTestId(`smart-${f}`)).toBeVisible();
  for (const k of ['inbox', 'sent', 'drafts', 'archive', 'junk']) await expect(page.getByTestId(`folder-${k}`)).toBeVisible();
  await expect(page.getByTestId('mail-search')).toBeVisible();
  // step 3c: the compose buttons are there (Reply, Reply all, Forward on a mail, New mail in the list header) but pressing none of them sends or changes anything: the only buttons that send are Send in an open editor
  await open(page, 'Plain unread enquiry');
  await expect(page.getByTestId('act-reply')).toBeVisible();
  await expect(page.getByTestId('act-replyAll')).toBeVisible();
  await expect(page.getByTestId('act-forward')).toBeVisible();
  await expect(page.getByTestId('new-mail')).toBeVisible();
  await expect(page.locator('main').getByRole('button', { name: /^(Send|إرسال)$/ })).toHaveCount(0);
  await expect(page.getByTestId('compose')).toHaveCount(0);
});

test('merely loading, scrolling, searching, switching folders and mailboxes, refreshing, hovering and moving the keyboard focus marks NOTHING read', async ({ page }) => {
  const before = await state();
  await go(page);
  await rows(page).nth(3).hover();
  await page.getByTestId('mail-list').evaluate((e) => { e.parentElement!.scrollTop = e.scrollHeight; });
  await loadAll(page);
  await expect(rows(page)).toHaveCount(await rowsExpected(page, false));
  // search (the provider's own), clear, an empty result
  await page.getByTestId('mail-search').fill('Pricing');
  await page.getByTestId('mail-search').press('Enter');
  const pricing = (await state()).boxes['sara@e2e.test']!.messages.filter((m) => m.folder === 'inbox' && /pricing/i.test(m.subject)).length;   // the provider's own record of what matches
  await expect(rows(page)).toHaveCount(pricing);
  await page.getByTestId('mail-search').fill('zzzzzz');
  await page.getByTestId('mail-search').press('Enter');
  await expect(page.locator('.empty-state')).toBeVisible();
  await page.getByTestId('mail-search').fill('');
  await page.getByTestId('mail-search').press('Enter');
  await expect(rows(page).first()).toBeVisible();
  // folders
  for (const k of ['sent', 'drafts', 'archive', 'junk', 'inbox']) { await page.getByTestId(`folder-${k}`).click(); await expect(page.getByTestId(`folder-${k}`)).toHaveAttribute('aria-current', 'true'); }
  await expect(rows(page).first()).toBeVisible();
  // mailboxes
  const sw = page.getByTestId('mailbox-switch');
  await toCommon(page);
  await expect(page.getByTestId('folder-inbox')).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
  await sw.selectOption({ label: 'sara@e2e.test' });
  await expect(row(page, 'Plain unread enquiry')).toBeVisible();
  // refresh, keyboard focus over rows (arrows, j and k)
  await page.getByTestId('refresh').click();
  await rows(page).first().focus();
  for (const key of ['ArrowDown', 'ArrowDown', 'j', 'k', 'ArrowUp']) await page.keyboard.press(key);
  await page.waitForTimeout(500);
  await expect(page.getByTestId('inbox')).not.toHaveAttribute('data-focus', '');
  const after = await state();
  expect(after.writes).toEqual([]);
  expect(flags(after, 'sara@e2e.test')).toEqual(flags(before, 'sara@e2e.test'));
  expect(flags(after, 'omar@e2e.test')).toEqual(flags(before, 'omar@e2e.test'));
  expect(flags(after, 'rfq@e2e.test')).toEqual(flags(before, 'rfq@e2e.test'));
  expect(after.reads.lists).toBeGreaterThan(5);   // and the provider WAS asked, so the check is not vacuous
});

test('opening a mail marks it read exactly once, after its body is shown, and the count drops', async ({ page }) => {
  await go(page);
  let shownAtCall: string | null = null;
  let calls = 0;
  await page.route('**/api/proxy/inbox/*/messages/*/read', async (route) => { calls++; shownAtCall = await frameText(page).catch(() => null); await route.continue(); });
  const first = await state();
  expect(first.boxes['sara@e2e.test']!.unread).toBe(UNREAD0);
  await open(page, 'Plain unread enquiry');
  await expect.poll(async () => (await state()).writes.length).toBe(1);
  expect((await state()).writes).toEqual([{ address: 'sara@e2e.test', id: 'm-plain', op: 'read' }]);
  expect(shownAtCall).toContain('Can you confirm the sailing');   // the body was on the screen when the call was made
  await expect(row(page, 'Plain unread enquiry')).not.toHaveAttribute('data-unread', '');
  await expect(badge(page)).toHaveText(String(UNREAD0 - 1));
  expect((await state()).boxes['sara@e2e.test']!.unread).toBe(UNREAD0 - 1);
  await expect(page.getByTestId('unread-said')).toContainText(String(UNREAD0 - 1));   // the change is announced (aria-live)
  expect(await page.getByTestId('unread-said').getAttribute('aria-live')).toBe('polite');
  // opening it again, another mail and back, and a reload: still exactly one call
  await open(page, 'Port schedule already read');   // already read: no call at all
  await open(page, 'Plain unread enquiry');
  await page.reload();
  await expect(rows(page).first()).toBeVisible();
  await open(page, 'Plain unread enquiry');
  await page.waitForTimeout(600);
  expect(calls).toBe(1);
  expect((await state()).writes).toHaveLength(1);
  // a second unread mail is a second call, and only for it
  await open(page, 'Documents attached');
  await expect.poll(async () => (await state()).writes.length).toBe(2);
  expect((await state()).writes[1]).toEqual({ address: 'sara@e2e.test', id: 'm-attach', op: 'read' });
  await expect(badge(page)).toHaveText(String(UNREAD0 - 2));
});

test('a thread shows every message oldest first, older ones folded; opening an older one by hand is a click on that message only', async ({ page }) => {
  await go(page);
  await open(page, 'Re: Pricing for Jebel Ali');   // the newest of the three (unread)
  await expect(page.getByTestId('msg')).toHaveCount(3);
  await expect(page.getByTestId('msg-fold')).toHaveCount(2);   // the two older ones are folded
  await expect(page.locator('[data-testid=msg]').last()).toHaveAttribute('data-own', '');
  await expect(page.getByTestId('convo-subject')).toContainText('Pricing for Jebel Ali');
  await expect(page.locator('[data-testid=msg]').first().getByTestId('msg-fold')).toContainText('Noor Salem');   // oldest first
  await expect.poll(async () => (await state()).writes.length).toBe(1);
  expect((await state()).writes[0]!.id).toBe('m-thread-3');
  await page.getByTestId('msg-fold').first().click();   // opening an older (already read) one calls nothing
  await expect(page.getByTestId('msg-fold')).toHaveCount(1);
  await page.getByTestId('msg-fold').first().click();
  await expect(page.getByTestId('msg-fold')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect((await state()).writes).toHaveLength(1);
  // the recipients (to, cc) are shown on the open message
  await expect(page.locator('[data-testid=msg]').nth(1)).toContainText('desk@e2e.test');
});

test('mark unread, flag and archive work and the list follows without a reload', async ({ page }) => {
  await go(page);
  await open(page, 'Port schedule already read');
  await expect(badge(page)).toHaveText(String(UNREAD0));
  await page.getByTestId('act-read').click();   // "Mark unread"
  await expect(row(page, 'Port schedule already read')).toHaveAttribute('data-unread', '');
  await expect(badge(page)).toHaveText(String(UNREAD0 + 1));
  await page.getByTestId('act-flag').click();
  await expect(row(page, 'Port schedule already read').locator('.mark.flag')).toHaveCount(1);
  await expect(page.getByTestId('act-flag')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('act-flag').click();
  await expect(row(page, 'Port schedule already read').locator('.mark.flag')).toHaveCount(0);
  await expect.poll(async () => (await state()).writes.map((w) => w.op)).toEqual(['unread', 'flag', 'unflag']);
  expect(flags(await state(), 'sara@e2e.test')['m-read']).toBe('u:inbox');
  // it stays unread: the mail the person marked unread is not marked read again by being on screen
  await page.waitForTimeout(500);
  expect((await state()).writes).toHaveLength(3);
  // archive
  await open(page, 'Customs paperwork flagged');
  await page.getByTestId('act-archive').click();
  await expect(row(page, 'Customs paperwork flagged')).toHaveCount(0);
  await expect(page.getByTestId('conversation')).toHaveAttribute('data-preview', '');
  expect(flags(await state(), 'sara@e2e.test')['m-flag']).toBe('rf:archive');
  await page.getByTestId('folder-archive').click();
  await expect(row(page, 'Customs paperwork flagged')).toBeVisible();
  expect((await state()).writes.map((w) => w.op)).toEqual(['unread', 'flag', 'unflag', 'archive']);
});

test('pictures from the internet are blocked until "Show images"', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('images.e2e.invalid')) asked.push(r.url()); });
  await go(page);
  await open(page, 'Offer with a picture');
  await expect(page.getByTestId('images-blocked')).toBeVisible();
  await expect(ownFrame(page).locator('img')).toHaveCount(0);
  expect(await ownFrame(page).locator('body').innerText()).toContain('Our new offer');
  expect(asked).toEqual([]);   // nothing was fetched from the sender
  const req = page.waitForRequest((r) => /\/messages\/m-remote\?images=1/.test(r.url()));
  await page.getByTestId('show-images').click();
  await req;
  await expect(ownFrame(page).locator('img[src^="https://images.e2e.invalid/"]')).toHaveCount(1);
  await expect(page.getByTestId('images-blocked')).toHaveCount(0);
  // a link shows where it really goes
  // (the picture that has just been shown can move the link under the pointer and end the hover: hover again until the address shows)
  await expect(async () => {
    await ownFrame(page).getByRole('link', { name: 'See the offer' }).hover();
    await expect(page.getByTestId('link-target')).toContainText('https://example.com/offer?utm=1', { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  expect(await ownFrame(page).getByRole('link', { name: 'See the offer' }).getAttribute('target')).toBe('_blank');
  expect(await ownFrame(page).getByRole('link', { name: 'See the offer' }).getAttribute('rel')).toMatch(/noopener/);
  expect(await ownFrame(page).getByRole('link', { name: 'See the offer' }).getAttribute('rel')).toMatch(/noreferrer/);
});

test('a script payload in a mail does not run', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
  await go(page);
  await open(page, 'Script payload test');
  await expect(ownFrame(page).locator('body')).toContainText('safe text');
  await ownFrame(page).locator('p', { hasText: 'safe text' }).click();   // an onclick would run here
  await page.waitForTimeout(500);
  expect(dialogs).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  const inner = await page.locator('[data-own] iframe').evaluate((f) => ({ pwned: (f as HTMLIFrameElement).contentWindow && ((f as HTMLIFrameElement).contentWindow as unknown as { __pwned?: number }).__pwned, html: (f as HTMLIFrameElement).contentDocument!.documentElement.outerHTML, sandbox: f.getAttribute('sandbox') }));
  expect(inner.pwned).toBeUndefined();
  expect(inner.html).not.toMatch(/<script|onerror|onclick|javascript:|<iframe/i);
  expect(inner.sandbox).not.toContain('allow-scripts');
});

test('attachments: names and sizes, pictures and PDFs can be viewed, and a download keeps its name', async ({ page }) => {
  await go(page);
  await open(page, 'Documents attached');
  const att = page.getByTestId('attachment');
  await expect(att).toHaveCount(2);
  await expect(att.nth(0)).toContainText('Booking-confirmation-4471.pdf');
  await expect(att.nth(1)).toContainText('cargo-photo.png');
  await expect(att.nth(1)).toContainText(/\d+(\.\d+)? B/);
  const [dl] = await Promise.all([page.waitForEvent('download'), att.nth(0).getByTestId('att-download').click()]);
  expect(dl.suggestedFilename()).toBe('Booking-confirmation-4471.pdf');
  const [dl2] = await Promise.all([page.waitForEvent('download'), att.nth(1).getByTestId('att-download').click()]);
  expect(dl2.suggestedFilename()).toBe('cargo-photo.png');
  // the PDF's view link opens a new tab; what it points at is inline and a PDF
  const view = att.nth(0).getByTestId('att-view');
  await expect(view).toHaveAttribute('target', '_blank');
  await expect(view).toHaveAttribute('rel', /noopener/);
  const r = await page.request.get((await view.getAttribute('href'))!);
  expect(r.status()).toBe(200);
  expect(r.headers()['content-type']).toBe('application/pdf');
  expect(r.headers()['content-disposition']).toMatch(/^inline/);
  const d = await page.request.get((await att.nth(0).getByTestId('att-download').getAttribute('href'))!);
  expect(d.headers()['content-disposition']).toMatch(/^attachment; filename="Booking-confirmation-4471.pdf"/);
  // the picture is shown on the page
  await att.nth(1).getByRole('button').click();
  await expect(att.nth(1).locator('img.att-picture')).toBeVisible();
  expect(await att.nth(1).locator('img.att-picture').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
  expect((await state()).writes.length).toBe(1);   // only the opening of the mail (read) was ever asked; attachments change nothing
});

test('a meeting invitation is an ordinary mail with a note (no calendar)', async ({ page }) => {
  await go(page);
  await open(page, 'Invitation: Weekly freight sync');
  await expect(page.getByTestId('invitation')).toBeVisible();
  await expect(page.getByRole('link', { name: /Outlook/ })).toHaveCount(0);   // the provider gave no web link, so there is none
});

test('an Arabic mail reads right to left and an English mail keeps its own direction, in either language of the screen', async ({ page }, info) => {
  const lang = info.project.name as Lang;
  await go(page);
  await open(page, 'طلب عرض سعر');
  const dirOf = (loc: Locator) => loc.evaluate((e) => getComputedStyle(e).direction);
  expect(await dirOf(ownFrame(page).locator('p').first())).toBe('rtl');
  expect(await ownFrame(page).locator('p').first().evaluate((e) => getComputedStyle(e).textAlign)).toMatch(/^(start|right)$/);
  await open(page, 'Plain unread enquiry');
  expect(await dirOf(ownFrame(page).locator('p').first())).toBe('ltr');
  // the list rows: the Arabic subject runs right to left inside its own row, the English one left to right
  expect(await dirOf(row(page, 'طلب عرض سعر').locator('.row-subject'))).toBe('rtl');
  expect(await dirOf(row(page, 'Plain unread enquiry').locator('.row-subject'))).toBe('ltr');
  // the chrome follows the screen's language
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  expect(await dirOf(page.locator('.inbox-folders'))).toBe(lang === 'ar' ? 'rtl' : 'ltr');
  await expectNoSidewaysScroll(page);
});

test('the keyboard: Tab reaches the list, arrows and j/k move along the rows without opening, Enter opens', async ({ page }) => {
  await go(page);
  await page.getByTestId('mail-search').focus();
  // Tab order: mailbox, folders, search, tab, refresh, then the list (one stop: the current row)
  for (let i = 0; i < 12 && !(await rows(page).first().evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(rows(page).first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(rows(page).nth(1)).toBeFocused();
  await page.keyboard.press('j');
  await expect(rows(page).nth(2)).toBeFocused();
  await page.keyboard.press('k');
  await expect(rows(page).nth(1)).toBeFocused();
  await expect(page.getByTestId('conversation')).toHaveAttribute('data-preview', '');
  expect((await state()).writes).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('conversation')).toBeVisible();
  await expect(page.getByTestId('convo-subject')).toContainText('Port schedule already read');
  await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'true');
});

test('a mailbox connected read-only: the buttons are off, the reason is shown, and nothing is ever marked', async ({ browser }, info) => {
  const o = await asPerson(browser, 'omar', info);
  try {
    await o.page.goto('/inbox');
    await expect(rows(o.page).first()).toBeVisible();
    await expect(o.page.getByTestId('read-only-note')).toBeVisible();
    await open(o.page, 'Omar private mail');
    for (const id of ['act-read', 'act-flag', 'act-archive']) await expect(o.page.getByTestId(id)).toBeDisabled();
    await expect(o.page.getByTestId('ro-why')).toBeVisible();
    await expect(o.page.getByTestId('act-flag')).toHaveAttribute('aria-describedby', 'ro-why');
    await o.page.waitForTimeout(600);
    await expect(row(o.page, 'Omar private mail')).toHaveAttribute('data-unread', '');   // opening it marked nothing: the mailbox is read-only
    await expect(o.page.getByTestId('act-error')).toHaveCount(0);   // and nothing alarming is said
    expect((await state()).writes).toEqual([]);
    expect(flags(await state(), 'omar@e2e.test')['o-1']).toBe('u:inbox');
  } finally { await o.ctx.close(); }
});

test('the common mailbox is read-only for everyone: opening a mail there marks nothing', async ({ page }) => {
  await go(page);
  await toCommon(page);
  await expect(row(page, 'Common mailbox request')).toBeVisible();
  await expect(page.getByTestId('read-only-note')).toBeVisible();
  await open(page, 'Common mailbox request');
  await expect(page.getByTestId('act-archive')).toBeDisabled();
  await page.waitForTimeout(600);
  expect((await state()).writes).toEqual([]);
  expect(flags(await state(), 'rfq@e2e.test')['c-1']).toBe('u:inbox');
});

test('another person\'s mailbox is not offered, and its address in the API is "not found"', async ({ page, browser }, info) => {
  const omar = await asPerson(browser, 'omar', info);
  let omarBox = '';
  try {
    const r = await omar.page.request.get('/api/proxy/inbox/mailboxes');
    const list = ((await r.json()) as { items: Array<{ id: string; address: string }> }).items;
    omarBox = list.find((m) => m.address === 'omar@e2e.test')!.id;
    expect(list.map((m) => m.address).sort()).toEqual(['omar@e2e.test', 'rfq@e2e.test']);
  } finally { await omar.ctx.close(); }
  await go(page);
  const offered = await page.getByTestId('mailbox-switch').locator('option').allInnerTexts();
  expect(offered.join(' ')).not.toContain('omar@e2e.test');
  expect(offered.join(' ')).toContain('sara@e2e.test');
  for (const p of ['folders', 'messages', 'messages/o-1', 'threads/ot-1']) expect((await page.request.get(`/api/proxy/inbox/${omarBox}/${p}`)).status(), p).toBe(404);
  expect((await page.request.get(`/api/proxy/inbox/${omarBox}/messages/o-1/attachments/x`)).status()).toBe(404);
  const token = ((await (await page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
  for (const op of ['read', 'unread', 'flag', 'unflag', 'archive']) expect((await page.request.post(`/api/proxy/inbox/${omarBox}/messages/o-1/${op}`, { headers: { 'x-csrf-token': token } })).status(), op).toBe(404);
  expect((await state()).writes).toEqual([]);
});

for (const who of ['admin', 'owner', 'mina'] as const) {
  test(`${who}: no inbox in the rail, the page is not found, the API says no (${who})`, async ({ browser }, info) => {
    const p = await asPerson(browser, who, info);
    try {
      await p.page.goto(who === 'owner' ? '/reports' : who === 'admin' ? '/team' : '/rfqs');
      await expect(p.page.locator('nav.sidebar a[href="/inbox"]')).toHaveCount(0);   // (the brand link goes to their own home, not here)
      const r = await p.page.goto('/inbox');
      expect(r?.status()).toBe(404);
      await expect(p.page.locator('main h1')).toBeVisible();
      await expect(p.page.getByTestId('inbox')).toHaveCount(0);
      expect([403, 404]).toContain((await p.page.request.get('/api/proxy/inbox/mailboxes')).status());
    } finally { await p.ctx.close(); }
  });
}

test('when the provider is down the list says so plainly, and Try again works once it is back', async ({ page }, info) => {
  const lang = info.project.name as Lang;
  await fetch(`${API}/__e2e/inbox/down`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":true}' });
  await page.goto('/inbox');
  const err = page.getByTestId('list-error');
  await expect(err).toBeVisible();
  if (lang === 'en') await expect(err).toContainText('Your mailbox did not answer, so nothing could be shown. Nothing was lost: try again in a minute.');
  else { await expect(err).toContainText(/[؀-ۿ]/); await expect(err).not.toContainText('did not answer'); }
  await fetch(`${API}/__e2e/inbox/down`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":false}' });
  await err.getByRole('button').click();
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByTestId('list-error')).toHaveCount(0);
  expect((await state()).writes).toEqual([]);
});

test('an empty search says so plainly', async ({ page }) => {
  await go(page);
  await page.getByTestId('mail-search').fill('nothing-like-this');
  await page.getByTestId('mail-search').press('Enter');
  await expect(page.locator('.empty-state')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test('accessibility: named regions, big enough targets, a visible focus ring, and the unread count is a polite live region', async ({ page }) => {
  await go(page);
  await expect(page.getByRole('navigation', { name: /^(Folders|المجلدات)$/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /^(Mail list|قائمة البريد)$/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /^(Mailboxes and folders|صناديق البريد والمجلدات)$/ })).toBeVisible();
  for (const loc of [page.getByTestId('folder-inbox'), rows(page).first(), page.getByTestId('refresh'), page.getByTestId('mailbox-switch'), page.getByTestId('mail-search')]) expect((await loc.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await rows(page).first().focus();
  await page.keyboard.press('ArrowDown');
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement as HTMLElement); return { w: s.outlineWidth, st: s.outlineStyle }; });
  expect(ring).toEqual({ w: '3px', st: 'solid' });
  await open(page, 'Plain unread enquiry');
  for (const id of ['act-read', 'act-flag', 'act-archive']) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByTestId('mail-frame').first()).toHaveAttribute('title', /.+/);   // the frame is named
  await expect(page.getByTestId('unread-said')).toHaveAttribute('role', 'status');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 800 } });
  test('the list and the conversation are two screens with a back button', async ({ page }) => {
    await page.goto('/inbox');
    await expect(rows(page).first()).toBeVisible();
    await expect(page.getByTestId('convo-empty')).toBeHidden();
    await expectNoSidewaysScroll(page);
    await row(page, 'Port schedule already read').click();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await expect(page.getByTestId('mail-list')).toBeHidden();
    await expect(page.getByTestId('back-to-list')).toBeVisible();
    await expect(page.locator('[data-own] iframe')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByTestId('back-to-list').click();
    await expect(page.getByTestId('mail-list')).toBeVisible();
    await expect(page.getByTestId('conversation')).toHaveCount(0);
  });
});
