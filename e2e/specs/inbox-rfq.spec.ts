import { expect, test, asPerson } from './roles';
import type { Page } from '@playwright/test';
import { AR } from '../../apps/web/lib/ar-strings';
import { apiGet } from './intake-support';
import { deliver } from './journey-support';
import { expectDirection, expectNoSidewaysScroll, type Lang } from './support';
import { arrive, findRow, flagsOf, goInbox, mailboxIdOf, resetFake, resetLooked, rfqOfCustomer, rowOf, rows, state } from './inbox-support';

// Step 3b, the web: RFQ chips and bunches, the "What Aqeel found" panel, Possible RFQs, To do, new mail, Open in Outlook, mood labels and the PDF "View" check. English and Arabic, against the fake
// mail provider (apps/api/src/modules/inbox/fake-inbox.ts) and the RFQs e2e/seed.ts made for it. Words are taken from the Arabic table the app uses, so a wrong key fails here too.
const API_INBOX = '/inbox';
const lang = (info: { project: { name: string } }): Lang => (info.project.name === 'ar' ? 'ar' : 'en');
const word = (l: Lang, en: string) => (l === 'ar' ? AR[en] ?? `MISSING:${en}` : en);

test.beforeEach(async () => { await resetFake(); await resetLooked(); });
test.afterAll(async () => { await resetFake(); });

/** The bunch row of this language's seeded RFQ. */
const bunchRow = (page: Page, l: Lang) => rowOf(page, `(bunch ${l})`);
const panel = (page: Page) => page.getByTestId('rfq-panel');
const open = async (page: Page, text: string) => { const r = await findRow(page, text); await r.click(); await expect(page.getByTestId('conversation')).toBeVisible(); return r; };

test.describe('RFQ mail in the list', () => {
  test('RFQ mail is ONE row per RFQ with its chip; ordinary mail has nothing extra and keeps the mailbox order; bunch and ordinary rows interleave by time', async ({ page }, info) => {
    const l = lang(info);
    const rfq = await (async () => { await page.goto('/inbox'); return rfqOfCustomer(page, `Bunch Trading ${l}`); })();
    await expect(rows(page).first()).toBeVisible();
    // two mails of the RFQ are in the inbox (the customer's and the partner's), one row stands for both
    await expect(rows(page).filter({ hasText: `(bunch ${l})` })).toHaveCount(1);
    const b = bunchRow(page, l);
    await expect(b).toHaveAttribute('data-kind', 'bunch');
    const chip = b.getByTestId('rfq-chip');
    await expect(chip).toContainText(rfq.reference);
    await expect(chip).toContainText(word(l, 'Partner'));   // the role of the newest mail (the partner's reply)
    await expect(chip).toContainText(word(l, 'Open'));      // the RFQ's state
    // the count is the server's true number from rfq_mail_ref (the seeded RFQ holds 4 mails in Sara's mailbox and 1 in a colleague's), not the 2 that happen to be on this page
    await expect(b.getByTestId('bunch-count')).toHaveText(/^(4 mails|4 رسائل).*(1 more in other mailboxes|1 أخرى في صناديق بريد أخرى)$/);
    // the newest mail stands for the bunch: its sender and subject
    await expect(b.locator('.row-from')).toHaveText('Wei Rates');
    await expect(b.locator('.subj')).toContainText(`Re: Quotation request 2x40HC Shanghai to Hamad (bunch ${l})`);
    // the chip's reference is isolated left to right even in Arabic
    expect(await chip.locator('bdi').first().getAttribute('dir')).toBe('ltr');
    // ordinary mail: no chip, no mark, never grouped, in the mailbox's own order
    const plain = rowOf(page, 'Port schedule already read');
    await expect(plain).toHaveAttribute('data-kind', 'mail');
    await expect(plain.getByTestId('rfq-chip')).toHaveCount(0);
    await expect(plain.getByTestId('possible-mark')).toHaveCount(0);
    await expect(rowOf(page, 'Plain unread enquiry').getByTestId('rfq-chip')).toHaveCount(0);
    const subjects = await rows(page).locator('.subj').allInnerTexts();
    const at = (t: string) => subjects.findIndex((s) => s.includes(t));
    expect(at('Port schedule already read')).toBeGreaterThan(at('Plain unread enquiry'));
    expect(at('Customs paperwork flagged')).toBeGreaterThan(at('Port schedule already read'));
    // interleaving by the latest time: the bunch (newest mail 115 minutes ago) sits after the mails of 85, 95 and 105 minutes and before the mail of 135
    expect(at(`(bunch ${l})`)).toBeGreaterThan(at('Invitation from Microsoft 365'));
    expect(at(`(bunch ${l})`)).toBeLessThan(at(`(make ${l})`));
    expect(at('Invitation: Weekly freight sync')).toBeLessThan(at('PDF files for viewing'));
    // the customer's own mail of the RFQ is NOT a separate row
    expect(subjects.filter((s) => s.includes(`Quotation request 2x40HC Shanghai to Hamad (bunch ${l})`) && !s.startsWith('Re:'))).toEqual([]);
    expect((await state()).writes).toEqual([]);
  });

  test('opening a bunch shows the merged conversation, oldest first: other mailbox without content, "no longer in the mailbox", role chips; only the opened mail is marked read', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    await bunchRow(page, l).click();
    const convo = page.getByTestId('conversation');
    await expect(convo).toHaveAttribute('data-bunch', '');
    const rfq = await rfqOfCustomer(page, `Bunch Trading ${l}`);
    await expect(page.getByTestId('bunch-ref')).toHaveText(rfq.reference);
    await expect(page.getByTestId('msgs').locator('li.msg[data-role]')).toHaveCount(3);   // the customer's, the partner's and the one we sent
    // oldest first among the mails that can be shown
    expect(await page.getByTestId('msgs').locator('li.msg[data-role]').evaluateAll((els) => els.map((e) => e.getAttribute('data-role')))).toEqual(['customer', 'partner', 'sent']);
    // the mail of a mailbox this person may not read: said to exist, nothing of it
    const other = page.getByTestId('msg-other');
    await expect(other).toHaveCount(1);
    const otherText = await other.innerText();
    expect(otherText).toContain('Omar Coordinator');
    expect(otherText).toContain(word(l, 'Colleague'));
    expect(otherText).not.toMatch(/@/);
    await expect(other.locator('iframe')).toHaveCount(0);
    await expect(other).toContainText(word(l, "A mail in {name}'s mailbox is part of this RFQ.").replace('{name}', 'Omar Coordinator'));
    await expect(page.getByTestId('msg-gone')).toContainText(word(l, 'This mail is no longer in the mailbox.'));
    // role chips on the mails; the newest one is open, the older ones are folded
    await expect(page.getByTestId('msg-role').first()).toBeVisible();
    await expect(page.getByTestId('msg-fold')).toHaveCount(1);   // the customer's mail; the opened one and the newest are open
    // the read-state rule: only the mail the person opened (the newest of the list row) was marked, once; the customer's mail was not touched
    await expect.poll(async () => (await state()).writes).toEqual([{ address: 'sara@e2e.test', id: expect.stringMatching(/\.1\.(102|202)$/), op: 'read' }]);
    const flags = flagsOf(await state(), 'sara@e2e.test');
    expect(Object.entries(flags).filter(([id]) => /\.1\.(101|201)$/.test(id)).map(([, v]) => v)).toEqual(['u:inbox', 'u:inbox']);
    // a folded mail opens by a click; opening it by hand is a person's own act
    await page.getByTestId('msg-fold').first().click();
    await expect(page.getByTestId('msg-fold')).toHaveCount(0);
  });
});

