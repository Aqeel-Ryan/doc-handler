import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { SEEDED_PHOTO } from '../seed-files';
import { apiSend, langOf } from './intake-support';
import { COMMON_MAILBOX, deliver, replyTo, sendOne, SARA_MAILBOX } from './journey-support';
import { SEAWAY, mailRfq, paneUrl, say, tag } from './review-support';
import { policy } from './roles';

// THE CLICK COUNT (decision 23, A9; W8: ONE basis, the claim counts until it is truly gone): how many presses, ticks and choices a coordinator makes between opening the RFQ and the quotation's Send, for the cases of docs/records/DRIFT-AUDIT.md section 2:
//   (a) a plain FCL RFQ, known customer, the partner's reply is text;
//   (b) a new customer (the name is "not confirmed": one answer more);
//   (c) the partner's reply is only a scanned image;
//   (d) the customer revises after the first quotation (decision 44c): counted from the moment the revision mail is there to the revised quotation's Send; only what changed is asked again;
//   (e) round 5.0 (docs/records/DESTINATION-CHARGES.md row R1): the partner's door rate says nothing of the destination charges and our tariff has a line for the destination (Doha, seeded): the person is asked
//       "Included in the partner's price" / "Not included: add our tariff" (counted like (a), on the same W8 basis).
// The RFQ arrives in the common mailbox UNASSIGNED, so a person has to claim it. Since decision 44d "Looks right" claims it (and every other review action does), so the separate claim press is GONE and is not counted.
// CLICK_COUNT_CLAIM_BUTTON=1 measures the old way on the same basis: the person first presses the Claim button of the RFQ page, and that press is counted as one click.
// E2E_NO_CARRY=1 (set on the whole stack, e2e only) switches off carrying and matching: it measures case (d) as it was, with every question asked again.
// Case (d) has NO test-only set-up since round 2.2 (decision 53): the first quotation is replaced by the product's own flow (the applied change opens a revision; the new version is made through Review the price and sent).
// Every act of a person is counted by the page itself: a script in every page of the tab listens, as the browser delivers them, for each real click (button, link, tick, radio) and each change of a select, and keeps
// the list in the tab's session storage (it survives the move from one screen to the next). What the person TYPES is not counted, nor is opening a screen (the old count did not count either).
// ROUND 3.2 (decisions 60 to 63): every step is in the inbox's right pane. The RFQ is opened ONCE (its pane on the inbox: /inbox?rfq=<id>, as an alert or a smart-folder row opens it) and the pane walks the
// steps by itself: after "Looks right" it shows the partner requests; when the partner's reply is in, the person coming back to the window (the focus check; the 60-second check does the same) finds it on
// "Compare prices"; after the one button it shows the draft and its Send. SCREENS counts the changes of screen after the opening: every main-frame navigation (a load or the app's own router) to another
// address path than the one before. It must be 0: no step leaves the mail screen.
// The mail's arrival (the partner's reply) and the RFQ's creation are set-up, not acts of the person. The table is printed and kept in e2e/.results/click-count-<lang>.json for docs/records/REVIEW-SCREENS.md.
const COUNTER = `(() => {
  if (window.__counting) return;
  window.__counting = true;
  const push = (what) => { try { const a = JSON.parse(sessionStorage.getItem('__clicks') || '[]'); a.push(what); sessionStorage.setItem('__clicks', JSON.stringify(a)); } catch (e) { /* storage not available */ } };
  const name = (el) => el.getAttribute('data-testid') || el.getAttribute('name') || (el.textContent || '').trim().slice(0, 40) || el.tagName.toLowerCase();
  addEventListener('click', (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const t = e.target.closest('button, input, select, a, summary, [role=button], [role=switch]');
    if (!t) return;
    const kind = t.tagName === 'INPUT' ? (t.type === 'radio' ? 'choose' : t.type === 'checkbox' ? 'tick' : 'click') : t.tagName === 'A' ? 'link' : 'press';
    push(kind + ' ' + name(t));
  }, true);
  addEventListener('change', (e) => { if (e.target instanceof HTMLSelectElement) push('select ' + name(e.target)); }, true);
})();`;

