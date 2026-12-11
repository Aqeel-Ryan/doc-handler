import { expect, test } from './roles';
import type { Locator, Page } from '@playwright/test';
import { flagsOf, goInbox, resetFake, rowOf, rows, state } from './inbox-support';
import { langOf } from './intake-support';

// Round 3.1, Outlook parity (decision 59) for the list, the layout, folders and the keyboard, against the fake mail provider (apps/api/src/modules/inbox/fake-inbox.ts). English first (decision 52):
// this spec is not on the Arabic short list. The provider's own record (GET /__e2e/inbox/state) is the evidence: decision 31 holds throughout (selecting, moving, filtering, sorting, searching and
// moving mail mark NOTHING read; only Q / Mark as read or the body being shown does).
const SARA = 'sara@e2e.test';
const UNREAD = 'Plain unread enquiry';
const READ = 'Port schedule already read';
const FLAGGED = 'Customs paperwork flagged';
const FILES = 'Documents attached';

test.beforeEach(async ({ page: _page }, info) => { test.skip(langOf(info) === 'ar', 'English first (decision 52)'); await resetFake(); });
test.afterAll(async () => { await resetFake(); });

const msgOf = async (subject: string) => (await state()).boxes[SARA]!.messages.find((m) => m.subject === subject)!;
const focusRow = async (page: Page, subject: string) => { await rowOf(page, subject).focus(); await expect(rowOf(page, subject)).toBeFocused(); };
const nothingOpened = async (page: Page) => { await expect(page.locator('[data-testid="conversation"]:not([data-preview])')).toHaveCount(0); };
const box = async (l: Locator) => (await l.boundingBox())!;

test('panes: the borders are separators that the keyboard and the mouse move; the folder pane hides; the reading pane goes to the bottom; density; all kept after a reload, and only layout is kept', async ({ page }) => {
  await goInbox(page);
  const split = page.getByTestId('split-list');
  await expect(split).toHaveAttribute('role', 'separator');
  await expect(page.getByTestId('split-folders')).toHaveAttribute('role', 'separator');
  const w0 = (await box(page.locator('.inbox-list'))).width;
  const v0 = Number(await split.getAttribute('aria-valuenow'));
  await split.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(split).toHaveAttribute('aria-valuenow', String(v0 + 32));
  expect((await box(page.locator('.inbox-list'))).width).toBeGreaterThan(w0 + 20);
  // the mouse: drag the folder border 60 px
  const fs = await box(page.getByTestId('split-folders'));
  const fw0 = (await box(page.locator('.inbox-folders'))).width;
  await page.mouse.move(fs.x + fs.width / 2, fs.y + 200);
  await page.mouse.down();
  await page.mouse.move(fs.x + fs.width / 2 + 60, fs.y + 200, { steps: 5 });
  await page.mouse.up();
  expect((await box(page.locator('.inbox-folders'))).width).toBeGreaterThan(fw0 + 40);
  // hide the folder pane, reading pane at the bottom, compact
  await page.getByTestId('folders-toggle').click();
  await expect(page.locator('.inbox-folders')).toBeHidden();
  await page.getByTestId('view-menu').click();
  await page.getByTestId('reading-bottom').click();
  await page.getByTestId('view-menu').click();
  await page.getByTestId('density-compact').click();
  await expect(page.getByTestId('inbox')).toHaveAttribute('data-reading', 'bottom');
  await expect(page.getByTestId('inbox')).toHaveAttribute('data-density', 'compact');
  await page.reload();
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByTestId('inbox')).toHaveAttribute('data-folders', 'hidden');
  await expect(page.getByTestId('inbox')).toHaveAttribute('data-reading', 'bottom');
  await expect(page.getByTestId('inbox')).toHaveAttribute('data-density', 'compact');
  const l = await box(page.locator('.inbox-list')), c = await box(page.locator('.inbox-convo'));
  expect(c.y).toBeGreaterThan(l.y + l.height - 4);   // the reading pane is under the list
  await expect(page.getByTestId('split-list')).toHaveAttribute('aria-orientation', 'horizontal');
  // what the browser keeps is layout only: no subject, no address
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('marsa.inbox')).map((k) => localStorage.getItem(k)).join(' '));
  expect(kept).not.toMatch(/@|Plain unread|Port schedule|enquiry/i);
  // back to the defaults (shown, right, cozy)
  await page.getByTestId('folders-toggle').click();
  await page.getByTestId('view-menu').click();
  await page.getByTestId('reading-right').click();
  await page.getByTestId('view-menu').click();
  await page.getByTestId('density-cozy').click();
  await expect(page.getByTestId('inbox')).toHaveAttribute('data-folders', 'shown');
  expect((await state()).writes).toEqual([]);
});