test.describe('the panel "What Aqeel found"', () => {
  test('there is a panel only for RFQ mail and a Possible RFQ: none for ordinary mail (no element, no empty column), and nothing is asked on hover', async ({ page }, info) => {
    const l = lang(info);
    const asked: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/inbox/panel')) asked.push(r.url()); });
    await goInbox(page);
    // ordinary mail: no panel element and no fourth column
    await rowOf(page, 'Port schedule already read').click();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    expect(await page.getByTestId('inbox').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length)).toBe(3);
    await expect(page.getByTestId('inbox')).not.toHaveAttribute('data-panel', '');
    expect(asked).toEqual([]);   // nothing was asked for ordinary mail
    // hovering an RFQ row asks nothing and shows nothing
    await bunchRow(page, l).hover();
    await page.waitForTimeout(400);
    expect(asked).toEqual([]);
    await expect(panel(page)).toHaveCount(0);
    // choosing it shows the panel: a fourth column; asked once, with look=1
    await bunchRow(page, l).click();
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByTestId('panel-rfq')).toBeVisible();
    expect(await page.getByTestId('inbox').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length)).toBe(4);
    expect(asked.length).toBe(1);
    expect(asked[0]).toContain('look=1');
    // back to ordinary mail: the panel goes
    await rowOf(page, 'Customs paperwork flagged').click();
    await expect(panel(page)).toHaveCount(0);
    expect(asked.length).toBe(1);
  });

  test('the panel: reference, route with flags, state, the 8 fields with their status, what is missing, who waits, who is who, what changed, and ONE next-step button', async ({ page }, info) => {
    const l = lang(info);
    await page.goto('/inbox');
    const rfq = await rfqOfCustomer(page, `Bunch Trading ${l}`);
    await expect(rows(page).first()).toBeVisible();
    await bunchRow(page, l).click();
    const p = panel(page).getByTestId('panel-rfq');
    await expect(p).toBeVisible();
    await expect(page.locator('#panel-h')).toHaveText(word(l, 'What Aqeel found'));
    await expect(p.getByTestId('panel-ref')).toHaveText(rfq.reference);
    await expect(p.getByTestId('panel-state')).toBeVisible();
    // the route, with flags: aria-hidden flags and accessible country names
    const route = p.getByTestId('panel-route');
    await expect(route).toContainText('Shanghai');
    await expect(route).toContainText(/hamad/i);
    expect(await route.locator('.flag').count()).toBe(2);
    expect(await route.locator('.flag').first().getAttribute('aria-hidden')).toBe('true');
    expect(await route.locator('.flag').first().innerText()).toBe('🇨🇳');
    expect(await route.locator('.flag').last().innerText()).toBe('🇶🇦');
    const spoken = await route.locator('.visually-hidden').allInnerTexts();
    expect(spoken.join(' ')).toContain(l === 'ar' ? 'الصين' : 'China');
    expect(spoken.join(' ')).toContain(l === 'ar' ? 'قطر' : 'Qatar');
    // the eight fields, each with its status badge
    const fields = p.getByTestId('panel-fields').locator('.pf');
    await expect(fields).toHaveCount(8);
    expect(await fields.evaluateAll((els) => els.map((e) => e.getAttribute('data-field')))).toEqual(['customer', 'shipper', 'consignee', 'mode', 'route', 'incoterm', 'cargo', 'ready_date']);
    await expect(p.locator('.pf[data-field="customer"]')).toContainText(`Bunch Trading ${l}`);
    await expect(p.locator('.pf[data-field="customer"]').getByTestId('status-customer')).toHaveText(word(l, 'From the mail'));
    await expect(p.locator('.pf[data-field="mode"]')).toContainText('FCL');
    await expect(p.locator('.pf[data-field="incoterm"]')).toContainText('FOB');
    await expect(p.locator('.pf[data-field="cargo"]')).toContainText('ceramic tiles');
    await expect(p.locator('.pf[data-field="shipper"]').getByTestId('status-shipper')).toHaveText(word(l, 'Missing'));
    await expect(p.locator('.pf[data-field="ready_date"]').getByTestId('status-ready_date')).toHaveText(word(l, 'Missing'));
    for (const f of ['customer', 'shipper', 'consignee', 'mode', 'route', 'incoterm', 'cargo', 'ready_date']) await expect(p.getByTestId(`status-${f}`)).not.toBeEmpty();
    // waiting line: the seeded bunch holds a mail WE sent from our own client (Sent folder, 1 day 2 hours ago) after the customer's (2 days 1 hour ago), so since G4 we wait on the customer, for a day
    // (the partner lines are covered by the API tests and the words by the unit tests)
    const waiting = p.getByTestId('panel-waiting');
    await expect(waiting).toContainText(word(l, 'Waiting on the customer {n|day}').replace('{n|day}', l === 'ar' ? 'يوم واحد' : '1 day'));
    // who is who: the selected mail is the partner's reply to Sara
    const who = p.getByTestId('panel-who');
    await expect(who.locator('[data-role="partner"]')).toHaveCount(1);
    await expect(who.locator('[data-role="colleague"]')).toHaveCount(1);
    // first look, then nothing has changed
    await expect(p.getByTestId('panel-changed')).toContainText(word(l, 'You have not opened this RFQ before.'));
    // habits and mood are absent when there is nothing to say (this customer has no history and no labels)
    await expect(p.getByTestId('panel-habits')).toHaveCount(0);
    await expect(p.getByTestId('panel-mood')).toHaveCount(0);
    // ONE next step: a reply waits, so "Read the reply", leading to the RFQ page at its section
    const next = p.getByTestId('next-step');
    await expect(next).toHaveCount(1);
    await expect(next).toHaveText(word(l, 'Read the reply'));
    await expect(next).toHaveAttribute('data-key', 'read_reply');
    await expect(next).toHaveAttribute('href', `/rfqs/${rfq.id}#src-h`);
    expect(await p.getByRole('link').filter({ hasText: new RegExp(`${word(l, 'Read the reply')}|${word(l, 'Check the request')}|${word(l, 'Review the price')}|${word(l, 'Send the draft')}`) }).count()).toBe(1);
    // keyboard: the button is a link in the tab order; Enter takes it to the RFQ page
    await next.focus();
    await expect(next).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForURL(new RegExp(`/rfqs/${rfq.id}`));
    await expect(page.getByTestId('rfq-page')).toBeVisible();
    // opening the RFQ again in the inbox: the panel now says nothing has changed (last looked was set)
    await page.goto('/inbox');
    await bunchRow(page, l).click();
    await expect(panel(page).getByTestId('panel-changed')).toContainText(word(l, 'Nothing has changed.'));
  });

  test('the panel is reachable by keyboard from the conversation: Tab reaches the next-step button, and the filter chip toggles with Space', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    await bunchRow(page, l).focus();
    await page.keyboard.press('Enter');
    await expect(panel(page).getByTestId('next-step')).toBeVisible();
    let reached = false;
    for (let i = 0; i < 80 && !reached; i++) { await page.keyboard.press('Tab'); reached = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'next-step'); }
    expect(reached, 'Tab reaches the next-step button').toBe(true);
    const chip = page.getByTestId('filter-possible');
    await chip.focus();
    await page.keyboard.press('Space');
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space');
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    // the tabs are a tablist the arrow keys move along
    await page.getByTestId('tab-all').focus();
    await page.keyboard.press(l === 'ar' ? 'ArrowLeft' : 'ArrowRight');
    await expect(page.getByTestId('tab-todo')).toBeFocused();
  });

  test('the layout follows the language: in Arabic the panel is the leftmost column; below 760px it sits under the conversation', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    await bunchRow(page, l).click();
    await expect(panel(page)).toBeVisible();
    await expectDirection(page, l);
    const f = (await page.locator('.inbox-folders').boundingBox())!, li = (await page.locator('.inbox-list').boundingBox())!, c = (await page.locator('.inbox-convo').boundingBox())!, p = (await panel(page).boundingBox())!;
    if (l === 'ar') { expect(f.x).toBeGreaterThan(li.x); expect(li.x).toBeGreaterThan(c.x); expect(c.x).toBeGreaterThan(p.x); }
    else { expect(f.x).toBeLessThan(li.x); expect(li.x).toBeLessThan(c.x); expect(c.x).toBeLessThan(p.x); }
    // the next-step arrow points the way the page reads
    const flip = await panel(page).getByTestId('next-step').locator('svg').evaluate((e) => getComputedStyle(e).transform);
    expect(l === 'ar' ? flip !== 'none' : flip === 'none').toBe(true);
    // the reference stays left to right inside Arabic text
    expect(await panel(page).getByTestId('panel-ref').locator('bdi').getAttribute('dir')).toBe('ltr');
    await expectNoSidewaysScroll(page);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 800 } });
    test('the panel sits below the conversation, nothing scrolls sideways', async ({ page }, info) => {
      const l = lang(info);
      await page.goto('/inbox');
      await expect(rows(page).first()).toBeVisible();
      await bunchRow(page, l).click();
      await expect(panel(page)).toBeVisible();
      const c = (await page.getByTestId('conversation').boundingBox())!, p = (await panel(page).boundingBox())!;
      expect(p.y).toBeGreaterThan(c.y + c.height - 2);
      await expectNoSidewaysScroll(page);
      await page.getByTestId('back-to-list').click();
      await expect(panel(page)).toBeHidden();
    });
  });
});