const clicksOf = async (page: Page): Promise<string[]> => page.evaluate(() => JSON.parse(sessionStorage.getItem('__clicks') || '[]') as string[]);
const WHY: Record<string, string> = {
  'press looks-right': 'the one button of "Check the request": it posts the answers and asks the partners',
  'press sdraft-send': 'Send of the partner request: a person reads the request and sends it (never by itself)',
  'tick name-ok': 'the customer\'s name was made from the mail: the person says it is right (an answer, never a default)',
  'choose choose': 'the person picks the option (nothing is picked for them)',
  'choose coverage-yes': 'the coverage question of the quote: the partner\'s words are read and answered (never pre-answered)',
  'tick image-confirm': 'the figures read from the partner\'s image are ticked as checked against the attachment',
  'press quotation-make': 'the one button of "Review the price": it posts every answer and makes the quotation draft',
  'press draft-send': 'Send of the quotation: a person reads the draft and sends it',
  'choose dest-charges-not-included': 'the partner says nothing of the destination charges: the person says they are not included (our tariff is added where it has a line, else the quotation says so)',
};
const why = (c: string) => WHY[c] ?? (c.startsWith('tick ack-') ? 'the destination charges are not priced (FOB): the person ticks that the quotation will say so' : 'see the list');   // (round 5.0: a to d now answer the charges question instead)

/** The screen changes after the opening: the main frame moving to another address path (a page load or a client-side route). */
function watchScreens(page: Page): { count: () => number; paths: string[] } {
  const paths: string[] = [new URL(page.url()).pathname];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) { const p = new URL(f.url()).pathname; if (p !== paths.at(-1)) paths.push(p); } });
  return { count: () => paths.length - 1, paths };
}
/** The person comes back to the window: the inbox asks for new mail and the work of the RFQs on screen again (reads only); the pane follows its RFQ's work. Not a click. */
const backToWindow = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

const RESULTS = path.resolve('e2e/.results');
const keepScreens = (lang: string, key: string, n: number, paths: string[]) => {
  fs.mkdirSync(RESULTS, { recursive: true });
  const file = path.join(RESULTS, `screen-count-${lang}.json`);
  const all = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { screens: number; paths: string[] }>) : {};
  all[key] = { screens: n, paths };
  fs.writeFileSync(file, JSON.stringify(all, null, 1));
  console.log(`SCREENS ${lang} ${key}: ${n}${n ? ` (${paths.join(' -> ')})` : ''}`);
};
const keep = (lang: string, key: string, clicks: string[]) => {
  fs.mkdirSync(RESULTS, { recursive: true });
  const file = path.join(RESULTS, `click-count-${lang}.json`);
  const all = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string[]>) : {};
  all[key] = clicks;
  fs.writeFileSync(file, JSON.stringify(all, null, 1));
  console.log(`\nCLICKS ${lang} ${key}: ${clicks.length}\n${clicks.map((c, i) => `  ${i + 1}. ${c}${c === 'press looks-right' || c.startsWith('tick') || c.startsWith('choose') ? '' : ''}  (${why(c)})`).join('\n')}`);
};

type Case = 'a' | 'b' | 'c' | 'd' | 'e';
const NAMES: Record<Case, string> = { a: 'plain FCL, known customer, text reply', b: 'new customer (the name is confirmed on the screen)', c: 'the reply is only a scanned image', d: 'the customer revises after the first quotation', e: 'a door rate that says nothing of destination charges, our tariff has a line (R1)' };
/** (e): the enquiry to Doha, where the seed has our tariff line (FCL 40HC, USD 120 per container). */
const DOHA = (lang: string) => (lang === 'ar'
  ? 'السادة المحترمون،\nنرجو تسعير حاوية واحدة 40HC من شنغهاي إلى الدوحة.\nالبضاعة: بلاط سيراميك، 18 طن، FOB.\nمع التحية،\nأحمد صالح'
  : 'Dear team,\nPlease quote 1 x 40HC from Shanghai to Doha.\nCargo: ceramic tiles, 18 tons. FOB.\nRegards,\nAhmed Saleh');
const CLAIM_BUTTON = process.env.CLICK_COUNT_CLAIM_BUTTON === '1';
const NO_CARRY = process.env.E2E_NO_CARRY === '1';