test('multi-select: Ctrl+click, Shift+click, select all and Esc select without opening or marking anything; the bulk bar flags and marks read', async ({ page }) => {
  const before = await state();
  await goInbox(page);
  await rowOf(page, UNREAD).click({ modifiers: ['ControlOrMeta'] });
  await rowOf(page, FLAGGED).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('bulk-bar')).toBeVisible();
  await expect(page.getByTestId('bulk-count')).toContainText('2');
  await nothingOpened(page);
  // Shift+click: a range from the last clicked
  await rowOf(page, FILES).click({ modifiers: ['Shift'] });
  expect(await page.locator('[data-testid="mail-row"][data-checked]').count()).toBeGreaterThanOrEqual(2);
  // select all, then Esc lets go
  await page.getByTestId('select-all').check();
  await expect(page.locator('[data-testid="mail-row"][data-checked]')).toHaveCount(await rows(page).count());
  await rows(page).first().focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('bulk-bar')).toHaveCount(0);
  await nothingOpened(page);
  let s = await state();
  expect(s.writes).toEqual([]);
  expect(flagsOf(s, SARA)).toEqual(flagsOf(before, SARA));
  // the bulk bar
  await rowOf(page, UNREAD).click({ modifiers: ['ControlOrMeta'] });
  await rowOf(page, READ).click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId('bulk-flag').click();
  await expect.poll(async () => (await msgOf(UNREAD)).flagged).toBe(true);
  expect((await msgOf(READ)).flagged).toBe(true);
  await expect(page.getByTestId('bulk-count')).toContainText('2');   // the selection stays after a bulk action (a second Ctrl+click would take the rows out of it)
  await page.getByTestId('bulk-read').click();
  await expect.poll(async () => (await msgOf(UNREAD)).read).toBe(true);
  s = await state();
  expect(s.boxes[SARA]!.messages.filter((m) => m.subject !== UNREAD && m.subject !== READ).map((m) => `${m.id}:${m.read}`))
    .toEqual(before.boxes[SARA]!.messages.filter((m) => m.subject !== UNREAD && m.subject !== READ).map((m) => `${m.id}:${m.read}`));   // nothing else changed
});

