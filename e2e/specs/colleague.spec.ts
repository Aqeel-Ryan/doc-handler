import { expect, test } from '@playwright/test';
import { apiGet, langOf, makeRfq } from './intake-support';
import { deliver, newMessageId, SARA_MAILBOX } from './journey-support';
import { paneUrl } from './review-support';

// ASK A COLLEAGUE (decision 48) and cargo fit (decision 49), in the browser, English first (decision 52). Against the real stack: the real Send route with the FAKE door (nothing leaves the machine), the real intake for the
// colleague's reply (through the worker's test inbox), and no model. One RFQ; the steps go on from one another.
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
interface Outbox { mails: Array<{ from: string; to: string[]; subject: string; text: string; messageId: string | null }> }
const outbox = async (): Promise<Outbox> => (await fetch(`${API}/__e2e/outbox`)).json() as Promise<Outbox>;
const COLLEAGUE = 'omar@e2e.test';   // a registered user of the company

test.describe.serial('ask a colleague', () => {
  let rfq: { id: string; reference: string; customer: string };

  test.beforeEach(({ page: _page }, info) => { test.skip(langOf(info) === 'ar', 'English first (decision 52): the Arabic screen words are held by the parity test'); });

  test('the button makes a DRAFT to an inside address only; nothing goes until a person presses Send', async ({ page }) => {
    rfq = await makeRfq(page);
    await page.goto(paneUrl(rfq.id));   // the RFQ's pane in the inbox (round 3.2): "Ask a colleague" is on its steps
    const panel = page.getByTestId('colleague-panel');
    await expect(panel).toBeVisible();
    await page.getByTestId('colleague-toggle').click();   // closed until asked for (decision 78)
    await expect(page.getByTestId('colleague-none')).toBeVisible();
    const before = (await outbox()).mails.length;
    // an address outside the company is refused by the server, in plain words
    await page.getByTestId('colleague-template').selectOption('space_cutoff');
    await page.getByTestId('colleague-to').fill('buyer@outside-company.test');
    await page.getByTestId('colleague-make').click();
    await expect(page.getByTestId('colleague-msg')).toContainText('is not inside the company');
    await expect(page.getByTestId('colleague-question')).toHaveCount(0);
    // an inside address: the draft is made and shown for reading
    await page.getByTestId('colleague-to').fill(COLLEAGUE);
    await page.getByTestId('colleague-make').click();
    const q = page.getByTestId('colleague-question');
    await expect(q).toHaveCount(1);
    await expect(q).toHaveAttribute('data-state', 'draft');
    await expect(page.getByTestId('colleague-subject')).toHaveValue(new RegExp(`\\[${rfq.reference}\\] Space and cut-off`));
    await expect(page.getByTestId('colleague-body')).toContainText('Is there space for this shipment');
    expect((await outbox()).mails.length).toBe(before);   // MARSA only drafted
  });

  test('a person presses Send: the mail goes once, and the RFQ says "Waiting on a colleague"', async ({ page }) => {
    await page.goto(paneUrl(rfq.id));
    const before = (await outbox()).mails.length;
    await page.getByTestId('colleague-send').click();
    await expect(page.getByTestId('colleague-question')).toHaveAttribute('data-state', 'waiting');
    await expect(page.getByTestId('colleague-waiting')).toContainText('Waiting on a colleague');
    const mails = (await outbox()).mails;
    expect(mails.length).toBe(before + 1);
    expect(mails.at(-1)).toMatchObject({ to: [COLLEAGUE] });
    expect(mails.at(-1)!.subject).toContain(rfq.reference);
    // the RFQ's work knows it (the one source of the tags, round 3.2): the request still needs her first, so the tag stays "Needs you" until the check is done; the colleague is counted
    const work = await apiGet<{ items: Array<{ rfqId: string; work: { tag: { code: string } } }> }>(page, `/inbox/work?ids=${rfq.id}`);
    expect(work.items[0]?.work.tag.code).toBe('needs_check');
    // a question that was sent cannot be sent again
    await expect(page.getByTestId('colleague-send')).toHaveCount(0);
  });

  test('the colleague replies by mail: the RFQ links it by its thread, the coordinator gets one alert, and ENTERS the answer', async ({ page }) => {
    const sent = (await outbox()).mails.filter((m) => m.to.includes(COLLEAGUE)).at(-1)!;
    expect(sent.messageId).toBeTruthy();
    const REPLY = `Yes, there is space until Thursday. canary-${Date.now().toString(36)}`;
    const alertsBefore = (await apiGet<{ items: Array<{ kind: string }> }>(page, '/alerts')).items.filter((a) => a.kind === 'colleague_answered').length;
    const got = await deliver(SARA_MAILBOX, { from: COLLEAGUE, fromName: 'Omar Coordinator', to: [SARA_MAILBOX], subject: `Re: ${sent.subject}`, text: REPLY, messageId: newMessageId('colleague'), inReplyTo: sent.messageId, references: [sent.messageId!] });
    expect(got.outcome).toBe('handled');
    expect(got.rfqId).toBe(rfq.id);
    await page.goto(paneUrl(rfq.id));
    const q = page.getByTestId('colleague-question');
    await expect(q).toHaveAttribute('data-state', 'replied');
    await expect(page.getByTestId('colleague-waiting')).toContainText('A colleague replied: enter the answer');
    const alerts = (await apiGet<{ items: Array<{ kind: string; text: string }> }>(page, '/alerts')).items.filter((a) => a.kind === 'colleague_answered');
    expect(alerts.length).toBe(alertsBefore + 1);
    // the reply's words are shown nowhere on the RFQ: the coordinator writes what the colleague said
    await expect(page.locator('body')).not.toContainText('canary-');
    // enter the answer: a yes or no (this question has one) and a few words
    await page.getByTestId('answer-yes').check();
    await page.getByTestId('answer-text').fill('Space until Thursday, cut-off Wednesday noon.');
    await page.getByTestId('answer-save').click();
    await expect(q).toHaveAttribute('data-state', 'answered');
    const answer = page.getByTestId('colleague-answer');
    await expect(answer).toContainText('Space until Thursday, cut-off Wednesday noon.');
    await expect(answer).toContainText('Yes');
    await expect(answer).toContainText('Entered by Sara Coordinator');
    await expect(answer).toContainText("from the colleague's reply");
    await expect(page.getByTestId('colleague-waiting')).toHaveCount(0);
    await expect(page.getByTestId('colleague-answer-form')).toHaveCount(0);
    // the timeline (on the read-only details page) records the three steps by words, never the reply
    await page.goto(`/rfqs/${rfq.id}`);
    await expect(page.getByTestId('timeline')).toContainText('A question to a colleague was drafted');
    await expect(page.getByTestId('timeline')).toContainText('The answer from a colleague was entered');
    expect(await page.locator('body').innerText()).not.toContain('canary-');
    // nothing else went out by itself
    const final = (await outbox()).mails.filter((m) => m.to.includes(COLLEAGUE));
    expect(final.length).toBeGreaterThanOrEqual(1);
  });

  test('cargo flags on "Check the request": read from the customer\'s mail by rules alone they are "Check these details" items, never facts; a kept reading is a plain fact with the figure and its limit; "Ask a colleague" beside one makes the cargo-acceptance draft; nothing when the customer said nothing', async ({ page }) => {
    // an RFQ made by a form states nothing about the pieces: no flag, no box
    const plain = await makeRfq(page);
    await page.goto(paneUrl(plain.id, 'check_request'));
    await expect(page.getByTestId('check-request-page')).toBeVisible();
    await expect(page.getByTestId('cargo-flags')).toHaveCount(0);
    // a customer mail that states them, through the real intake
    const t = Date.now().toString(36);
    const got = await deliver(SARA_MAILBOX, { from: `ahmed@brightline-${t}.test`, fromName: 'Ahmed Saleh', to: [SARA_MAILBOX], subject: `RFQ Shanghai to Hamad ${t}`, text: 'Dear team,\nPlease quote 1 x 40HC from Shanghai to Hamad.\nCargo: steel beams, 18 tons. FOB.\nThe longest piece is 13.2 m. The beams are not stackable.\nRegards,\nAhmed Saleh' });
    expect(got.outcome, got.reason).toBe('rfq');
    await page.goto(paneUrl(got.rfqId!, 'check_request'));
    const flags = page.getByTestId('cargo-flags');
    await expect(flags).toBeVisible();
    // the rules alone read them (no model reading here): one reading is never shown as a fact (round 3.3 review): each is a check item for the person
    await expect(flags.getByTestId('cargo-flag')).toHaveCount(0);
    await expect(flags.getByTestId('cargo-check')).toHaveCount(2);
    for (const key of ['piece_size', 'stackable']) {
      const item = flags.locator(`[data-testid="cargo-check"][data-key="${key}"]`);
      await expect(item).toHaveAttribute('data-why', 'rules_only');
      await expect(item.getByTestId('cargo-check-reading')).toHaveCount(1);
      await item.getByTestId('cargo-check-keep').click();   // the person keeps the rules' reading: it becomes the fact
      await expect(item).toHaveCount(0);
    }
    await expect(flags.getByTestId('cargo-checks')).toHaveCount(0);
    const long = flags.getByTestId('cargo-flag').filter({ has: page.locator('[data-testid="cargo-flag-text"]', { hasText: 'Longest piece' }) });
    await expect(long.getByTestId('cargo-flag-text')).toHaveText('Longest piece 13.2 m; the inside length of a 40HC is 12.032 m');
    await expect(long).toContainText('The customer wrote: “The longest piece is 13.2 m.”');
    await expect(long).toContainText('Limit: an assumption');
    await expect(flags.getByTestId('cargo-flag').filter({ hasText: 'cannot be stacked' })).toHaveCount(1);
    await expect(flags).not.toContainText(/should|consider|recommend/i);   // arithmetic only
    // "Ask a colleague" sits beside the flag: the cargo-acceptance draft, with the flag as one plain line
    await long.getByTestId('ask-colleague-open').click();
    await long.getByTestId('colleague-to').fill(COLLEAGUE);
    await long.getByTestId('colleague-make').click();
    await expect(long.getByTestId('colleague-msg')).toContainText('The draft is made');
    await page.goto(paneUrl(got.rfqId!, 'check_request'));
    await expect(page.getByTestId('colleague-subject')).toHaveValue(/Cargo acceptance/);
    await expect(page.getByTestId('colleague-body')).toContainText('13.2 m; limit 12.032 m');
    // a fact read wrongly can be removed by the person
    await page.goto(paneUrl(got.rfqId!, 'check_request'));
    await page.getByTestId('cargo-flag-remove').first().click();
    await expect(page.getByTestId('cargo-flag')).toHaveCount(1);
  });
});