test.describe('Possible RFQs', () => {
  test('the mark: emphasis for a strong one, quiet for "probably not", none for ordinary mail; the panel gives the reason and two buttons', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    const stored = await findRow(page, `(stored ${l})`);
    await expect(stored.getByTestId('possible-mark')).toHaveText(word(l, 'Possible RFQ'));
    await expect(stored.getByTestId('possible-mark')).toHaveAttribute('data-strong', '');
    const quiet = await findRow(page, `(quiet ${l})`);
    await expect(quiet.getByTestId('possible-mark')).toHaveClass(/quiet/);
    await expect(quiet.getByTestId('possible-mark')).not.toHaveAttribute('data-strong', '');
    const strongBg = await stored.getByTestId('possible-mark').evaluate((e) => getComputedStyle(e).backgroundColor);
    const quietBg = await quiet.getByTestId('possible-mark').evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(strongBg).not.toBe(quietBg);
    // a live sign (from the subject and the sender alone)
    await expect((await findRow(page, `(make ${l})`)).getByTestId('possible-mark')).toBeVisible();
    // ordinary mail has nothing extra
    await expect(rowOf(page, 'Port schedule already read').getByTestId('possible-mark')).toHaveCount(0);
    // the panel of a Possible RFQ: a short panel with the reason in plain words, and the two buttons
    await stored.click();
    const p = panel(page);
    await expect(p.getByTestId('panel-possible')).toBeVisible();
    await expect(p.getByTestId('possible-reason')).toHaveText(word(l, 'It could not be read as an enquiry, but it may be one.'));
    await expect(p.getByTestId('make-rfq')).toHaveText(word(l, 'Make an RFQ from it'));
    await expect(p.getByTestId('not-for-us')).toHaveText(word(l, 'Not for us'));
    await expect(p.getByTestId('next-step')).toHaveCount(0);
    await quiet.click();
    await expect(p.getByTestId('panel-possible')).toContainText(word(l, 'It reads more like a bill, an offer or a note from someone we know than a request.'));
    await (await findRow(page, `(make ${l})`)).click();
    await expect(p.getByTestId('possible-reason')).toHaveText(word(l, 'The subject or the sender looks like a request for a shipment, but nothing has been read from it yet.'));
  });

  test('"N possible RFQs" in To do opens the list with the "Possible RFQs" filter on: a filter chip, not a group', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    const todo = await apiGet<{ counts: { possibleStrong: number; possibleOther: number } }>(page, `${API_INBOX}/todo`);
    const n = todo.counts.possibleStrong + todo.counts.possibleOther;
    expect(n).toBeGreaterThanOrEqual(4);   // the two stored ones of each language
    await page.getByTestId('tab-todo').click();
    const link = page.getByTestId('possible-link');
    await expect(link).toBeVisible();
    await expect(link).toHaveText(l === 'ar' ? word(l, '{n} possible RFQs').replace('{n}', String(n)) : `${n} possible RFQs`);
    await link.click();
    await expect(page.getByTestId('tab-all')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('filter-possible')).toHaveAttribute('aria-pressed', 'true');
    const marks = await rows(page).evaluateAll((els) => els.map((e) => ({ kind: e.getAttribute('data-kind'), mark: !!e.querySelector('[data-testid="possible-mark"]') })));
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((m) => m.kind === 'mail' && m.mark)).toBe(true);   // only marked mail, and no bunch rows in a filter
    await page.getByTestId('filter-possible').click();
    await expect(page.getByTestId('filter-possible')).toHaveAttribute('aria-pressed', 'false');
    expect(await rows(page).count()).toBeGreaterThan(marks.length);
    // the board banner and alerts link here too: /inbox?filter=possible opens with the filter on
    await page.goto('/inbox?filter=possible');
    await expect(page.getByTestId('filter-possible')).toHaveAttribute('aria-pressed', 'true');
  });

  test('"Make an RFQ from it" makes the RFQ and opens it; the mail is then an RFQ bunch (nothing is stored but identifiers)', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    await (await findRow(page, `(make ${l})`)).click();
    await panel(page).getByTestId('make-rfq').click();
    await page.waitForURL(/\/rfqs\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('rfq-page')).toBeVisible();
    const id = page.url().split('/').pop()!;
    const made = await apiGet<{ items: Array<{ id: string; reference: string; customer: string | null }> }>(page, '/rfqs?scope=mine&tab=all');
    expect(made.items.some((i) => i.id === id)).toBe(true);
    // back in the inbox the mail is on the RFQ now: a bunch row with a chip
    await goInbox(page);
    const r = await findRow(page, `(make ${l})`);
    await expect(r).toHaveAttribute('data-kind', 'bunch');
    await expect(r.getByTestId('rfq-chip')).toBeVisible();
    await r.click();
    await expect(panel(page).getByTestId('panel-rfq')).toBeVisible();
    expect((await state()).writes.filter((w) => w.op !== 'read')).toEqual([]);   // nothing was changed in the mailbox
  });

  test('"Not for us" takes the mark off and offers Undo; Undo brings it back; the mailbox is not touched', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    const r = await findRow(page, `(not for us ${l})`);
    await expect(r.getByTestId('possible-mark')).toBeVisible();
    await r.click();
    await panel(page).getByTestId('not-for-us').click();
    const toast = page.getByTestId('undo-toast');
    await expect(toast).toContainText(word(l, 'Marked as not for us.'));
    await expect(r.getByTestId('possible-mark')).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
    // it stays gone after a reload (a per-person key is all that was stored)
    await page.reload();
    await expect(rows(page).first()).toBeVisible();
    await expect((await findRow(page, `(not for us ${l})`)).getByTestId('possible-mark')).toHaveCount(0);
    // the other way: dismiss again and undo within the toast
    const again = await findRow(page, `(not for us ${l})`);
    const mbId = await mailboxIdOf(page, 'sara@e2e.test');
    const ids = (await state()).boxes['sara@e2e.test']!.messages.filter((m) => m.subject.includes(`(not for us ${l})`)).map((m) => m.id);
    expect(ids.length).toBe(1);
    // bring the mark back through the API (the person's own undo) and walk the buttons again
    const csrf = ((await (await page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
    expect((await page.request.post(`/api/proxy/inbox/${mbId}/messages/${encodeURIComponent(ids[0]!)}/not-for-us/undo`, { headers: { 'x-csrf-token': csrf } })).status()).toBe(200);
    await page.reload();
    const r2 = await findRow(page, `(not for us ${l})`);
    await expect(r2.getByTestId('possible-mark')).toBeVisible();
    await r2.click();
    await panel(page).getByTestId('not-for-us').click();
    await expect(page.getByTestId('undo-toast')).toBeVisible();
    await page.getByTestId('undo-not-for-us').click();
    await expect(page.getByTestId('undo-toast')).toContainText(word(l, 'The mail is back in the list.'));
    await expect(r2.getByTestId('possible-mark')).toBeVisible();
    void again;
    expect((await state()).writes.filter((w) => w.op !== 'read')).toEqual([]);
  });
});