test('the keyboard: arrows move without opening, Shift+arrows extend, Q and U mark, Insert flags, Shift+? lists the keys, Alt+Q searches; turned off from the View menu', async ({ page }) => {
  await goInbox(page);
  await focusRow(page, UNREAD);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('k');
  await expect(rowOf(page, UNREAD)).toBeFocused();
  await page.keyboard.press('End');
  await expect(rows(page).last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(rows(page).first()).toBeFocused();
  await nothingOpened(page);
  expect((await state()).writes).toEqual([]);
  await focusRow(page, UNREAD);
  // Shift+Down: the selection grows (and still nothing is opened or marked)
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.getByTestId('bulk-count')).toContainText('2');
  await nothingOpened(page);
  expect((await state()).writes).toEqual([]);
  // Q marks the selection read (the person's own key), U marks it unread again, Insert flags
  await page.keyboard.press('q');
  await expect.poll(async () => (await msgOf(UNREAD)).read).toBe(true);
  await focusRow(page, UNREAD);
  await page.keyboard.press('u');
  await expect.poll(async () => (await msgOf(UNREAD)).read).toBe(false);
  await focusRow(page, UNREAD);
  await page.keyboard.press('Insert');
  await expect.poll(async () => (await msgOf(UNREAD)).flagged).toBe(true);
  // Shift+? and Esc
  await focusRow(page, UNREAD);
  await page.keyboard.press('Shift+?');
  await expect(page.getByTestId('shortcuts-dialog')).toBeVisible();
  await expect(page.getByTestId('browser-keeps')).toContainText('Ctrl+N');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shortcuts-dialog')).toHaveCount(0);
  // Alt+Q puts the focus in the search box; letters typed there are text, not shortcuts
  await page.keyboard.press('Alt+KeyQ');
  await expect(page.getByTestId('mail-search')).toBeFocused();
  await page.keyboard.type('qeu');
  await expect(page.getByTestId('mail-search')).toHaveValue('qeu');
  // shortcuts off: Q does nothing
  await page.getByTestId('view-menu').click();
  await page.getByTestId('view-shortcuts').click();
  await focusRow(page, READ);
  const n = (await state()).writes.length;
  const readBefore = (await msgOf(READ)).read;
  await page.keyboard.press('u');
  await page.waitForTimeout(400);
  expect((await state()).writes.length).toBe(n);
  expect((await msgOf(READ)).read).toBe(readBefore);   // U did nothing (the earlier Q and U went to the two selected rows, so READ's state is whatever they left)
  await page.getByTestId('view-menu').click();
  await page.getByTestId('view-shortcuts').click();
});

test('E archives, the NEXT row is focused but not opened (decision 31), and Undo puts the mail back', async ({ page }) => {
  await goInbox(page);
  const ids = await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
  const at = ids.indexOf(await rowOf(page, UNREAD).getAttribute('data-id'));
  const nextId = ids[at + 1]!;
  const nextBefore = (await state()).boxes[SARA]!.messages.find((m) => m.id === nextId)!;
  const firstSubject = UNREAD;
  await focusRow(page, UNREAD);
  await page.keyboard.press('e');
  await expect(page.getByTestId('undo-toast')).toBeVisible();
  await expect.poll(async () => (await state()).boxes[SARA]!.messages.find((m) => m.subject === firstSubject)?.folder).toBe('archive');
  await expect(rows(page).nth(at)).toHaveAttribute('data-id', nextId);
  await expect(rows(page).nth(at)).toBeFocused();
  await nothingOpened(page);
  expect((await state()).boxes[SARA]!.messages.find((m) => m.id === nextId)!.read).toBe(nextBefore.read);   // the next mail was not opened, so not marked
  await page.getByTestId('undo-move').click();
  await expect.poll(async () => (await state()).boxes[SARA]!.messages.find((m) => m.subject === firstSubject)?.folder).toBe('inbox');
  await expect(rowOf(page, firstSubject)).toBeVisible();
});

