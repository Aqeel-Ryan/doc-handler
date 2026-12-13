import { expect, test } from '@playwright/test';
import { asPerson, policy, system } from './roles';
import { SEEDED_PHOTO } from '../seed-files';
import { apiGet, apiSend, langOf, unique } from './intake-support';
import { outbox, replyTo, deliver, sendOne, sendsNothing, SARA_MAILBOX } from './journey-support';
import { PEOPLE, openTip } from './support';
import { SEAWAY, answerOption, askPartners, confirmName, finish, handQuote, isAr, looksRight, mailRfq, reviewPriceUi, saveAnswers, say, tag, tickName, toScreen, lookBack, paneUrl } from './review-support';

// The two review screens (decision 23): "Check the request" (/rfqs/<id>/check) and "Review the price" (/rfqs/<id>/price). docs/records/CHECKS-INVENTORY.md lists fifteen checks the SERVER enforces; each test below
// is named with a check id ("[screen:<id>]") and proves that the person SEES that check on the screen where it applies: the notice, the button held back, or the refusal in words. Where the check only shows after a
// refused act, the test does the act with the real buttons. Every test makes its own RFQ (from its own mail, or through the API) with names of its own, so none touches the seed or another test.
// Set-up that is not what a test is about (a partner's typed price, the comparison, the choice) goes through the real API as the signed-in person.

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);   // a tiny JPEG: the fake reader never looks at the bytes
const CONSIGNEE = { en: 'Zorvath Quillen Trading LLC', ar: 'Dravik Montell Shipping LLC' } as const;   // e2e/seed.ts: the list "E2E Review Screens Watch"