test.describe('Make an RFQ from any mail (a sorter miss costs one click)', () => {
  test('a mail the sorter called ordinary: no panel, but the header toolbar has "Make an RFQ from this mail"; ONE click makes the RFQ and opens it; nothing in the mailbox changes beyond what opening did', async ({ page }, info) => {
    const l = lang(info);
    const uid = 300 + (l === 'ar' ? 1 : 0);
    const id = `${Buffer.from('INBOX').toString('base64url')}.1.${uid}`;
    await arrive({ id, subject: `Thursday lunch ${l}`, from: `friend-${l}@elsewhere.test`, text: 'Hi Sara, are we still on? By the way my cousin needs 2 x 40HC of tiles moved from Shanghai to Hamad, can you help?' });
    await goInbox(page);
    const r = await findRow(page, `Thursday lunch ${l}`);
    await expect(r.getByTestId('possible-mark')).toHaveCount(0);   // ordinary: no mark
    await r.click();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await expect(panel(page)).toHaveCount(0);                       // and no panel (decision 30)
    const button = page.getByTestId('act-make-rfq');
    await expect(button).toBeVisible();
    await expect(button).toHaveText(word(l, 'Make an RFQ from this mail'));
    await expect(page.getByTestId('cannot-make-toolbar')).toHaveCount(0);
    await expect.poll(async () => flagsOf(await state(), 'sara@e2e.test')[id]).toBe('r:inbox');   // opening it by the person marked it read (that is the owner's open, not ours)
    const before = await state();
    let makes = 0;
    page.on('request', (q) => { if (q.method() === 'POST' && /\/make-rfq$/.test(q.url())) makes++; });
    await button.click();                                           // ONE click
    await page.waitForURL(/\/rfqs\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('rfq-page')).toBeVisible();
    expect(makes).toBe(1);
    const rfqId = page.url().split('/').pop()!;
    const made = await apiGet<{ items: Array<{ id: string }> }>(page, '/rfqs?scope=mine&tab=all');
    expect(made.items.some((i) => i.id === rfqId)).toBe(true);
    const after = await state();
    expect(after.writes).toEqual(before.writes);                    // no change asked of the mailbox by the click
    expect(flagsOf(after, 'sara@e2e.test')[id]).toBe(flagsOf(before, 'sara@e2e.test')[id]);   // read state as the open left it
  });
});

