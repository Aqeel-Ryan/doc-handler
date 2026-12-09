import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { apiSend, langOf } from './intake-support';
import { deliver, replyTo, sendOne, SARA_MAILBOX } from './journey-support';
import { SEAWAY, mailRfq, say, tag } from './review-support';
import { policy } from './roles';

// ROUND 5.4, KEYBOARD AND ACCESSIBILITY: "job one" (the click count's case (a): a plain RFQ from a known customer, the partner's reply is text, through the quotation's Send) done with the KEYBOARD ONLY.
// Nothing here clicks, hovers, drags or uses a mouse: every act is a key (Tab, Shift+Tab, Enter, Space, the arrows, and the app's own shortcuts). Reaching a control means pressing Tab until the browser
// has put the focus on it (`reach`): how many presses it took is recorded, and a control that cannot be reached within the limit fails the job ("unreachable"). After each act the place of the focus is
// recorded; a focus thrown back to the top of the page (document.body) is recorded as "focus lost". The record is kept in e2e/.results/keyboard-job-<lang>.json for docs/records/ACCESSIBILITY-5.4.md.
// The RFQ's arrival and the partner's reply are set-up, not acts of the person (as in click-count.spec.ts).
const LIMIT = 150;
interface Step { what: string; tabs: number; focusAfter: string }
const describe = (page: Page) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement | null;
  if (!e || e === document.body) return 'BODY (focus lost)';
  return `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : ''}${e.getAttribute('aria-label') ? ` "${e.getAttribute('aria-label')}"` : ''}`;
});
const isFocused = (loc: Locator) => loc.evaluate((el) => el === document.activeElement).catch(() => false);