test('the right-click menu (and Shift+F10): Delete moves to Deleted with Undo; Move to… picks a folder; hover actions flag and delete', async ({ page }) => {
  await goInbox(page);
  await rowOf(page, READ).click({ button: 'right' });
  const menu = page.getByTestId('row-menu');
  await expect(menu).toBeVisible();
  for (const id of ['rm-reply', 'rm-replyAll', 'rm-forward', 'rm-unread', 'rm-flag', 'rm-archive', 'rm-delete', 'rm-move']) await expect(menu.getByTestId(id)).toBeVisible();
  await nothingOpened(page);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // Shift+F10 on the focused row, then Delete
  await focusRow(page, READ);
  await page.keyboard.press('Shift+F10');
  await expect(page.getByTestId('row-menu')).toBeVisible();
  await page.getByTestId('rm-delete').click();
  await expect.poll(async () => (await msgOf(READ)).folder).not.toBe('inbox');
  await expect(rowOf(page, READ)).toHaveCount(0);
  await page.getByTestId('undo-move').click();
  await expect.poll(async () => (await msgOf(READ)).folder).toBe('inbox');
  // Move to… → Archive
  await rowOf(page, FILES).click({ button: 'right' });
  await page.getByTestId('rm-move').click();
  await expect(page.getByTestId('move-dialog')).toBeVisible();
  await page.getByTestId('move-dialog').locator('[data-testid="move-target"][data-kind="archive"]').click();
  await expect.poll(async () => (await msgOf(FILES)).folder).toBe('archive');
  // hover: flag, then delete
  await rowOf(page, UNREAD).hover();
  await rowOf(page, UNREAD).locator('xpath=..').getByTestId('row-flag').click();
  await expect.poll(async () => (await msgOf(UNREAD)).flagged).toBe(true);
  expect((await msgOf(UNREAD)).read).toBe(false);   // hovering and flagging do not read
  await rowOf(page, UNREAD).hover();
  await rowOf(page, UNREAD).locator('xpath=..').getByTestId('row-delete').click();
  await expect.poll(async () => (await msgOf(UNREAD)).folder).not.toBe('inbox');
  expect((await msgOf(UNREAD)).read).toBe(false);
});

test('dragging a row onto a folder moves it there', async ({ page }) => {
  await goInbox(page);
  await rowOf(page, FILES).dragTo(page.getByTestId('folder-archive'));
  await expect.poll(async () => (await msgOf(FILES)).folder).toBe('archive');
  await expect(page.getByTestId('undo-toast')).toBeVisible();
  await expect(rowOf(page, FILES)).toHaveCount(0);
});

test('folders: favorites at the top; New folder, a subfolder, Rename, Add to Favorites, Delete for own folders only', async ({ page }) => {
  await goInbox(page);
  await expect(page.getByTestId('favorites')).toBeVisible();
  await expect(page.getByTestId('fav-inbox')).toBeVisible();
  await expect(page.getByTestId('fav-sent')).toBeVisible();
  // a default folder cannot be renamed or deleted
  await page.getByTestId('folder-inbox').click({ button: 'right' });
  await expect(page.getByTestId('folder-menu')).toBeVisible();
  await expect(page.getByTestId('fm-rename')).toHaveCount(0);
  await expect(page.getByTestId('fm-delete')).toHaveCount(0);
  await expect(page.getByTestId('fm-new-sub')).toBeVisible();
  await page.keyboard.press('Escape');
  // new folder
  const name = `Clients ${Date.now() % 100000}`;
  await page.getByTestId('folder-new').click();
  await page.getByTestId('folder-name-input').fill(name);
  await page.getByTestId('folder-name-save').click();
  await expect(page.getByTestId('folder-other').filter({ hasText: name })).toBeVisible();
  const fid = await page.getByTestId('folder-other').filter({ hasText: name }).getAttribute('data-folder-id');
  const mine = page.locator(`[data-testid="folder-other"][data-folder-id="${fid}"]`);   // by id: the subfolder's name ("Parent / Sub") holds the parent's text too
  // a subfolder, shown nested and folded with the arrow keys
  await mine.click({ button: 'right' });
  await page.getByTestId('fm-new-sub').click();
  await page.getByTestId('folder-name-input').fill(`${name} sub`);
  await page.getByTestId('folder-name-save').click();
  await expect(page.getByTestId('folder-other').filter({ hasText: `${name} sub` })).toBeVisible();
  await mine.focus();
  await expect(mine).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(mine).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('folder-other').filter({ hasText: `${name} sub` })).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('folder-other').filter({ hasText: `${name} sub` })).toBeVisible();
  // rename
  await mine.click({ button: 'right' });
  await page.getByTestId('fm-rename').click();
  await page.getByTestId('folder-name-input').fill(`${name} renamed`);
  await page.getByTestId('folder-name-save').click();
  const renamed = mine;
  await expect(renamed).toContainText(`${name} renamed`);
  // favorites (kept after a reload)
  await renamed.click({ button: 'right' });
  await page.getByTestId('fm-favorite').click();
  await expect(page.getByTestId('favorites').getByText(`${name} renamed`)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('favorites').getByText(`${name} renamed`)).toBeVisible();
  // delete
  await mine.click({ button: 'right' });
  await page.getByTestId('fm-delete').click();
  await expect(page.getByTestId('folder-delete-dialog')).toBeVisible();
  await page.getByTestId('folder-delete-confirm').click();
  await expect(mine).toHaveCount(0);
});

