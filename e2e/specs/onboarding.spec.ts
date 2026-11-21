import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { api, expectDirection, type Lang } from '../support';

/** Self-serve: the company's own address, a forwarded email with a document, the first shipment made for it, and the guided review (English and Arabic, right to left). */
test.describe.configure({ mode: 'serial' });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;
const pdf = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test-corpus/documents/05_packing_list.pdf'));
const API = process.env.API_URL ?? 'http://127.0.0.1:4100';
const SECRET = 'e2e-inbound-secret-0123456789abcdef';

test('forward an email with a document to your own address: it is read, a first shipment is made, and the guide leads to the review', async ({ page, request }, info) => {
  const l = lang(info);
  await page.goto('/start'); await expectDirection(page, l);
  await expect(page.getByTestId('connect-link')).toBeVisible();
  if (await page.getByTestId('make-address').count()) await page.getByTestId('make-address').click();
  const address = (await page.getByTestId('inbound-address').textContent())!.trim();
  expect(address).toMatch(/^in-[a-z2-7]{12}@in\.e2e\.test$/);
  const raw = ['From: customer@cust.example.test', 'To: ' + address, `Subject: Packing list ${l} ${Date.now()}`, 'Date: Fri, 20 Nov 2026 09:00:00 +0000', `Message-ID: <e2e-${l}-${Date.now()}@cust.example.test>`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '', '--B', 'Content-Type: text/plain', '', 'Please see attached.',
    '--B', 'Content-Type: application/pdf; name="pl.pdf"', 'Content-Disposition: attachment; filename="pl.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.concat([pdf, Buffer.from(`\n%e2e-${l}-${Date.now()}\n`)]).toString('base64').replace(/(.{76})/g, '$1\r\n'), '--B--', ''].join('\r\n');
  const bad = await request.post(`${API}/webhooks/inbound-email`, { data: { recipient: address, raw_base64: Buffer.from(raw).toString('base64') }, headers: { 'x-inbound-secret': 'wrong-wrong-wrong-wrong-wrong' } });
  expect(bad.status()).toBe(403);
  const ok = await request.post(`${API}/webhooks/inbound-email`, { data: { recipient: address, raw_base64: Buffer.from(raw).toString('base64') }, headers: { 'x-inbound-secret': SECRET } });
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toEqual({ status: 'accepted' });
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId('first-email')).toBeVisible({ timeout: 3000 });
    await expect(page.getByTestId('review-first').or(page.getByTestId('complete'))).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  expect(await page.getByTestId('step-first_email').getAttribute('data-done')).toBe('true');
  const state = (await api(page, 'GET', '/onboarding')).body as { first_document: { id: string } | null };
  expect(state.first_document).not.toBeNull();
  await page.goto(`/review/${state.first_document!.id}`);
  await expectDirection(page, l);
  await page.screenshot({ path: `e2e/.results/onboarding-${l}.png`, fullPage: true });
});
