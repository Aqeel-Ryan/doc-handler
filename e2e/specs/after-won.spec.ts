import { expect, test as base, asPerson, system } from './roles';
import type { Page } from '@playwright/test';
import { ORIGIN, type Lang } from './support';
import { apiGet, langOf } from './intake-support';
import { deliver, outbox, replyTo, sendOne, SARA_MAILBOX } from './journey-support';
import { paneUrl } from './review-support';

/**
 * AFTER WON (round 2.3; decisions 16 and 38): a won RFQ walks the Booking card. The Owner uploads the company's partner protection document once; the Admin switches the step on for new customers; Sara
 * accepts for the customer, answers the two ask-once questions where they come up, sends the protection document (a DRAFT she reads, through the one Send route), reads the partner's reply, checks the shipper
 * and consignee once, sends the booking confirmation (one mail, no customer, no cost), and then gets the two hand-over documents and finds the RFQ under "Passed on by me". Nothing leaves by itself:
 * every mail below is one press of Send. The words are checked in English; Arabic runs the same steps by their test ids (decision 52).
 */
const test = base;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const say = (lang: Lang, en: string, ar: string) => (lang === 'ar' ? ar : en);

async function rfqOf(page: Page, customer: string) {
  const list = await apiGet<{ items: Array<{ id: string; reference: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  return row!;
}
/** The ask-once question, once: the English run answers it; the Arabic run, which comes after, is not asked again. */
async function askOnce(page: Page, lang: Lang, option: string) {
  // the English run asks it; whether the Arabic run is asked again depends on what ran between (other specs reset the person's answers): answer it when it is there, in either language
  if (lang === 'ar') { await page.getByTestId('ask-once-question').waitFor({ timeout: 4000 }).catch(() => undefined); if (!(await page.getByTestId('ask-once-question').count())) return; }
  await expect(page.getByTestId('ask-once-question')).toBeVisible();
  await page.getByTestId(`ask-once-option-${option}`).click();
  await page.getByTestId('ask-once-save').click();
  await expect(page.getByTestId('ask-once')).toHaveCount(0);
}
const leg = (page: Page) => page.getByTestId('booking-leg').first();
/** The smart folder (decision 63) of the inbox: the RFQ rows it lists, by their text. */
async function smartFolder(page: Page, folder: 'passed_on' | 'won' | 'needs_me') {
  await page.goto(`/inbox?folder=${folder}`);
  await expect(page.getByTestId('smart-view')).toHaveAttribute('data-smart', folder);
  await expect(page.getByTestId('smart-view').locator('[aria-busy="true"]')).toHaveCount(0);   // loaded (the rows, or "No RFQs here")
  return page.getByTestId('smart-row');
}

test.describe.serial('After Won', () => {
  test.afterAll(async ({ browser }, info) => {
    await system(browser, info, { partnerProtectionEnabled: false, protectionCaseNewCustomer: false, protectionCaseNewPartner: false });   // leave the company as the seed made it
  });

  test('the Owner uploads the protection document once and replaces it; a coordinator cannot', async ({ browser, page }, info) => {
    const owner = await asPerson(browser, 'owner', info);
    try {
      await owner.page.goto('/settings/protection');
      await expect(owner.page.getByTestId('protection-document')).toBeVisible();
      const upload = async (name: string) => {
        await owner.page.getByTestId('protection-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: PDF });
        await expect(owner.page.getByTestId('protection-msg')).toBeVisible();
      };
      await upload('Partner-protection-A.pdf');
      await expect(owner.page.getByTestId('protection-current')).toContainText('Partner-protection-A.pdf');
      await upload('Partner-protection-B.pdf');
      await expect(owner.page.getByTestId('protection-current')).toContainText('Partner-protection-B.pdf');
      await expect(owner.page.getByTestId('protection-history')).toBeVisible();   // the first one stays on record
      await owner.page.reload();
      await expect(owner.page.getByTestId('protection-current')).toContainText('Partner-protection-B.pdf');
    } finally { await owner.ctx.close(); }
    expect((await page.request.get(`${ORIGIN}/api/proxy/settings/protection-document`)).status()).toBe(403);   // Sara holds no such permission
    await page.goto('/settings/protection');
    await expect(page.getByTestId('settings-protection')).toHaveCount(0);
  });

  test('the Admin switches the step on for new customers', async ({ browser }, info) => {
    const admin = await asPerson(browser, 'admin', info);
    try {
      await admin.page.goto('/system/protection');
      await expect(admin.page.getByTestId('protection-switch')).toBeVisible();
      await expect(admin.page.getByTestId('protection-cases')).toHaveCount(0);   // off to start with: the two cases show only when it is on
      await admin.page.getByTestId('protection-enabled').click();
      await expect(admin.page.getByTestId('protection-cases')).toBeVisible();
      await admin.page.getByTestId('protection-case-customer').click();
      await expect(admin.page.getByTestId('protection-case-customer')).toBeChecked();
    } finally { await admin.ctx.close(); }
  });

  test('won, then the protection document, the booking confirmation, the hand-over documents and "Passed on by me"', async ({ page }, info) => {
    const lang = langOf(info);
    const customer = `After Won ${lang}`;
    const rfq = await rfqOf(page, customer);
    await page.goto(paneUrl(rfq.id));   // the RFQ's pane in the inbox (round 3.2): the outcome, the protection document, the booking and the hand-over are its steps
    await expect(page.getByTestId('booking-card')).toHaveCount(0);   // not won: no Booking card
    const sentBeforeWon = (await outbox()).length;
    await page.getByTestId('outcome-won').click();
    await page.getByTestId('outcome-confirm').click();
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'won');
    await expect(page.getByTestId('booking-card')).toBeVisible();
    await expect(page.getByTestId('handover-links')).toHaveCount(0);   // no document before a booking confirmation was sent

    // ask-once choice 1 (decision 38), asked where it applies: the first won RFQ (the Arabic run comes after the English one, and the answer was kept: asked once)
    await askOnce(page, lang, 'confirmation_sent');

    // the protection question: a new customer
    await expect(leg(page)).toHaveAttribute('data-state', 'asking');
    expect((await outbox()).length).toBe(sentBeforeWon);   // Won sent nothing
    await page.getByTestId('protection-yes').click();
    await expect(page.getByTestId('protection-draft')).toBeVisible();
    await expect(page.getByTestId('attached-document')).toContainText('Partner-protection-B.pdf');
    const body = await page.getByTestId('protection-body').innerText();
    expect(body).toContain(rfq.reference);
    for (const x of [customer, 'Shanghai', 'tiles', 'USD', 'Hanbo']) expect(body, x).not.toContain(x);   // the document message carries the company, the partner and our reference only

    // the one Send route: one mail, to the partner, with the document attached
    const partner = `rates@${rfq.id.slice(0, 6)}-outcome.test`;
    const doc = await sendOne(() => page.getByTestId('protection-send').click(), () => expect(page.getByTestId('protection-waiting')).toBeVisible(), partner);
    expect(doc.attachments).toHaveLength(1);
    expect(doc.attachments[0]).toMatchObject({ filename: 'Partner-protection-B.pdf', mimeType: 'application/pdf' });
    expect(Buffer.from(doc.attachments[0]!.base64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    expect(doc.text).not.toContain(customer);
    await expect(leg(page)).toHaveAttribute('data-state', 'protection_sent');

    // the partner replies (a mail in the thread); it is stored and READ BY A PERSON: nothing is read for prices and nothing is sent
    const before = (await outbox()).length;
    const reply = await deliver(SARA_MAILBOX, replyTo(doc, partner, 'Signed. Our stamped copy is attached.', { fromName: 'Han River Lines' }));
    expect(reply.outcome, reply.reason).toBe('handled');
    await page.reload();
    await expect(leg(page)).toHaveAttribute('data-state', 'reply_in');
    await expect(page.getByTestId('reply-text')).toContainText('Signed');
    await expect(page.getByTestId('booking-write')).toHaveCount(0);   // not before the reply is read
    await page.getByTestId('reply-read').click();
    await expect(leg(page)).toHaveAttribute('data-state', 'ready');

    // the shipper and the consignee, as the customer's mail named them, are checked once; then ask-once choice 2 where it applies
    // (whether choice 2 is asked first depends on what answered it earlier in the run, so no count of the write button is assumed here)
    await page.getByTestId('parties-confirm').click();
    await expect(page.getByTestId('parties-confirmed')).toBeVisible();
    await askOnce(page, lang, 'name_only');
    await page.getByTestId('booking-write').click();
    await expect(page.getByTestId('booking-draft')).toBeVisible();
    const text = await page.getByTestId('booking-body').innerText();
    expect(text).toContain('Shipper: Hanbo Manufacturing Ltd');
    expect(text).toContain('Consignee: Doha Imports LLC');
    expect(text).not.toContain('Ningbo');                                            // choice 2: the name and nothing else
    expect(text).toContain('USD 1,000.00');                                           // the partner's own rate
    for (const x of [customer, '1,120', 'markup', 'margin', 'profit']) expect(text.toLowerCase(), x).not.toContain(x.toLowerCase());
    expect((await outbox()).length).toBe(before);                                    // the draft sent nothing

    const booking = await sendOne(() => page.getByTestId('booking-send').click(), () => expect(page.getByTestId('booking-confirmed')).toBeVisible(), partner);
    expect(booking.text).toContain('Shipper: Hanbo Manufacturing Ltd');
    expect(booking.text).not.toContain(customer);
    await expect(page.getByTestId('passed-on-note')).toBeVisible();                   // choice 1: after the booking confirmation was sent
    await expect(page.getByTestId('handover-links')).toBeVisible();

    // the two hand-over documents: operations has no money; accounts has the selling price and the partner's rate and no markup
    const ops = await (await page.request.get((await page.getByTestId('handover-ops-csv').getAttribute('href'))!)).text();
    const acc = await (await page.request.get((await page.getByTestId('handover-acc-csv').getAttribute('href'))!)).text();
    for (const csv of [ops, acc]) { expect(csv).toContain('Internal: do not send to the customer'); expect(csv).not.toMatch(/markup|profit|margin/i); }
    expect(ops).toContain('Hanbo Manufacturing Ltd'); expect(ops).not.toContain('USD'); expect(ops).not.toContain('1,120');
    expect(acc).toContain('USD 1,120.00'); expect(acc).toContain('USD 1,000.00');
    const pdf = await page.request.get((await page.getByTestId('handover-acc-pdf').getAttribute('href'))!);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');

    // decision 66: "Prepare mail" beside the download. An address outside the company is refused (nothing is drafted); an inside address makes a draft with the PDF attached; Send is one mail, to the colleague
    await page.getByTestId('handover-acc-prepare').click();
    await page.getByTestId('handover-acc-to').fill('accounts@outside-firm.example');
    await page.getByTestId('handover-acc-make').click();
    await expect(page.getByTestId('handover-acc-error')).toContainText(say(lang, 'is not inside the company', 'ليس داخل الشركة'));
    await expect(page.getByTestId('handover-acc-mail-draft')).toHaveCount(0);
    await page.getByTestId('handover-acc-to').fill('omar@e2e.test');
    await page.getByTestId('handover-acc-make').click();
    await expect(page.getByTestId('handover-acc-mail-draft')).toBeVisible();
    await expect(page.getByTestId('handover-acc-mail-body')).toContainText('Internal: do not send to the customer');
    const handed = await sendOne(() => page.getByTestId('handover-acc-mail-send').click(), () => expect(page.getByTestId('handover-acc-sent')).toBeVisible(), 'omar@e2e.test');
    expect(handed.attachments.map((a) => a.filename)).toEqual(expect.arrayContaining([expect.stringMatching(/^Handover-accounts-.+\.pdf$/)]));

    // "Passed on by me" (decision 38): the won RFQ is in that smart folder (decision 63), and no longer under "Won" or "Needs me"; it is still Sara's
    await expect((await smartFolder(page, 'passed_on')).filter({ hasText: customer })).toHaveCount(1);
    await expect((await smartFolder(page, 'won')).filter({ hasText: customer })).toHaveCount(0);
    await expect((await smartFolder(page, 'needs_me')).filter({ hasText: customer })).toHaveCount(0);
    await page.goto(paneUrl(rfq.id));
    await expect(page.getByTestId('booking-confirmed')).toBeVisible();
    await page.goto(`/rfqs/${rfq.id}`);   // the timeline is on the read-only details page
    const tl = page.getByTestId('timeline');
    for (const [en, a] of [['The protection document was drafted for a partner', 'كُتبت مسودة مستند الحماية لشريك'], ['The partner’s reply was read', 'قُرئ رد الشريك'], ['The booking confirmation was sent', 'أُرسل تأكيد الحجز'],
      ['Hand-over document for operations made', 'أُعدّ مستند التسليم للعمليات'], ['Moved to Passed on by me', 'انتقل إلى «ما سلّمته»']] as const) await expect(tl).toContainText(say(lang, en, a));
  });

  test('"No" with a reason skips the document; "I sent it myself" confirms without a mail; the documents follow', async ({ page }, info) => {
    const lang = langOf(info);
    const rfq = await rfqOf(page, `After Won Skip ${lang}`);
    await page.goto(paneUrl(rfq.id));
    await page.getByTestId('outcome-won').click();
    await page.getByTestId('outcome-confirm').click();
    await expect(page.getByTestId('outcome-card')).toHaveAttribute('data-status', 'won');
    await expect(page.getByTestId('ask-once')).toHaveCount(0);   // asked once: the first won RFQ asked it
    await expect(leg(page)).toHaveAttribute('data-state', 'asking');
    await page.getByTestId('protection-no').click();
    await expect(page.getByTestId('skip-save')).toBeDisabled();   // a reason from the list first
    await page.getByTestId('leg-reason').selectOption('partner_known_in_practice');
    await page.getByTestId('skip-save').click();
    await expect(leg(page)).toHaveAttribute('data-state', 'ready');
    const before = (await outbox()).length;
    await page.getByTestId('booking-by-hand').click();
    await expect(page.getByTestId('booking-confirmed')).toBeVisible();
    expect((await outbox()).length).toBe(before);   // recorded, not sent
    await page.getByTestId('detail-number').fill('BK-7781');
    await page.getByTestId('detail-save').click();
    await expect(page.getByTestId('passed-on-note')).toBeVisible();
    const ops = await (await page.request.get((await page.getByTestId('handover-ops-csv').getAttribute('href'))!)).text();
    expect(ops).toContain('BK-7781');
    await expect((await smartFolder(page, 'passed_on')).filter({ hasText: `After Won Skip ${lang}` })).toHaveCount(1);
  });
});