test.describe('To do', () => {
  test('130 RFQs waiting: the count says 130 (the true number), the list shows 100 and "Show more" adds the other 30, none twice', async ({ page }) => {
    const one = (i: number) => ({ rfqId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, reference: `RFQ-2099-${String(i).padStart(4, '0')}`, customer: `Mock Customer ${i}`, reasons: ['check_request'], next: { key: 'check_request', rfqId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, target: { section: 'request', anchor: 'req-h' } }, since: new Date(Date.UTC(2099, 0, 1) - i * 60_000).toISOString(), mails: 1 });
    const counts = { total: 130, check_request: 130, review_price: 0, send_draft: 0, read_reply: 0, approval_declined: 0, possibleStrong: 0, possibleOther: 0 };
    const cursors: string[] = [];
    await page.route('**/inbox/todo*', async (route) => {
      const c = new URL(route.request().url()).searchParams.get('cursor');
      if (c) cursors.push(c);
      const body = c ? { counts, items: Array.from({ length: 30 }, (_, i) => one(101 + i)), nextCursor: null } : { counts, items: Array.from({ length: 100 }, (_, i) => one(1 + i)), nextCursor: 'after-100' };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await goInbox(page);
    await expect(page.getByTestId('todo-count')).toHaveText('130');
    await page.getByTestId('tab-todo').click();
    await expect(page.getByTestId('todo-item')).toHaveCount(100);
    await expect(page.getByTestId('todo-more')).toBeVisible();
    await page.getByTestId('todo-more').click();
    await expect(page.getByTestId('todo-item')).toHaveCount(130);
    await expect(page.getByTestId('todo-more')).toHaveCount(0);
    await expect(page.getByTestId('todo-count')).toHaveText('130');
    expect(cursors).toEqual(['after-100']);
    expect(new Set(await page.getByTestId('todo-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-rfq')))).size).toBe(130);
  });

  test('lists only RFQ work waiting on this person, as bunches with their next step; the counts match the server', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    const todo = await apiGet<{ counts: { total: number }; items: Array<{ rfqId: string; reference: string; reasons: string[]; next: { key: string; rfqId: string; target: { anchor: string } } }> }>(page, `${API_INBOX}/todo`);
    expect(todo.items.length).toBe(Math.min(todo.counts.total, 100));   // a page of 100; the count is the true number waiting
    await expect(page.getByTestId('todo-count')).toHaveText(String(todo.counts.total));
    await page.getByTestId('tab-todo').click();
    await expect(page.getByTestId('tab-todo')).toHaveAttribute('aria-selected', 'true');
    const list = page.getByTestId('todo-list');
    await expect(list).toBeVisible();
    await expect(page.getByTestId('todo-item')).toHaveCount(todo.items.length);
    // no ordinary mail in it
    expect(await list.innerText()).not.toContain('Port schedule already read');
    await expect(list.getByTestId('mail-row')).toHaveCount(0);
    // the seeded RFQ with a customer reply waiting: its reasons and its next step
    const rfq = await rfqOfCustomer(page, `Bunch Trading ${l}`);
    const item = page.getByTestId('todo-item').filter({ hasText: rfq.reference });
    // the list is paged (100 at a time, newest change first) and earlier specs leave many RFQs waiting: show more until the seeded one is listed (no position or total is assumed)
    for (let i = 0; i < 20 && !(await item.count()); i++) {
      const more = page.getByTestId('todo-more');
      if (!(await more.count())) break;
      await more.click({ timeout: 3000 }).catch(() => undefined);   // disabled while the next page loads
      await page.waitForTimeout(700);
    }
    await expect(item).toHaveCount(1);
    await expect(item.locator('[data-reason="read_reply"]')).toHaveText(word(l, 'Read the reply'));
    await expect(item).toContainText(`Bunch Trading ${l}`);
    const next = item.getByTestId('todo-next');
    await expect(next).toHaveAttribute('href', `/rfqs/${rfq.id}#src-h`);
    await expect(next).toHaveText(word(l, 'Read the reply'));
    // opening an item opens the bunch (the merged conversation) and the panel
    await item.locator('button.mail-row').click();
    await expect(page.getByTestId('conversation')).toHaveAttribute('data-bunch', '');
    await expect(page.getByTestId('msg-other')).toHaveCount(1);
    await expect(panel(page).getByTestId('panel-rfq')).toBeVisible();
    // nothing in the mailbox was changed by looking at To do (a bunch opened from To do has no mail row to mark)
    expect((await state()).writes).toEqual([]);
  });
});