test.describe('job one with the keyboard only', () => {
  test.describe.configure({ timeout: 300_000 });
  test.beforeAll(async ({ browser }, info) => { await policy(browser, info, { defaultMarginPct: 12 }); });

  test('a plain RFQ from a known customer: from opening it to the quotation Send, keys only', async ({ page }, info) => {
    const lang = langOf(info);
    const steps: Step[] = [];
    const lost: string[] = [];
    /** Tab (Shift+Tab when the target is known to be behind) until the focus is on `loc`; fails when it never is. */
    const reach = async (what: string, loc: Locator, o: { back?: boolean } = {}) => {
      await expect(loc, `${what}: the control is on the page`).toHaveCount(1);
      let n = 0;
      // a radio group is one stop of the Tab key; inside it the arrow keys move (and tick), as the platform does
      const radio = await loc.evaluate((el) => (el instanceof HTMLInputElement && el.type === 'radio' ? el.name : null)).catch(() => null);
      if (radio) {
        const inGroup = () => page.evaluate((nm) => { const a = document.activeElement; return a instanceof HTMLInputElement && a.type === 'radio' && a.name === nm; }, radio);
        while (!(await inGroup())) { if (++n > LIMIT) throw new Error(`UNREACHABLE by Tab: ${what} (its radio group "${radio}" is never reached; focus is on ${await describe(page)})`); await page.keyboard.press('Tab'); }
        for (let k = 0; k < 8 && !(await isFocused(loc)); k++) await page.keyboard.press('ArrowDown');
      }
      while (!(await isFocused(loc))) {
        if (++n > LIMIT) throw new Error(`UNREACHABLE by Tab: ${what} (not focused after ${LIMIT} presses; focus is on ${await describe(page)})`);
        await page.keyboard.press(o.back ? 'Shift+Tab' : 'Tab');
      }
      steps.push({ what, tabs: n, focusAfter: '' });
    };
    const note = async () => { let d = await describe(page); for (let k = 0; k < 20 && d.startsWith('BODY'); k++) { await page.waitForTimeout(100); d = await describe(page); }   // the screen may take a moment to settle before the focus lands (2 s at most)
       steps[steps.length - 1]!.focusAfter = d; if (d.startsWith('BODY')) lost.push(steps[steps.length - 1]!.what); };
    const enter = async (what: string, loc: Locator) => { await reach(what, loc); await page.keyboard.press('Enter'); await page.waitForTimeout(150); await note(); };
    const space = async (what: string, loc: Locator) => { await reach(what, loc); if (!(await loc.isChecked())) await page.keyboard.press('Space'); await page.waitForTimeout(100); await expect(loc, what).toBeChecked(); await note(); };

    const rfq = await mailRfq(page, lang, tag(lang), { claim: false });   // unassigned, as every RFQ from the common mailbox is
    await apiSend(page, 'POST', `/rfqs/${rfq.id}/customer-name`, {});     // the customer is known (set-up, as in click-count (a))

    // ---- open the RFQ with keys: the inbox, the "Needs me" folder (the RFQ is nobody's: it is in "Needs me" for a coordinator), its row, Enter
    await page.goto('/inbox');
    await expect(page.getByTestId('mail-row').first()).toBeVisible();
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');   // (a first stop of the page: the skip link)
    await enter('the "Needs me" smart folder', page.getByTestId('smart-needs_me'));
    const row = page.locator(`[data-testid="smart-row"][data-rfq="${rfq.reference}"]`);
    await expect(row).toHaveCount(1);
    await enter(`the RFQ row ${rfq.reference}`, row);
    const pane = page.getByTestId('rfq-pane');
    await expect(pane).toHaveAttribute('data-current', 'check_request');
    const at = (step: string) => expect(pane).toHaveAttribute('data-step', step, { timeout: 30_000 });

    // ---- Check the request
    await expect(page.getByTestId('check-request-page')).toBeVisible();
    await enter('"Looks right, ask the partners"', page.getByTestId('looks-right'));
    await at('ask_partners');
    const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
    await expect(draft).toHaveCount(1);
    const request = await sendOne(() => enter('Send of the partner request', draft.getByTestId('sdraft-send')), () => expect(draft).toHaveCount(0), SEAWAY.email);

    // ---- the partner's reply arrives (set-up); the window gets the focus back; the pane follows to "Compare prices"
    const reply = await deliver(SARA_MAILBOX, replyTo(request, SEAWAY.email, 'Dear colleague,\nOur rate is USD 1,200 per 40HC, direct service, port to port.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei'));
    expect(reply.outcome, reply.reason).toBe('handled');
    await expect(async () => { await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await expect(pane).toHaveAttribute('data-step', 'compare', { timeout: 3000 }); }).toPass({ timeout: 30_000 });

    // ---- Compare prices, set the price
    const optRow = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first();
    await expect(optRow).toBeVisible();
    await space('choose the option', optRow.getByTestId('choose'));
    for (const ask of await page.getByTestId('coverage-ask').all()) await space('coverage: Yes', ask.getByTestId('coverage-yes'));
    await expect(page.getByTestId('dest-charges-ask')).toHaveCount(1);
    for (const ask of await page.getByTestId('dest-charges-ask').all()) await space('destination charges: not included', ask.getByTestId('dest-charges-not-included'));
    for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await space('acknowledge what is not priced', box);
    await enter('"Make the quotation"', page.getByTestId('quotation-make'));
    await expect(page.getByTestId('quotation-summary')).toBeVisible();

    // ---- the quotation's Send
    const quoteMail = await sendOne(() => enter('Send of the quotation', page.getByTestId('draft-send')), () => expect(page.getByTestId('quotation-sent')).toBeVisible(), rfq.customerMail);
    expect(quoteMail.to.join(',')).toContain(rfq.customerMail);

    const keys = steps.reduce((n, s) => n + s.tabs, 0);
    console.log(`KEYBOARD JOB ${lang}: ${steps.length} acts, ${keys} Tab presses; focus lost after: ${lost.length ? lost.join('; ') : 'nothing'}\n${steps.map((s, i) => `  ${i + 1}. ${s.what}: ${s.tabs} Tab -> then focus on ${s.focusAfter}`).join('\n')}`);
    fs.mkdirSync(path.resolve('e2e/.results'), { recursive: true });
    fs.writeFileSync(path.resolve(`e2e/.results/keyboard-job-${lang}.json`), JSON.stringify({ steps, tabPresses: keys, focusLost: lost }, null, 1));
    expect(lost, say(lang, 'the focus is never thrown back to the top of the page', 'لا يعود التركيز إلى أعلى الصفحة')).toEqual([]);
  });
});