test.describe('the click count', () => {
  test.describe.configure({ timeout: 240_000 });
  // MARSA supplies no markup figure: the count is of a company whose Owner has SET a default markup (12 %, as policy), so the field of "Review the price" starts filled and the person's one press confirms it.
  // Without a default the person TYPES the figure first (typing is not counted either way, so the count is the same).
  test.beforeAll(async ({ browser }, info) => { await policy(browser, info, { defaultMarginPct: 12 }); });
  for (const c of ['a', 'b', 'c', 'd', 'e'] as Case[]) {
    test(`(${c}) ${NAMES[c]}: from opening the RFQ to the quotation's Send`, async ({ page }, info) => {
      const lang = langOf(info);
      const rfq = await mailRfq(page, lang, tag(lang), { claim: false, ...(c === 'e' ? { text: DOHA(lang), subject: `RFQ Shanghai to Doha ${tag(lang)}` } : {}) });   // unassigned, as every RFQ from the common mailbox is
      // (a) and (c): the customer is known (its name was confirmed before: set-up through the API, not a click); (b): a new customer, the name waits for the person
      await page.addInitScript(COUNTER);

      // ---- the claim: gone since 44d ("Looks right" claims); counted as one click when measuring the old way (the Claim button is in the pane's head)
      const pane = page.getByTestId('rfq-pane');
      if (CLAIM_BUTTON) { await page.goto(paneUrl(rfq.id)); await pane.getByTestId('claim').click(); await expect(pane.getByTestId('claim')).toHaveCount(0); }
      // (a) and (c): the customer is known (its name was confirmed before: set-up through the API, not a click). This route is a review action too, so it claims an unassigned RFQ (44d): after the claim press when measuring the old way.
      if (c !== 'b') await apiSend(page, 'POST', `/rfqs/${rfq.id}/customer-name`, {});

      // ---- opening the RFQ: its pane in the inbox, on its next step. From here on nothing leaves this screen.
      await page.goto(paneUrl(rfq.id));
      await expect(pane).toHaveAttribute('data-current', 'check_request');
      const screens = watchScreens(page);
      const at = (step: string) => expect(pane).toHaveAttribute('data-step', step, { timeout: 30_000 });

      // ---- Check the request
      await expect(page.getByTestId('check-request-page')).toBeVisible();
      if (c === 'b') await page.getByTestId('name-ok').click();
      else await expect(page.getByTestId('name-confirm')).toHaveCount(0);
      await page.getByTestId('looks-right').click();
      // ---- Ask the partners: the pane moved on by itself to the drafts (nothing was sent)
      await at('ask_partners');
      const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
      await expect(draft).toHaveCount(1);
      const request = await sendOne(() => draft.getByTestId('sdraft-send').click(), () => expect(draft).toHaveCount(0), SEAWAY.email);

      // ---- the partner's reply arrives (set-up); the person comes back to the window and the pane is on "Compare prices"
      const text = c === 'e'
        ? 'Dear colleague,\nOur rate is USD 1,200 per 40HC, direct service, door delivery to Doha.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei'
        : 'Dear colleague,\nOur rate is USD 1,200 per 40HC, direct service, port to port.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei';
      const reply = await deliver(SARA_MAILBOX, c === 'c'
        ? replyTo(request, SEAWAY.email, 'Dear colleague,\nPlease see our rate in the attached scan.\nRegards, Wei', { attachments: [{ filename: 'rate-scan.jpg', mime: 'image/jpeg', bytes: SEEDED_PHOTO }] })
        : replyTo(request, SEAWAY.email, text));
      expect(reply.outcome, reply.reason).toBe('handled');
      await expect(async () => { await backToWindow(page); await expect(pane).toHaveAttribute('data-step', 'compare', { timeout: 3000 }); }).toPass({ timeout: 30_000 });

      // ---- Compare prices, set the price: the one button; the pane shows the draft and its Send
      const row = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first();
      await expect(row).toBeVisible();
      await row.getByTestId('choose').check();
      if (c === 'c') await page.getByTestId('image-confirm').check();
      for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
      // round 5.0: every case meets the destination-charges question: (e) is R1 (a door rate, our tariff has a line at Doha); a to d are port to port to Hamad, no tariff line (E2): the question
      // ("Not included: the quotation will say so") replaces the tick they had, one click for one
      await expect(page.getByTestId('dest-charges-ask')).toHaveCount(1);
      for (const ask of await page.getByTestId('dest-charges-ask').all()) await ask.getByTestId('dest-charges-not-included').check();
      for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();
      await page.getByTestId('quotation-make').click();
      await expect(page.getByTestId('quotation-summary')).toBeVisible();
      const quoteMail = await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.getByTestId('quotation-sent')).toBeVisible(), rfq.customerMail);

      if (c !== 'd') {
        const clicks = await clicksOf(page);
        keep(lang, c, clicks);
        keepScreens(lang, c, screens.count(), screens.paths);
        expect(screens.count(), 'no step leaves the mail screen').toBe(0);
        expect(clicks.length, say(lang, 'the screens ask for few acts', 'الشاشتان تطلبان أفعالاً قليلة')).toBeLessThanOrEqual((c === 'a' ? 7 : 8) + (CLAIM_BUTTON ? 1 : 0));
        if (c === 'e') expect(clicks.length, 'the R1 case (third W3 review: exactly)').toBe(6 + (CLAIM_BUTTON ? 1 : 0));
        return;
      }

      // ---- (d) the customer revises: only the container count changes. Counted from here (clicks and screens).
      const base = (await clicksOf(page)).length;
      const screensBefore = screens.count();
      const revision = await deliver(COMMON_MAILBOX, { from: rfq.customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `Re: ${quoteMail.subject}`, text: 'Please change to 3 containers.', inReplyTo: quoteMail.messageId, references: quoteMail.messageId ? [quoteMail.messageId] : [] });
      expect(revision.outcome, revision.reason).not.toBe('error');
      // the person comes back to the window: the pane (on "Customer's answer") shows the change to apply
      await expect(async () => { await backToWindow(page); await expect(page.getByTestId('amendment-apply')).toBeVisible({ timeout: 3000 }); }).toPass({ timeout: 30_000 });
      await page.getByTestId('amendment-apply').click();
      await expect(page.getByTestId('amendment-applied').or(pane.getByTestId('pane-content-ask_partners'))).toBeVisible();
      // NO test-only set-up (round 2.2, decision 53): applying the change opened a revision on the RFQ, the first quotation stays what the customer holds, and the product's own flow below (compare, choose, make the
      // new version, Send) replaces it. Nothing here touches the database. The pane moves on to the new partner request by itself.
      await at('ask_partners');
      const again = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
      await expect(again).toHaveCount(1);
      const second = await sendOne(() => again.getByTestId('sdraft-send').click(), () => expect(again).toHaveCount(0), SEAWAY.email);
      const reply2 = await deliver(SARA_MAILBOX, replyTo(second, SEAWAY.email, 'Dear colleague,\nOur rate is USD 1,200 per 40HC, direct service, port to port.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei'));
      expect(reply2.outcome, reply2.reason).toBe('handled');
      await expect(async () => { await backToWindow(page); await expect(pane).toHaveAttribute('data-step', 'compare', { timeout: 3000 }); }).toPass({ timeout: 30_000 });
      const row2 = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first();
      await expect(row2).toBeVisible();
      await row2.getByTestId('choose').check();
      const asks = await page.getByTestId('coverage-ask').count();
      for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
      for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0 (E2): the charges question replaces the tick
      for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();
      const carried = await page.locator('[data-testid="auto-answer"][data-basis="carried"]').count();
      console.log(`CASE d: coverage asks shown again: ${asks}; carried shown: ${carried}; no_carry=${NO_CARRY}`);
      // the number of coverage questions asked again is part of the measure: it fails if carrying stops (carry on: none asked, one carried; carry off: one asked)
      expect(asks, 'coverage questions asked again').toBe(NO_CARRY ? 1 : 0);
      expect(carried, 'coverage answers carried').toBe(NO_CARRY ? 0 : 1);
      await page.getByTestId('quotation-make').click();
      await expect(page.locator('[data-testid="quotation-summary"][data-version="2"]')).toBeVisible();
      await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.locator('[data-testid="quotation-summary"][data-version="2"][data-status="sent"]')).toBeVisible(), rfq.customerMail);
      // the earlier version is marked replaced (version 2 was SENT), and still opens
      await expect(page.locator('[data-testid="history-row"][data-version="1"][data-replaced-by="2"]')).toBeVisible();
      const all = await clicksOf(page);
      const clicks = all.slice(base);
      keep(lang, NO_CARRY ? 'd-before' : 'd', clicks);
      const dScreens = screens.count() - screensBefore;
      keepScreens(lang, NO_CARRY ? 'd-before' : 'd', dScreens, screens.paths);
      expect(screens.count(), 'no step leaves the mail screen').toBe(0);
      expect(clicks.length).toBeGreaterThan(0);
      expect(clicks.length, 'case (d) as before (round 2.2: 6; 7 with carrying off)').toBeLessThanOrEqual(NO_CARRY ? 7 : 6);
    });
  }
});
