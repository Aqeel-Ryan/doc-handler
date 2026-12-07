import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf, unique } from './intake-support';
import { paneUrl, lookBack } from './review-support';

const LABEL = /Read from an image: check it against the attachment|قُرئ من صورة: قارنوه بالمرفق/;
const BLOCKED = /Fields were read from an image: confirm them before asking partners|قُرئت حقول من صورة: أكّدوها قبل سؤال الشركاء/;
// a tiny JPEG: the fake reader (E2E_FAKE_VISION=1) never looks at the bytes, but the real file checks (type from the bytes) still run
const MARK = /Image read: confirm|قراءة من صورة: يلزم التأكيد/;   // the details page's mark of an RFQ whose image reading waits for a person (the board that showed it is gone: round 3.2)
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

async function openRfqOf(page: Page, customer: string, which: 'check' | 'rfq' = 'check') {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(which === 'check' ? paneUrl(row!.id, 'check_request') : `/rfqs/${row!.id}`);
  await expect(page.getByTestId(which === 'check' ? 'check-request-page' : 'rfq-page')).toBeVisible();
  return row!.id;
}

test.describe.serial('a customer request that arrived as a scan or a photo', () => {
  test('the RFQ is marked, and "Check the request" labels it with each field, its sentence and the attachment', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Image Rfq ${lang}`, 'rfq');
    await expect(page.getByTestId('badges')).toContainText(MARK);
    await openRfqOf(page, `Image Rfq ${lang}`);
    await expect(page.getByTestId('image-read-label')).toHaveText(LABEL);
    const origin = page.locator('[data-testid="image-fields"] [data-field="origin"]');
    await expect(origin.getByTestId('image-evidence')).toContainText('Please quote 1 x 40HC ceramic tiles from Shanghai to Hamad FOB');
    await expect(origin.getByTestId('image-file')).toContainText('request-scan.jpg');
    await expect(page.getByTestId('image-read').getByTestId('rfq-image-confirm')).toBeVisible();
  });

  test('"Looks right" is refused with the readiness message until a person ticks that the fields were checked', async ({ page }, info) => {
    await openRfqOf(page, `Image Rfq ${langOf(info)}`);
    await expect(page.getByTestId('readiness')).toContainText(BLOCKED);
    await expect(page.getByTestId('rfq-image-confirm')).not.toBeChecked();   // nothing is ticked for the person
    await page.getByTestId('looks-right').click();
    await expect(page.getByTestId('refusal-start')).toContainText(BLOCKED);
  });

  test('a correction and one tick confirm with the one button: the person is recorded, the readiness note goes', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfqOf(page, `Image Rfq ${lang}`);
    await page.getByTestId('image-input-goods').fill('porcelain tiles');
    await page.getByTestId('rfq-image-confirm').check();
    await page.getByTestId('looks-right').click();
    await expect(page.getByTestId('rfq-pane')).toHaveAttribute('data-step', 'ask_partners');
    await lookBack(page, 'check_request');   // the pane moved on to "Ask the partners": the request is on "Check the request"
    await expect(page.getByTestId('rfq-image-confirmed')).toBeVisible();
    await expect(page.getByTestId('image-by-goods')).toBeVisible();
    await expect(page.getByTestId('image-read-label')).toBeVisible();   // the fields stay marked, now as checked
    await expect(page.getByTestId('readiness')).toHaveCount(0);
    const d = await apiGet<{ rfq: { cargo: { goods: string } }; imageRead: { confirmed: boolean; confirmedBy: { name: string } } }>(page, `/rfqs/${id}`);
    expect(d.rfq.cargo.goods).toBe('porcelain tiles');
    expect(d.imageRead).toMatchObject({ confirmed: true, confirmedBy: { name: 'Sara Coordinator' } });
    await openRfqOf(page, `Image Rfq ${lang}`, 'rfq');
    await expect(page.getByTestId('badges')).not.toContainText(MARK);
  });
});

test('"Read an image" on the New RFQ page fills the form from the picture, marks it, and the RFQ made from it waits for a person', async ({ page }, info) => {
  const lang = langOf(info);
  await page.goto('/rfqs/new');
  await expect(page.getByTestId('read-image-card')).toBeVisible();
  await expect(page.getByTestId('image-read')).toBeDisabled();
  await page.getByTestId('image-files').setInputFiles({ name: 'request.jpg', mimeType: 'image/jpeg', buffer: JPEG });
  await page.getByTestId('image-read').click();
  const summary = page.getByTestId('image-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toContainText(LABEL);
  await expect(summary.locator('[data-field="origin"]')).toContainText('Shanghai');
  await expect(summary.locator('[data-field="origin"]')).toContainText('2 x 40HC tiles from Shanghai to Jebel Ali');
  await expect(page.getByTestId('mode-FCL')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('input[name="eq-count"]')).toHaveValue('2');
  await expect(page.locator('input[name="customerName"]')).toHaveValue('Gulf Tiles Trading');
  await page.locator('input[name="customerName"]').fill(unique(`Image New ${lang}`));
  await page.locator('input[name="contactEmail"]').fill(`ahmed-${Date.now().toString(36)}@image-new.test`);
  await page.getByTestId('create-rfq').click();
  await expect(page).toHaveURL(/\/inbox\?rfq=[0-9a-f-]{36}&step=check_request$/);   // its pane in the inbox, on "Check the request" (round 3.2)
  await expect(page.getByTestId('image-read-label')).toHaveText(LABEL);
  await expect(page.getByTestId('rfq-image-confirm')).toBeVisible();
  await expect(page.getByTestId('image-read').locator('[data-field="origin"]').getByTestId('image-evidence')).toContainText('Shanghai');
});

test('typing a request by hand stays open when reading images is off: the same form, no image flag', async ({ page }) => {
  await page.goto('/rfqs/new');
  await expect(page.getByTestId('new-rfq-form')).toBeVisible();
  await expect(page.getByTestId('paste-box')).toBeVisible();
  await expect(page.getByTestId('image-summary')).toHaveCount(0);
});

test('the attachment is fetched from the mailbox and shown beside the values read, with locked-down headers', async ({ page }, info) => {
  const id = await openRfqOf(page, `Attach image ${langOf(info)}`);
  const img = page.getByTestId('attachment-image');
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0);
  const r = await page.request.get(`/api/proxy/rfqs/${id}/image-attachment?file=request-scan.jpg`);
  expect(r.status()).toBe(200);
  expect(r.headers()['content-type']).toBe('image/png');   // from the bytes, whatever the file is called
  expect(r.headers()['content-disposition']).toContain('inline');
  expect(r.headers()['x-content-type-options']).toContain('nosniff');
  expect(r.headers()['cache-control']).toBe('no-store');
  expect(r.headers()['content-security-policy']).toContain('sandbox');
});

test('a mail the mailbox no longer has: the file name and "open it in your mailbox"', async ({ page }, info) => {
  await openRfqOf(page, `Attach gone ${langOf(info)}`);
  await expect(page.getByTestId('image-attachment')).toContainText('request-scan.jpg');
  await expect(page.getByTestId('attachment-unreachable')).toContainText(/open it in your mailbox|افتحوه في صندوق بريدكم/);
});

test('an RFQ with no mail behind it (an upload) says the file was not stored', async ({ page }, info) => {
  await openRfqOf(page, `Image Rfq ${langOf(info)}`);
  await expect(page.getByTestId('attachment-uploaded')).toContainText(/was not stored|ولم يُحفظ/);
});