test.describe('new mail', () => {
  test('a mail that arrives shows within a poll as a pill, unread, and nothing moves; pressing the pill puts it on top; polling never marks anything read and writes nothing', async ({ page }) => {
    await page.clock.install();
    await goInbox(page);
    const sara = 'sara@e2e.test';
    // the person opens one mail (that is their own write: one "read"), then scrolls down and selects nothing else
    await rowOf(page, 'Plain unread enquiry').click();
    await expect(page.locator('[data-own] iframe')).toBeVisible();
    await expect.poll(async () => (await state()).writes.length).toBe(1);
    const before = await state();
    const readFlags = flagsOf(before, sara);
    await page.getByTestId('mail-panel').evaluate((e) => { e.scrollTop = 220; });
    const scrollBefore = await page.getByTestId('mail-panel').evaluate((e) => e.scrollTop);
    const plainBefore = await rowOf(page, 'Plain unread enquiry').getAttribute('data-id');
    const selectedBefore = await page.locator('[data-testid="mail-row"][aria-current="true"]').getAttribute('data-id');
    const anchorTop = async () => (await rowOf(page, 'Customs paperwork flagged').boundingBox())!.y;   // a row found by its own subject
    const anchorBefore = await anchorTop();
    const unreadBefore = Number(await page.getByTestId('unread-inbox').innerText());
    // a mail arrives at the provider
    await arrive({ subject: 'Fresh arrival 1', from: 'fresh@sender.test', text: 'Just arrived.' });
    await page.clock.fastForward(61_000);
    const pill = page.getByTestId('new-pill');
    await expect(pill).toBeVisible();
    await expect(pill).toHaveText(/^(1 new mail|رسالة جديدة واحدة)$/);
    // the folder's unread count went up by one at once
    await expect(page.getByTestId('unread-inbox')).toHaveText(String(unreadBefore + 1));
    // nothing moved: the scroll position, the first row, the selection, the open conversation
    expect(Math.abs((await page.getByTestId('mail-panel').evaluate((e) => e.scrollTop)) - scrollBefore)).toBeLessThanOrEqual(12);   // the browser's own scroll anchoring may nudge by a few pixels
    expect(Math.abs((await anchorTop()) - anchorBefore), 'the row under the eyes did not move').toBeLessThanOrEqual(12);
    expect(await rowOf(page, 'Plain unread enquiry').getAttribute('data-id')).toBe(plainBefore);   // the mail the person was looking at is where it was
    expect(await page.locator('[data-testid="mail-row"][aria-current="true"]').getAttribute('data-id')).toBe(selectedBefore);
    await expect(rowOf(page, 'Fresh arrival 1')).toHaveCount(0);
    await expect(page.getByTestId('conversation')).toBeVisible();
    // a second poll with nothing new changes nothing; a second mail adds to the pill
    await arrive({ subject: 'Fresh arrival 2', from: 'fresh2@sender.test' });
    await page.clock.fastForward(61_000);
    await expect(pill).toHaveText(/^(2 new mails|رسائل جديدة: 2)$/);
    // the provider's record: polls are reads only. No read flag changed, no write was asked, the new mails are unread
    const after = await state();
    expect(after.writes).toEqual(before.writes);
    expect(after.reads.changes).toBeGreaterThanOrEqual(3);
    const flags = flagsOf(after, sara);
    for (const [id, v] of Object.entries(readFlags)) expect(flags[id], id).toBe(v);
    const fresh = after.boxes[sara]!.messages.filter((m) => m.subject.startsWith('Fresh arrival'));
    expect(fresh.map((m) => m.read)).toEqual([false, false]);
    // pressing the pill: the new mails are on top, unread, and the list is at the top
    await pill.click();
    await expect(pill).toHaveCount(0);
    expect(await page.getByTestId('mail-panel').evaluate((e) => e.scrollTop)).toBe(0);
    for (const subject of ['Fresh arrival 1', 'Fresh arrival 2']) {
      await expect(rowOf(page, subject)).toHaveAttribute('data-unread', '');
      expect((await rowOf(page, subject).boundingBox())!.y, `${subject} is above the older mail`).toBeLessThan((await rowOf(page, 'Plain unread enquiry').boundingBox())!.y);
    }
    // and still: only the one write the person made
    expect((await state()).writes).toEqual(before.writes);
  });

  test('scrolled to the TOP: new mail is inserted at the top, unread, with NO pill; the selected mail stays selected and open (not reloaded); the provider\'s read flags are unchanged and nothing was written', async ({ page }) => {
    await page.clock.install();
    const fetched: string[] = [];
    page.on('request', (r) => { if (r.method() === 'GET' && /\/inbox\/[0-9a-f-]{36}\/(messages|threads)\/[^/?]+(\?|$)/.test(r.url())) fetched.push(r.url()); });
    await goInbox(page);
    const sara = 'sara@e2e.test';
    await rowOf(page, 'Plain unread enquiry').click();
    await expect(page.locator('[data-own] iframe')).toBeVisible();
    await expect.poll(async () => (await state()).writes.length).toBe(1);   // the person's own click: the one write
    const before = await state();
    const readFlags = flagsOf(before, sara);
    const selectedId = await page.locator('[data-testid="mail-row"][aria-current="true"]').getAttribute('data-id');
    await page.getByTestId('conversation').evaluate((e) => { e.setAttribute('data-kept', 'yes'); });   // the very same element must still be there afterwards
    const opened = fetched.length;
    expect(await page.getByTestId('mail-panel').evaluate((e) => e.scrollTop)).toBe(0);
    await arrive({ subject: 'Fresh at the top 1', from: 'fresh@sender.test', text: 'Just arrived.' });
    await page.clock.fastForward(61_000);
    await expect(rowOf(page, 'Fresh at the top 1')).toBeVisible();
    await expect(page.getByTestId('new-pill')).toHaveCount(0);                         // no pill
    await expect(rowOf(page, 'Fresh at the top 1')).toHaveAttribute('data-unread', '');   // unread
    expect((await rowOf(page, 'Fresh at the top 1').boundingBox())!.y, 'on top: above the older mail').toBeLessThan((await rowOf(page, 'Plain unread enquiry').boundingBox())!.y);
    await expect(page.locator('[data-testid="mail-row"][aria-current="true"]')).toHaveAttribute('data-id', selectedId!);   // the same mail is still selected
    await expect(page.getByTestId('conversation')).toHaveAttribute('data-kept', 'yes'); // the conversation was not rebuilt
    await expect(page.locator('[data-own] iframe')).toBeVisible();
    expect(fetched.length, 'the open conversation was not fetched again').toBe(opened);
    // a second one, the same way
    await arrive({ subject: 'Fresh at the top 2', from: 'fresh2@sender.test' });
    await page.clock.fastForward(61_000);
    await expect(rowOf(page, 'Fresh at the top 2')).toBeVisible();
    expect((await rowOf(page, 'Fresh at the top 2').boundingBox())!.y).toBeLessThan((await rowOf(page, 'Plain unread enquiry').boundingBox())!.y);
    await expect(page.getByTestId('new-pill')).toHaveCount(0);
    await expect(page.getByTestId('conversation')).toHaveAttribute('data-kept', 'yes');
    // the provider's record: no read flag changed, no write beyond the person's own, the new mails are still unread there
    const after = await state();
    expect(after.writes).toEqual(before.writes);
    const flags = flagsOf(after, sara);
    for (const [id, v] of Object.entries(readFlags)) expect(flags[id], id).toBe(v);
    expect(after.boxes[sara]!.messages.filter((m) => m.subject.startsWith('Fresh at the top')).map((m) => m.read)).toEqual([false, false]);
  });

  test('a poll every 60 seconds while the page is visible; one when the window gets focus; none while it is hidden', async ({ page }) => {
    await page.clock.install();
    await goInbox(page);
    const calls = async () => (await state()).reads.changes;
    await expect.poll(calls).toBe(1);   // the first call only sets the baseline
    await page.clock.fastForward(30_000);
    expect(await calls()).toBe(1);   // not before the minute
    await page.clock.fastForward(31_000);
    await expect.poll(calls).toBe(2);
    // the window gets focus: one poll (more than the minimum gap after the last)
    await page.clock.fastForward(5_000);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(calls).toBe(3);
    // a focus and a timer in the same breath are one call
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus')); });
    await page.waitForTimeout(500);
    expect(await calls()).toBe(3);
    // hidden: no polling, however much time passes
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.fastForward(61_000);
    await page.clock.fastForward(61_000);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(500);
    expect(await calls()).toBe(3);
    // visible again: one poll
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(calls).toBe(4);
    expect((await state()).writes).toEqual([]);
  });

  test('two tabs poll at most about four times a minute together: each tab once a minute (and at most one more for a focus)', async ({ page, context }) => {
    await page.clock.install();
    await goInbox(page);
    const second = await context.newPage();
    await second.clock.install();
    await second.goto('/inbox');
    await expect(rows(second).first()).toBeVisible();
    const sent = { a: 0, b: 0 };
    page.on('request', (r) => { if (r.url().includes('/changes')) sent.a++; });
    second.on('request', (r) => { if (r.url().includes('/changes')) sent.b++; });
    await page.clock.fastForward(61_000);
    await second.clock.fastForward(61_000);
    await expect.poll(() => sent.a + sent.b).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(500);
    expect(sent.a).toBeLessThanOrEqual(2);
    expect(sent.b).toBeLessThanOrEqual(2);
    expect(sent.a + sent.b).toBeLessThanOrEqual(4);
    await second.close();
  });
});

