import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { api, expectDirection, state, type Lang } from '../support';

/**
 * Phase 8 in a real browser, English and Arabic (right to left): supplier invoices, Insights, Alex (ask, with the records it used), and Build with Alex (preview, the Owner approves,
 * a request that needs code is only logged). Checked in the page and through the API.
 */
test.describe.configure({ mode: 'serial' });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;

test('Alex answers with the records it used, as the person, and never sends', async ({ page }, info) => {
  const l = lang(info), s = state();
  const ref = ((await api(page, 'GET', `/jobs/${s.sx[l].job}`)).body as { reference: string }).reference;
  await page.goto('/alex'); await expectDirection(page, l);
  await page.getByTestId('alex-question').fill(`status of job ${ref}`);
  await page.getByTestId('alex-send').click();
  await expect(page.getByTestId('alex-answer').first()).toContainText(ref);
  await expect(page.getByTestId('alex-turn').first().locator(`a[href="/jobs/${s.sx[l].job}"]`)).toBeVisible();
  await page.getByTestId('alex-question').fill('remind me to chase the carrier invoice');
  await page.getByTestId('alex-send').click();
  await expect(page.getByTestId('alex-answer').first()).toContainText('chase the carrier invoice');
  const tasks = (await api(page, 'GET', '/tasks')).body as { tasks: Array<{ title: string }> };
  expect(tasks.tasks.some((t) => t.title.includes('chase the carrier invoice'))).toBe(true);
  await page.screenshot({ path: `e2e/.results/alex-${l}.png`, fullPage: true });
});

test('Build with Alex: a proposal is previewed, the Owner approves it, and the column exists; a code request is only logged', async ({ page }, info) => {
  const l = lang(info), name = `PO ${l} ${Date.now() % 100000}`;
  await page.goto('/alex');
  await page.getByTestId('alex-build').fill(`add a column “${name}” to jobs`);
  await page.getByTestId('alex-propose').click();
  await expect(page.getByTestId('build-outcome')).toHaveAttribute('data-outcome', 'proposed');
  await expect(page.getByTestId('build-outcome')).toContainText(name);
  expect(((await api(page, 'GET', '/config/custom-fields?entity=job')).body as Array<{ label_en: string }>).some((f) => f.label_en === name)).toBe(false); // nothing saved yet
  await page.reload();
  const card = page.locator('[data-testid=config-change][data-status=proposed]', { hasText: name });
  await card.getByTestId('approve-change').click();
  await expect(page.locator('[data-testid=config-change][data-status=applied]', { hasText: name })).toBeVisible();
  expect(((await api(page, 'GET', '/config/custom-fields?entity=job')).body as Array<{ label_en: string }>).some((f) => f.label_en === name)).toBe(true);
  await page.getByTestId('alex-build').fill('connect MARSA to SAP so invoices flow there');
  await page.getByTestId('alex-propose').click();
  await expect(page.getByTestId('build-outcome')).toHaveAttribute('data-outcome', 'change_request');
  await page.reload();
  await expect(page.getByTestId('change-request').first()).toBeVisible();
});

test('a supplier invoice is recorded against a job, compared, and shown line by line', async ({ page }, info) => {
  const l = lang(info), s = state();
  const ref = ((await api(page, 'GET', `/jobs/${s.sx[l].job}`)).body as { reference: string }).reference;
  await page.goto('/invoices'); await expectDirection(page, l);
  await page.locator('input[name=supplier]').fill(l === 'ar' ? 'شركة الخليج للملاحة Gulf Lines' : 'Gulf Lines');
  await page.locator('input[name=invoice-no]').fill(`GL-${l}-${Date.now() % 100000}`);
  await page.locator('input[name=job-ref]').fill(ref);
  await page.locator('input[name=line-desc-0]').fill('Ocean freight 40HC');
  await page.locator('select[name=line-cat-0]').selectOption('freight');
  await page.locator('input[name=line-amt-0]').fill('1800');
  await page.getByTestId('record-invoice').click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}/);
  await expectDirection(page, l);
  await expect(page.getByTestId('invoice-line')).toHaveCount(1);
  await page.getByTestId('check-invoice').click();
  await expect(page.getByTestId('invoice-line').first()).not.toHaveAttribute('data-result', '');
  await page.screenshot({ path: `e2e/.results/invoice-${l}.png`, fullPage: true });
  await page.goto('/invoices');
  await expect(page.getByTestId('purchase-invoice').first()).toBeVisible();
});