test('Filter and Sort: Unread, Flagged, Has files, by subject; nothing is opened or marked', async ({ page }) => {
  const before = await state();
  await goInbox(page);
  await page.getByTestId('list-filter').click();
  await page.getByTestId('list-filter-unread').click();
  await expect(rowOf(page, UNREAD)).toBeVisible();
  await expect(rowOf(page, READ)).toHaveCount(0);
  for (const r of await rows(page).all()) await expect(r).toHaveAttribute('data-unread', '');
  await page.getByTestId('list-filter').click();
  await page.getByTestId('list-filter-flagged').click();
  await expect(rowOf(page, FLAGGED)).toBeVisible();
  for (const r of await rows(page).all()) await expect(r.locator('.mark.flag')).toHaveCount(1);
  await page.getByTestId('list-filter').click();
  await page.getByTestId('list-filter-has_files').click();
  await expect(rowOf(page, FILES)).toBeVisible();
  await page.getByTestId('list-filter').click();
  await page.getByTestId('list-filter-all').click();
  await page.getByTestId('list-sort').click();
  await page.getByTestId('list-sort-subject').click();
  await expect(page.getByTestId('list-sort')).toContainText('Subject');
  // the list is read again for the new order: wait for it (the rows are briefly gone while it loads)
  await expect.poll(async () => {
    const subjects = (await rows(page).locator('.subj').allInnerTexts()).map((x) => x.trim().toLowerCase());
    if (subjects.length <= 3) return `only ${subjects.length} rows`;
    if (await page.getByTestId('sorted-page-note').count()) return 'sorted';
    const sorted = [...subjects].sort((a, b) => a.localeCompare(b));
    return JSON.stringify(subjects.slice(0, 5)) === JSON.stringify(sorted.slice(0, 5)) ? 'sorted' : subjects.slice(0, 5).join(' | ');
  }).toBe('sorted');
  await nothingOpened(page);
  const after = await state();
  expect(after.writes).toEqual([]);
  expect(flagsOf(after, SARA)).toEqual(flagsOf(before, SARA));
});

test('search: the filters panel, all folders, the results say their scope; Esc leaves the search', async ({ page }) => {
  await goInbox(page);
  await page.getByTestId('search-filters-toggle').click();
  await expect(page.getByTestId('search-filters')).toBeVisible();
  await page.getByTestId('sf-subject').fill('Pricing');
  await page.getByTestId('sf-scope-all').check();
  await page.getByTestId('sf-apply').click();
  await expect(page.getByTestId('search-scope')).toHaveAttribute('data-scope', 'all');
  await expect(page.getByTestId('search-scope')).toContainText('all folders');
  await expect(rowOf(page, 'Pricing')).toBeVisible();
  await page.getByTestId('mail-search').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-scope')).toHaveCount(0);
  await expect(rowOf(page, UNREAD)).toBeVisible();
  expect((await state()).writes).toEqual([]);
});

test('Shift+Enter opens the mail in its own window (ids only in the address) and selects or marks nothing here', async ({ page }) => {
  await goInbox(page);
  await focusRow(page, READ);
  const id = await rowOf(page, READ).getAttribute('data-id');
  const [win] = await Promise.all([page.context().waitForEvent('page'), page.keyboard.press('Shift+Enter')]);
  await win.waitForLoadState();
  expect(win.url()).toContain('/inbox/read?');
  expect(win.url()).toContain(`id=${encodeURIComponent(id!)}`);
  expect(win.url()).not.toMatch(/subject|Port/i);
  await nothingOpened(page);
  await win.close();
});