test.describe('the review screens show the server\'s checks', () => {
  test.describe.configure({ timeout: 300_000 });

  test('[screen:customer_address_confirmed] "Check the request" says the address is not confirmed; on "Review the price" Send is refused in plain words until one click confirms it', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const customerMail = `ahmed@abc-${t}.test`;
    const brand = `Abc${t[0]!.toUpperCase()}${t.slice(1)}`;   // a customer of this run's own
    const arrived = await deliver(SARA_MAILBOX, {
      from: 'omar@e2e.test', fromName: 'Omar Coordinator', to: [SARA_MAILBOX], subject: `Quote for ${brand}`,
      text: isAr(lang) ? `نرجو تسعير شنغهاي إلى حمد 2x40HC لشركة ${brand} Trading، جهة الاتصال أحمد ${customerMail}` : `Hi, please quote Shanghai to Hamad 2x40HC for ${brand} Trading, contact Ahmed ${customerMail}. Thanks, Omar`,
    });
    expect(arrived.outcome, arrived.reason).toBe('rfq');
    const id = arrived.rfqId!;
    await toScreen(page, id, 'check');
    const box = page.getByTestId('address-confirm');
    await expect(box).toContainText(say(lang, 'Address not confirmed', 'العنوان غير مؤكد'));
    await expect(box).toContainText(customerMail);
    await expect(page.getByTestId('address-ok')).not.toBeChecked();   // nothing is answered for the person
    // the name is ticked and the partners are asked; the address is left as it is
    if (await page.getByTestId('name-confirm').count()) await tickName(page, lang);
    await page.getByTestId('looks-right').click();
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toBeVisible();

    // a priced option is chosen, the quotation is drafted on "Review the price", and Send is refused with the plain message: nothing leaves
    await handQuote(page, id, SEAWAY.name);
    await toScreen(page, id, 'price');
    await reviewPriceUi(page, lang);
    await expect(page.getByTestId('check-owed')).toContainText(say(lang, 'The customer address is not confirmed yet', 'لم يُؤكَّد عنوان العميل بعد'));
    await sendsNothing(async () => {
      await page.getByTestId('draft-send').click();
      await expect(page.getByTestId('draft-msg')).toContainText(say(lang, 'is not confirmed: it did not come from a verified sender', 'غير مؤكد: لم يأتِ من مرسل تم التحقق منه'));
    });
    // one tick confirms it, on "Check the request" (the partners were asked: "Save these answers"); the notice goes and the quotation goes
    await toScreen(page, id, 'check');
    await page.getByTestId('address-ok').check();
    await saveAnswers(page);
    await expect(page.getByTestId('address-ok')).toHaveCount(0);
    await toScreen(page, id, 'price');
    await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.getByTestId('quotation-sent')).toBeVisible(), customerMail);
    await finish(page, lang);
  });

  test('[screen:customer_name_confirmed] a customer name made from the mail is flagged on both screens; the quotation draft is refused with the reason until one click confirms it', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    await expect(page.getByTestId('name-confirm')).toContainText(say(lang, 'Customer name', 'اسم العميل'));
    await expect(page.getByTestId('name-confirm')).toContainText(say(lang, 'A quotation cannot be drafted until you confirm the name', 'لا يمكن إعداد عرض سعر قبل تأكيد الاسم'));
    await expect(page.getByTestId('name-ok')).toBeVisible();   // nothing is answered for the person
    await page.getByTestId('looks-right').click();   // the partners are asked; the name is not ticked
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toBeVisible();
    await handQuote(page, rfq.id, SEAWAY.name, { covers: { origin: false, freight: true, destination: true } });
    await toScreen(page, rfq.id, 'price');
    await expect(page.getByTestId('check-owed')).toContainText(say(lang, 'The customer name is not confirmed yet', 'لم يُؤكَّد اسم العميل بعد'));
    await answerOption(page);
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-error')).toBeVisible();   // the server's refusal, in the person's words
    await expect(page.getByTestId('quotation-error')).toContainText(say(lang, 'customer name is not confirmed', 'اسم العميل غير مؤكد'));
    await expect(page.getByTestId('quotation-summary')).toHaveCount(0);
    await toScreen(page, rfq.id, 'check');
    await confirmName(page, lang);
    await toScreen(page, rfq.id, 'price');
    await reviewPriceUi(page, lang);
    await finish(page, lang);
  });

  test('[screen:lane_places_equipment] a request without its places or equipment lists what is missing, and "Looks right" is refused with it', async ({ page }, info) => {
    const lang = langOf(info);
    const made = await apiSend<{ id: string }>(page, 'POST', '/rfqs', { customer: { name: unique('E2E Blank'), email: `b${Date.now().toString(36)}@blank-e2e.test` }, lane: { mode: 'FCL', equipment: {} }, source: 'form' });
    await toScreen(page, made.id, 'check');
    const notice = page.getByTestId('readiness');
    await expect(notice).toContainText(say(lang, 'Partner requests cannot start yet. Still missing:', 'لا يمكن بدء طلبات الشركاء بعد. ما زال ناقصاً:'));
    const words = { origin: ['Where it ships from', 'من أين تُشحن'], destination: ['Where it ships to', 'إلى أين تُشحن'], container_type: ['Container type', 'نوع الحاوية'] } as const;
    for (const [f, [en, a]] of Object.entries(words)) await expect(notice.locator(`li[data-field="${f}"]`)).toContainText(say(lang, en, a));
    await expect(notice.locator('li[data-field="count"]')).toBeVisible();
    await page.getByTestId('looks-right').click();
    await expect(page.getByTestId('refusal-start')).toContainText(say(lang, 'where it ships from', 'من أين تُشحن'));   // the server's refusal, beside the button, in the person's words
    await expect(page.getByTestId('sourcing')).toHaveCount(0);   // no partner draft exists
    await finish(page, lang);
  });

  test('[screen:duplicate_hold] a possible duplicate holds the request on "Check the request" until a person writes a note that releases it', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const more = `Our ref: PO-77${Date.now() % 100000}`;   // the same shipment: size, goods and the customer's own reference agree
    const first = await mailRfq(page, lang, t, { more });
    const second = await mailRfq(page, lang, t, { more, subject: `Another enquiry, same shipment ${t}`, customerMail: first.customerMail });
    expect(second.id).not.toBe(first.id);
    await toScreen(page, second.id, 'check');
    await expect(page.getByTestId('duplicate-note')).toContainText(first.reference);
    await expect(page.getByTestId('duplicate-note')).toContainText(say(lang, 'Freight partners are not asked until you decide', 'لا يُسأل شركاء الشحن حتى تقرروا'));
    const notice = page.getByTestId('readiness');
    await expect(notice.locator('li[data-field="duplicate"]')).toContainText(say(lang, 'Decide about the possible duplicate', 'القرار بشأن احتمال التكرار'));
    await page.getByTestId('looks-right').click();   // no note: the server holds it, beside the button
    await expect(page.getByTestId('refusal-start')).toBeVisible();
    await expect(page.getByTestId('asked-partners')).toHaveCount(0);
    await notice.locator('input[name="releaseNote"]').fill(say(lang, 'A different shipment: checked with the customer.', 'شحنة أخرى: تحققنا مع العميل.'));
    await page.getByTestId('looks-right').click();   // the note releases the hold and the partners are asked, in one press
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toBeVisible();
    await expect(page.getByTestId('readiness')).toHaveCount(0);
    await finish(page, lang);
  });

  test('[screen:image_read_confirmed] fields read from an image are marked, hold "Looks right" until ticked as checked, and are confirmed with the one button', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/rfqs/new');
    await page.getByTestId('image-files').setInputFiles({ name: 'request.jpg', mimeType: 'image/jpeg', buffer: JPEG });
    await page.getByTestId('image-read').click();
    await expect(page.getByTestId('image-summary')).toBeVisible();
    await page.locator('input[name="customerName"]').fill(unique(`Image Screen ${lang}`));
    await page.locator('input[name="contactEmail"]').fill(`ahmed-${Date.now().toString(36)}@image-screen.test`);
    await page.getByTestId('create-rfq').click();
    await expect(page).toHaveURL(/\/inbox\?rfq=[0-9a-f-]{36}&step=check_request$/);   // its pane in the inbox, on "Check the request" (round 3.2)
    const id = new URL(page.url()).searchParams.get('rfq')!;

    await toScreen(page, id, 'check');
    await expect(page.getByTestId('image-read-label')).toHaveText(say(lang, 'Read from an image: check it against the attachment', 'قُرئ من صورة: قارنوه بالمرفق'));
    await expect(page.getByTestId('image-read').locator('[data-field="origin"]').getByTestId('image-evidence')).toContainText('Shanghai');
    await expect(page.getByTestId('readiness').locator('li[data-field="image_unconfirmed"]')).toContainText(say(lang, 'Fields were read from an image: confirm them before asking partners', 'قُرئت حقول من صورة: أكّدوها قبل سؤال الشركاء'));
    await expect(page.getByTestId('rfq-image-confirm')).not.toBeChecked();   // nothing is ticked for the person
    await page.getByTestId('looks-right').click();   // not ticked: the server refuses, beside the button
    await expect(page.getByTestId('refusal-start')).toBeVisible();
    await page.getByTestId('rfq-image-confirm').check();
    await page.getByTestId('looks-right').click();
    // the pane moves on to "Ask the partners" when partner requests were drafted: the request stays on "Check the request"
    await expect(page.getByTestId('rfq-image-confirmed').or(page.getByTestId('pane-ask-partners'))).toBeVisible();
    if (await page.getByTestId('pane-ask-partners').count()) await lookBack(page, 'check_request');
    await expect(page.getByTestId('rfq-image-confirmed')).toBeVisible();
    await expect(page.getByTestId('readiness').locator('li[data-field="image_unconfirmed"]')).toHaveCount(0);
    await finish(page, lang);
  });

  test('[screen:partner_image_figures_confirmed] a price read from a partner\'s image is labelled on "Review the price", is picked there, and its figures are confirmed with the one button', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    const request = await askPartners(page, lang, SEAWAY);
    const scan = await deliver(SARA_MAILBOX, replyTo(request, SEAWAY.email, 'Dear colleague,\nPlease see our rate in the attached scan.\nRegards, Wei', { attachments: [{ filename: 'rate-scan.jpg', mime: 'image/jpeg', bytes: SEEDED_PHOTO }] }));
    expect(scan.outcome, scan.reason).toBe('handled');

    await toScreen(page, rfq.id, 'price');
    const row = () => page.locator(`[data-testid="quote-row"][data-partner="${SEAWAY.name}"]`).first();
    await expect(row().getByTestId('image-label')).toHaveText(say(lang, 'Read from an image: check it against the attachment', 'قُرئ من صورة: قارنوه بالمرفق'));
    await expect(row().getByTestId('image-file')).toContainText('rate-scan.jpg');
    const option = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`);   // the comparison opened by itself
    await expect(option.getByTestId('ineligible-reason').first()).toHaveAttribute('data-code', 'image_unconfirmed');
    await expect(option.getByTestId('badge-ineligible')).toContainText(say(lang, 'Not confirmed', 'غير مؤكَّد'));
    await option.getByTestId('choose').check();   // it can be picked: the figures are checked on this screen, beside it
    const panel = page.getByTestId('image-confirm-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('image-confirm')).not.toBeChecked();
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    await expect(page.getByTestId('review-blocked')).toContainText(say(lang, 'Tick that you checked the figures', 'ضعوا علامة بأنكم راجعتم الأرقام'));
    await panel.getByTestId('image-confirm').check();
    for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0: the destination-charges question (DESTINATION-CHARGES.md rows R, Q, E)
    for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();
    // the coverage question is on the screen too (from what the quote says: nothing is confirmed yet, so Spot suggests no answer), and is answered by the person
    await expect(page.getByTestId('coverage-ask').getByTestId('coverage-pre-read')).toHaveAttribute('data-pre', 'none');
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    await page.getByTestId('coverage-ask').getByTestId('coverage-yes').check();
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await lookBack(page, 'compare');   // the pane moved on to "Send the quotation": the partners' prices are on "Compare prices"
    await expect(page.locator(`[data-testid="quote-row"][data-partner="${SEAWAY.name}"]`).first().getByTestId('image-confirmed')).toBeVisible();
    await finish(page, lang);
  });

  test('[screen:coverage_confirmed] picking an option on "Review the price" asks the coverage question, and nothing is chosen until a person answers and presses the one button', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);   // the name is ticked and the partners are asked, so that the draft is not refused for the name
    await handQuote(page, rfq.id, SEAWAY.name, { covers: { origin: false, freight: true, destination: true }, coverageText: 'port to port' });
    await toScreen(page, rfq.id, 'price');
    const row = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first();   // the comparison opened by itself
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-selected', 'no');   // nothing is picked for the person
    await row.getByTestId('choose').check();
    const ask = page.getByTestId('coverage-ask');
    await expect(ask).toBeVisible();
    await expect(ask.getByTestId('coverage-question')).toContainText(say(lang, 'This rate covers delivery to', 'هل يشمل هذا السعر التسليم إلى'));
    await expect(ask.getByTestId('coverage-question')).toContainText(/Hamad|حمد/);
    await expect(ask.getByTestId('coverage-pre-read')).toBeVisible();   // Spot's reading is text
    await expect(ask.getByTestId('coverage-yes')).not.toBeChecked();   // asked, not assumed
    await expect(ask.getByTestId('coverage-no')).not.toBeChecked();
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    await expect(page.getByTestId('review-blocked')).toContainText(say(lang, 'Answer the coverage question', 'أجيبوا عن سؤال التغطية'));
    await expect(row).not.toHaveAttribute('data-chosen', 'yes');
    await ask.getByTestId('coverage-yes').check();
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await lookBack(page);   // the pane moved on to "Send the quotation": the chosen option is on "Set the price"
    await expect(page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first()).toHaveAttribute('data-chosen', 'yes');
    await finish(page, lang);
  });

  test('[screen:incomplete_acknowledged] an option that does not price everything is chosen only after the person ticks what is not priced', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);   // FOB, our customer the buyer: freight AND destination are to be priced
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    await handQuote(page, rfq.id, SEAWAY.name);   // freight only
    await toScreen(page, rfq.id, 'price');
    const row = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first();
    await expect(row.getByTestId('part-destination')).toHaveAttribute('data-state', 'missing');
    await row.getByTestId('choose').check();
    for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
    const panel = page.getByTestId('ack-panel');
    await expect(panel).toContainText(say(lang, 'This option does not price everything', 'هذا الخيار لا يسعّر كل شيء'));
    await expect(panel.getByTestId('ack-item')).toHaveCount(1);
    await expect(panel.getByTestId('ack-item').first()).toHaveAttribute('data-component', 'destination');
    await expect(panel.getByTestId('ack-item').first()).toContainText(say(lang, 'I understand this is not priced and will be stated as not included', 'أُقرّ بأنه غير مسعّر وسيُذكر أنه غير مشمول'));
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    await expect(row).not.toHaveAttribute('data-chosen', 'yes');
    await panel.getByRole('checkbox').check();
    await expect(page.getByTestId('quotation-make')).toBeEnabled();
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await lookBack(page);
    await expect(page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first()).toHaveAttribute('data-chosen', 'yes');
    await finish(page, lang);
  });

  test('[screen:sanctions_match_blocks] a partner request to a party with a possible match is refused in words on "Check the request"; the match is read and cleared on "Review the price", and the send goes', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const consignee = CONSIGNEE[lang];
    const rfq = await mailRfq(page, lang, t, { more: isAr(lang) ? `المرسل إليه: ${consignee}` : `Consignee: ${consignee}` });
    await toScreen(page, rfq.id, 'check');
    await page.getByTestId('looks-right').click();
    await page.getByTestId('start-sourcing').click();
    const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`);
    await expect(draft).toHaveCount(1);
    await sendsNothing(async () => {
      await draft.getByTestId('sdraft-send').click();
      await expect(draft.getByTestId('sdraft-msg')).toContainText(say(lang, 'A possible sanctions match must be reviewed before this can be sent.', 'يجب مراجعة تطابق محتمل مع قوائم العقوبات قبل إرسال هذه الرسالة.'));
    });

    await toScreen(page, rfq.id, 'price');
    const hit = page.getByTestId('sanctions-open-hit');
    await expect(hit).toHaveCount(1);
    await expect(hit.getByTestId('hit-entry')).toContainText(consignee);
    await expect(page.getByTestId('sanctions-note')).toBeVisible();
    await hit.getByTestId('hit-not-same').click();
    await hit.getByTestId('hit-note').fill(say(lang, 'A different company: checked its registration.', 'شركة أخرى: تحققنا من سجلها التجاري.'));
    await hit.getByTestId('hit-submit').click();
    await expect(page.getByTestId('sanctions-open-hit')).toHaveCount(0);
    const again = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
    await expect(again).toHaveCount(1);
    await sendOne(() => again.getByTestId('sdraft-send').click(), () => expect(again).toHaveCount(0), SEAWAY.email);
    await finish(page, lang);
  });

  test('[screen:approval_before_send] with the manager\'s approval required, "Review the price" shows the quotation waiting and has no Send button', async ({ page, browser }, info) => {
    const lang = langOf(info), t = tag(lang);
    try {
      await system(browser, info, { managersEnabled: true });
      await policy(browser, info, { approvalMarkupPolicy: 'always' });
      const admin = await asPerson(browser, 'admin', info);
      try {
        const team = await apiGet<{ users: Array<{ id: string; email: string }> }>(admin.page, '/team');
        await apiSend(admin.page, 'PUT', `/team/users/${team.users.find((u) => u.email === PEOPLE.sara.email)!.id}/manager`, { managerId: team.users.find((u) => u.email === PEOPLE.mina.email)!.id });
      } finally { await admin.ctx.close(); }

      const rfq = await mailRfq(page, lang, t);
      await toScreen(page, rfq.id, 'check');
      await looksRight(page, lang);
      await handQuote(page, rfq.id, SEAWAY.name, { covers: { origin: false, freight: true, destination: true } });
      await toScreen(page, rfq.id, 'price');
      await answerOption(page);
      await expect(page.getByTestId('margin-needs-approval')).toBeVisible();
      if (isAr(lang)) await page.getByTestId('quotation-language').selectOption('ar');
      await page.getByTestId('quotation-make').click();
      await expect(page.getByTestId('draft-waiting-approval')).toContainText(say(lang, 'Waiting for approval by Mina Manager', 'بانتظار موافقة Mina Manager'));
      await expect(page.getByTestId('draft-send')).toHaveCount(0);
      await expect(page.getByTestId('approval-card').getByTestId('approval-waiting')).toBeVisible();
      await finish(page, lang);
    } finally {
      await policy(browser, info, { approvalMarkupPolicy: 'none' });
      const admin = await asPerson(browser, 'admin', info);
      try {
        const team = await apiGet<{ users: Array<{ id: string; email: string }> }>(admin.page, '/team');
        await apiSend(admin.page, 'PUT', `/team/users/${team.users.find((u) => u.email === PEOPLE.sara.email)!.id}/manager`, { managerId: null });
      } finally { await admin.ctx.close(); }
      await system(browser, info, { managersEnabled: false });
    }
  });

  test('[screen:no_customer_in_partner_text] a partner request that names the customer is refused on "Check the request", with the reason, and is not kept', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    expect(rfq.customer).not.toBe('');
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`);
    await expect(draft).toHaveCount(1);
    await expect(draft.locator('textarea[name="sdraftBody"]')).not.toHaveValue(new RegExp(rfq.customer, 'i'));
    await openTip(page, 'sourcing-no-send');
    await expect(page.getByTestId('sourcing-no-send')).toContainText(say(lang, 'A request never names the customer', 'ولا يذكر أي طلب اسم العميل'));
    const body = draft.locator('textarea[name="sdraftBody"]');
    await body.fill(`${await body.inputValue()}\nThis is for ${rfq.customer}.`);
    await draft.getByTestId('sdraft-save').click();
    await expect(draft.getByTestId('sdraft-msg')).toContainText(rfq.customer);
    await page.goto(paneUrl(rfq.id));   // read again: the RFQ's next step, "Ask the partners"
    await expect(page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).locator('textarea[name="sdraftBody"]')).not.toHaveValue(new RegExp(rfq.customer, 'i'));
    await finish(page, lang);
  });

  test('[screen:cargo_flag_answered] when the two readings of the mail do not agree on dangerous goods and temperature, "Check the request" asks both, holds "Looks right" until answered, and the partner request then says so', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    // the rules find "UN 1950" and "+8 °C"; with no model reading here (replay, no recording for this mail) neither is confirmed by a second reading, so both go to the person (round 5.0)
    const rfq = await mailRfq(page, lang, t, { more: say(lang, 'The cargo is aerosols, UN 1950. Keep at +2 to +8 °C.', 'البضاعة بخاخات UN 1950. تُحفظ بين +2 و +8 °C.') });
    await toScreen(page, rfq.id, 'check');
    const ask = page.getByTestId('cargo-questions');
    await expect(ask).toContainText(say(lang, 'Answer these before the partners are asked', 'أجيبوا عن هذه قبل سؤال الشركاء'));
    await expect(ask.locator('[data-testid="cargo-question"][data-kind="dangerous_goods"]')).toContainText(say(lang, 'Dangerous goods?', 'بضائع خطرة؟'));
    await expect(ask.locator('[data-testid="cargo-question"][data-kind="reefer"]')).toContainText(say(lang, 'Temperature controlled (a reefer)?', 'بضائع مبرّدة (حاوية مبرّدة)؟'));
    for (const id of ['cargo-dg-yes', 'cargo-dg-no', 'cargo-reefer-yes', 'cargo-reefer-no']) await expect(page.getByTestId(id)).not.toBeChecked();   // nothing is answered for the person
    const notice = page.getByTestId('readiness');
    await expect(notice.locator('li[data-field="cargo_dangerous_goods"]')).toContainText(say(lang, 'Answer: dangerous goods or not', 'أجيبوا: بضائع خطرة أم لا'));
    await expect(notice.locator('li[data-field="cargo_reefer"]')).toContainText(say(lang, 'Answer: a reefer with its temperature, or not', 'أجيبوا: حاوية مبرّدة مع درجة حرارتها، أم لا'));
    await page.getByTestId('looks-right').click();   // not answered: the server holds it, beside the button
    await expect(page.getByTestId('refusal-start')).toBeVisible();
    await expect(page.getByTestId('asked-partners')).toHaveCount(0);
    await page.getByTestId('cargo-dg-yes').check();
    await page.getByTestId('cargo-reefer-yes').check();
    await page.getByTestId('looks-right').click();   // a reefer with no temperature: refused beside its question, nothing kept
    await expect(page.getByTestId('refusal-cargo_reefer')).toBeVisible();
    await page.getByTestId('cargo-temp-min').fill('2');
    await page.getByTestId('cargo-temp-max').fill('8');
    await looksRight(page, lang);   // the answers and "ask the partners" in one press
    const detail = await apiGet<{ rfq: { cargo: { dangerousGoods: boolean; reefer: boolean } } }>(page, `/rfqs/${rfq.id}`);
    expect(detail.rfq.cargo).toMatchObject({ dangerousGoods: true, reefer: true });
    const body = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).locator('textarea[name="sdraftBody"]');
    await expect(body).toHaveValue(/dangerous goods|بضائع خطرة/);
    await expect(body).toHaveValue(/2 to 8°C/);
    await lookBack(page, 'check_request');
    await expect(page.getByTestId('cargo-questions')).toHaveCount(0);   // asked once
    await finish(page, lang);
  });

  test('[screen:quotation_current_and_valid] the draft shows its validity date; a quotation replaced in another window is refused at Send in words, and nothing leaves', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    await handQuote(page, rfq.id, SEAWAY.name, { covers: { origin: false, freight: true, destination: true } });
    await toScreen(page, rfq.id, 'price');
    await reviewPriceUi(page, lang);
    await expect(page.getByTestId('quotation-valid')).toContainText(/20\d\d-\d\d-\d\d/);   // the person reads how long it holds

    // the same quotation is withdrawn and made again from another window (a second tab, a colleague): this page still shows the old draft
    await apiSend(page, 'DELETE', `/rfqs/${rfq.id}/quotation`);
    await apiSend(page, 'POST', `/rfqs/${rfq.id}/quotation`, { validUntil: '2099-12-31', marginPct: 12, language: 'en', showRouting: false });
    await sendsNothing(async () => {
      await page.getByTestId('draft-send').click();
      await expect(page.getByTestId('draft-msg')).toContainText(isAr(lang) ? /ليست مسودة|استُبدل عرض السعر هذا أو سُحب/ : /not a draft|replaced or withdrawn/);
    });
    await finish(page, lang);
  });

  test('[screen:content_hash] a message changed after it was opened is not sent: "Review the price" shows the new text and says to read it again, then Send goes with what was read', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    await handQuote(page, rfq.id, SEAWAY.name, { covers: { origin: false, freight: true, destination: true } });
    await toScreen(page, rfq.id, 'price');
    await reviewPriceUi(page, lang);
    const before = await page.getByTestId('draft-body').inputValue();

    // another window (or the signature, the footer) changes the message after this page opened it
    const added = `\n${say(lang, 'P.S. Please confirm receipt.', 'ملاحظة: يرجى تأكيد الاستلام.')}`;
    await apiSend(page, 'PATCH', `/rfqs/${rfq.id}/quotation/message`, { body: before + added });
    await sendsNothing(async () => {
      await page.getByTestId('draft-send').click();
      await expect(page.getByTestId('notice-changed')).toContainText(say(lang, 'The message changed after you opened it. Read it again below, then press Send.', 'تغيّرت الرسالة بعد أن فتحتموها. اقرؤوها من جديد أدناه ثم اضغطوا إرسال.'));
    });
    await expect(page.getByTestId('draft-body')).toHaveValue(before + added);   // the page now shows exactly what would go
    await page.getByTestId('draft-save').click();   // the person has read it again: one save puts what is on screen under the new hash
    await expect(page.getByTestId('draft-send')).toBeEnabled();
    const sent = await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.getByTestId('quotation-sent')).toBeVisible(), rfq.customerMail);
    expect(sent.text).toContain(added.trim());
    await finish(page, lang);
  });

  test('[screen:send_limits_and_mailbox] a person whose mailbox is not allowed to send is refused at Send on "Review the price", in words, and nothing leaves', async ({ page, browser }, info) => {
    const lang = langOf(info);
    const omar = await asPerson(browser, 'omar', info);   // Omar's mailbox is connected for reading only (e2e/seed.ts): it may not send
    try {
      const p = omar.page;
      // Sara (who may send) makes the RFQ ready and passes it on to Omar, who now holds it and presses Send
      const sara = await mailRfq(page, lang, tag(lang));
      await toScreen(page, sara.id, 'check');
      await looksRight(page, lang);
      await handQuote(page, sara.id, SEAWAY.name, { covers: { origin: false, freight: true, destination: true } });
      const omarId = (await apiGet<{ user: { id: string } }>(p, '/me')).user.id;
      await apiSend(page, 'POST', `/rfqs/${sara.id}/pass-on`, { toUserId: omarId });
      const made = { id: sara.id };
      await toScreen(p, made.id, 'price');
      await reviewPriceUi(p, lang);
      await sendsNothing(async () => {
        await p.getByTestId('draft-send').click();
        await expect(p.getByTestId('draft-msg')).toContainText(say(lang, 'has not been allowed to send', 'لم يُسمح لصندوق بريدكم بالإرسال'));
      });
      await finish(p, lang);
    } finally { await omar.ctx.close(); }
  });

  test('[screen:no_send_without_person] "Looks right" only writes drafts: the screen says one goes when Send is pressed on it, nothing has left, and exactly one mail goes per press', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    await tickName(page, lang);
    const before = (await outbox()).length;
    await page.getByTestId('looks-right').click();
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toContainText(say(lang, 'Review the partner requests and send the drafts.', 'راجعوا طلبات الشركاء ثم أرسلوا المسودات.'));
    await openTip(page, 'sourcing-no-send');
    await expect(page.getByTestId('sourcing-no-send')).toContainText(say(lang, 'one goes only when you press Send on it', 'لا يُرسل أيّ منها إلا حين تضغطون'));
    const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
    await expect(draft).toHaveCount(1);
    await expect(draft.getByTestId('sdraft-send')).toBeEnabled();
    expect((await outbox()).length, 'nothing left when the drafts were made').toBe(before);
    // the price screen says the same about the quotation, and still nothing has left
    await toScreen(page, rfq.id, 'price');
    await openTip(page, 'sourcing-no-send');
    await expect(page.getByTestId('sourcing-no-send')).toContainText(say(lang, 'one goes only when you press Send on it', 'لا يُرسل أيّ منها إلا حين تضغطون'));
    expect((await outbox()).length).toBe(before);
    // one press, one mail (the requests are the RFQ's next step: "Ask the partners")
    await page.goto(paneUrl(rfq.id));
    await expect(page.getByTestId('pane-ask-partners')).toBeVisible();
    const again = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
    const sent = await sendOne(() => again.getByTestId('sdraft-send').click(), () => expect(again).toHaveCount(0), SEAWAY.email);
    expect(sent.text + sent.subject).not.toContain(rfq.customer);
    await finish(page, lang);
  });
});