test('Insights opens for the Owner on the dashboard, with the detailed reports one click away', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/insights'); await expectDirection(page, l);
  await expect(page.locator('.in-kpis .in-hero')).toHaveCount(4);
  await expect(page.locator('.in-chart').first()).toBeVisible();
  await page.goto('/insights?report=jobs'); await expectDirection(page, l);
  await expect(page.getByTestId('tab-jobs')).toBeVisible();
  await expect(page.getByTestId('report')).toBeVisible();
  await page.getByTestId('tab-quotes').click();
  await expect(page.getByTestId('report')).toHaveAttribute('data-report', 'quotes');
  await page.screenshot({ path: `e2e/.results/insights-${l}.png`, fullPage: true });
});

/** The made-up supplier invoices (test-corpus-parity), sent as an email: English run gets the carrier's invoice, Arabic run the terminal's, so the two runs never meet. */
const INVOICE = { en: { file: 'SIN-108_supplier_invoice.pdf', no: 'GSL-INV-26-0412', supplier: 'GULF STAR SHIPPING LINE LLC', results: ['ok', 'unexpected', 'unexpected'] }, ar: { file: 'SIN-109_supplier_invoice.pdf', no: 'SPT-26-8891', supplier: 'SAMPLE PORT TERMINAL SERVICES WLL', results: ['over', 'unexpected', 'at_cost'] } } as const;

test('an email with a supplier invoice becomes an invoice on the job and a task with its differences', async ({ page }, info) => {
  const l = lang(info), s = state(), inv = INVOICE[l];
  const pdf = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test-corpus-parity/documents', inv.file));
  const eml = ['From: billing@supplier.example.test', 'To: accounts@e2e.test', `Subject: Invoice ${inv.no} for J-26-00777`, 'Date: Sat, 20 Sep 2026 09:00:00 +0000', `Message-ID: <${inv.no}-${l}@supplier.example.test>`,
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '', '--B', 'Content-Type: text/plain', '', 'Please find our invoice attached.', '--B', `Content-Type: application/pdf; name="${inv.file}"`,
    `Content-Disposition: attachment; filename="${inv.file}"`, 'Content-Transfer-Encoding: base64', '', pdf.toString('base64').replace(/(.{76})/g, '$1\r\n'), '--B--', ''].join('\r\n');
  await page.goto('/invoices'); await expectDirection(page, l);
  const dropped = await page.evaluate(async ([shipment, body]) => {
    const csrf = decodeURIComponent(document.cookie.split('; ').find((x) => x.startsWith('marsa_csrf='))?.slice(11) ?? '');
    const f = new FormData(); f.set('file', new File([body as string], 'invoice.eml', { type: 'message/rfc822' }));
    const r = await fetch(`/api/proxy/shipments/${shipment}/mail`, { method: 'POST', headers: { 'x-csrf-token': csrf }, body: f });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [s.inv[l], eml] as const);
  expect(dropped.status).toBeLessThan(300);
  expect(dropped.body.attachments).toEqual([{ filename: inv.file, outcome: 'added' }]);
  // The worker reads the document; the pass picks it up once it is applied.
  await expect(async () => {
    await page.getByTestId('read-email-invoices').click();
    await expect(page.getByTestId('email-invoices-message')).toContainText(/(^|\s)1\s/, { timeout: 4000 });
  }).toPass({ timeout: 60_000 });
  await page.reload();
  const row = page.locator('[data-testid=purchase-invoice]', { hasText: inv.no });
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-status', 'checked');
  await row.getByRole('link').click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}/);
  await expectDirection(page, l);
  await expect(page.getByTestId('invoice-line')).toHaveCount(3);
  expect(await page.getByTestId('invoice-line').evaluateAll((els) => els.map((e) => e.getAttribute('data-result')))).toEqual([...inv.results]);
  const tasks = (await api(page, 'GET', '/tasks')).body as { tasks: Array<{ title: string }> };
  expect(tasks.tasks.some((x) => x.title.includes(`invoice ${inv.no} on J-26-00777`))).toBe(true);
  await page.screenshot({ path: `e2e/.results/email-invoice-${l}.png`, fullPage: true });
});