test.describe('Open in Outlook', () => {
  test('shown in the message header only when the provider gave a web link (Microsoft 365, meeting invitations included); never for Gmail or IMAP mail', async ({ page }, info) => {
    const l = lang(info);
    await goInbox(page);
    await open(page, 'Invitation from Microsoft 365');
    const link = page.getByTestId('open-outlook');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveText(word(l, 'Open in Outlook'));
    await expect(link).toHaveAttribute('href', /^https:\/\/outlook\.office\.com\//);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    expect(await link.evaluate((e) => e.closest('header')?.className)).toBe('msg-head');   // it is in the message header
    await expect(page.getByTestId('invitation')).toBeVisible();
    // an ordinary mail from a provider with no web link: none; a calendar invitation there shows the existing note only
    await open(page, 'Plain unread enquiry');
    await expect(page.getByTestId('open-outlook')).toHaveCount(0);
    await open(page, 'Invitation: Weekly freight sync');
    await expect(page.getByTestId('open-outlook')).toHaveCount(0);
    await expect(page.getByTestId('invitation')).toBeVisible();
  });
});

test.describe('urgency and mood', () => {
  const deliverTo = async (customer: string, rfqRef: string, text: string) => {
    const out = await deliver('sara@e2e.test', { from: customer, to: ['sara@e2e.test'], subject: `Update on ${rfqRef}`, text });
    expect(out.outcome).toBe('handled');
    return out;
  };
  const URGENT = { en: ['Hello, the shipment is delayed again.', 'This is urgent for us.', 'Regards'], ar: ['السلام عليكم، الشحنة تأخرت مرة أخرى.', 'الأمر عاجل جداً.', 'شكراً'] } as const;

  test('an urgent customer mail on the RFQ shows the label with the customer\'s own sentence, in the mail\'s direction; a calm mail shows nothing; only this person sees it', async ({ page, browser }, info) => {
    const l = lang(info);
    await page.goto('/inbox');
    const urgent = await rfqOfCustomer(page, `Mood urgent ${l}`);
    const calm = await rfqOfCustomer(page, `Mood calm ${l}`);
    await expect(rows(page).first()).toBeVisible();
    // before any new mail: no label
    await (await findRow(page, `(mood urgent ${l})`)).click();
    await expect(panel(page).getByTestId('panel-rfq')).toBeVisible();
    await expect(panel(page).getByTestId('panel-mood')).toHaveCount(0);
    // the customers write (the intake links the mails by the reference in the subject and reads the mood with the test-only fake reader)
    await deliverTo(`buyer@mood-urgent-${l}.test`, urgent.reference, URGENT[l].join('\n'));
    await deliverTo(`buyer@mood-calm-${l}.test`, calm.reference, l === 'ar' ? 'شكراً جزيلاً، كل شيء واضح.' : 'Thank you, all clear now.');
    await page.reload();
    await (await findRow(page, `(mood urgent ${l})`)).click();
    const p = panel(page);
    await expect(p.getByTestId('panel-mood')).toBeVisible();
    await expect(p.getByTestId('mood-urgent')).toHaveText(word(l, 'Urgent'));
    const sentence = p.getByTestId('mood-sentence-urgent');
    await expect(sentence).toHaveText(new RegExp(URGENT[l][1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    expect(await sentence.getAttribute('dir')).toBe('auto');
    // the quoted sentence runs in the MAIL's own direction: Arabic right to left, English left to right
    expect(await sentence.evaluate((e) => getComputedStyle(e).direction)).toBe(l === 'ar' ? 'rtl' : 'ltr');
    await expect(p.getByTestId('panel-mood')).toContainText(word(l, "From the customer's own words. Only you see this."));
    // no score, no number, nothing about price in the panel
    expect(await p.getByTestId('panel-mood').innerText()).not.toMatch(/\d|USD|\$|price|سعر/);
    // the new mail changed the RFQ: "changed since you last looked"
    await expect(p.getByTestId('panel-changed')).toContainText(l === 'ar' ? 'رسالة واحدة من العميل' : '1 mail from the customer');   // the kind is named, with its count
    // a calm mail: no label, no empty heading
    await page.getByTestId('mail-panel').evaluate((e) => { e.scrollTop = 0; });
    await (await findRow(page, `(mood calm ${l})`)).click();
    await expect(p.getByTestId('panel-rfq')).toBeVisible();
    await expect(p.getByTestId('panel-mood')).toHaveCount(0);
    await expect(p.getByTestId('mood-urgent')).toHaveCount(0);
    // the labels are for this person only: another coordinator is refused the RFQ's panel (404), and the Manager gets no mail
    const omar = await asPerson(browser, 'omar', info);
    try { expect((await omar.page.request.get(`/api/proxy/inbox/panel?rfqId=${urgent.id}`)).status()).toBe(404); } finally { await omar.ctx.close(); }
    const mina = await asPerson(browser, 'mina', info);
    try { expect([403, 404]).toContain((await mina.page.request.get(`/api/proxy/inbox/panel?rfqId=${urgent.id}`)).status()); } finally { await mina.ctx.close(); }
  });
});
