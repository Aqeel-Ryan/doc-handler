// Dev tool: the document preview on the Review screen, in the installed Chrome, 1360 and 390 px.
// Uploads a real PDF and a PNG from the repo's synthetic fixtures (no model or OCR call: dev servers run in cassette mode), and a seeded
// document whose stored file is missing. Checks the PDF is drawn (not blank), the image loads, and every failure says why with "Open original".
//   pnpm exec tsx tools/dev/preview-check.ts
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { chromium, type Page } from 'playwright-core';
import { credentials } from './credentials.ts';

const base = 'http://localhost:3000';
const TENANT = '00000000-0000-4000-8000-000000000001';
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
const pg = (sql: string) => { const r = spawnSync('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'marsa', '-At', '-c', sql], { encoding: 'utf8', env: { ...process.env, PATH: `${process.env.PATH}:${process.env.HOME}/.docker/bin` } }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim().split('\n')[0] ?? ''; };

async function api(page: Page, method: string, p: string, body?: unknown) {
  return page.evaluate(async ([m, url, b]) => {
    const csrf = document.cookie.split('; ').find((x) => x.startsWith('marsa_csrf='))?.slice(11) ?? '';
    const r = await fetch(`/api/proxy${url}`, { method: m as string, headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [method, p, body] as const);
}
async function upload(page: Page, shipmentId: string, file: string, name: string, mime: string, docType: string) {
  const b64 = fs.readFileSync(file).toString('base64');
  return page.evaluate(async ([sid, data, n, m, t]) => {
    const csrf = document.cookie.split('; ').find((x) => x.startsWith('marsa_csrf='))?.slice(11) ?? '';
    const bytes = Uint8Array.from(atob(data as string), (c) => c.charCodeAt(0));
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type: m as string }), n as string);
    fd.append('doc_type', t as string);
    const r = await fetch(`/api/proxy/shipments/${sid}/documents`, { method: 'POST', headers: { 'x-csrf-token': decodeURIComponent(csrf) }, body: fd });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [shipmentId, b64, name, mime, docType] as const);
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const width of [1360, 390]) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, isMobile: width < 500, hasTouch: width < 500 });
  await ctx.addInitScript('window.__name = (f) => f');
  const page = await ctx.newPage();
  const c = credentials('owner');
  await page.goto(`${base}/sign-in`);
  await page.fill('input[name=email]', c.email); await page.fill('input[name=password]', c.password); await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
  const stamp = `${Date.now().toString(36).toUpperCase()}${width}`;
  const sid = (await api(page, 'POST', '/shipments', { reference: `PREVIEW-${stamp}`, direction: 'import', destination_country: 'QA' })).body.id as string;
  const pdf = await upload(page, sid, 'test-corpus/documents/05_packing_list.pdf', 'pl.pdf', 'application/pdf', 'packing_list');
  const png = await upload(page, sid, 'fixtures/synthetic-v2/pages/PL-SYN-001.png', 'pl.png', 'image/png', 'commercial_invoice');
  check(`@${width}: both files uploaded`, pdf.status < 300 && png.status < 300, `${pdf.status}/${png.status}`);
  const missing = pg(`insert into document (tenant_id, shipment_id, doc_type, doc_type_source, status) values ('${TENANT}', '${sid}', 'booking_confirmation', 'user', 'review') returning id`);
  const env = pg(`insert into ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) values ('${TENANT}', 'manual_upload', 'prev:${stamp}', 'k') returning id`);
  pg(`insert into document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan) values ('${TENANT}', '${missing}', 1, encode(sha256('${stamp}'::bytea), 'hex'), 'tenants/none/missing', 'gone.pdf', 'application/pdf', 1, '${env}', 'skipped_dev')`);
  const tiff = pg(`insert into document (tenant_id, shipment_id, doc_type, doc_type_source, status) values ('${TENANT}', '${sid}', 'delivery_order', 'user', 'review') returning id`);
  const env2 = pg(`insert into ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) values ('${TENANT}', 'manual_upload', 'prev2:${stamp}', 'k') returning id`);
  pg(`insert into document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan) values ('${TENANT}', '${tiff}', 1, encode(sha256('${stamp}t'::bytea), 'hex'), 'tenants/none/tiff', 'scan.tif', 'image/tiff', 1, '${env2}', 'skipped_dev')`);
  const ids = (await api(page, 'GET', `/shipments/${sid}`)).body.documents as Array<{ id: string; filename: string }>;
  const idOf = (f: string) => ids.find((d) => d.filename === f)!.id;

  const review = async (doc: string) => { await page.goto(`${base}/review/${doc}?scope=doc&from=${encodeURIComponent(`/shipments/${sid}`)}`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3500); };
  await review(idOf('pl.pdf'));
  const drawn = await page.evaluate(`(function(){var c=document.querySelector('.pdf-page canvas');if(!c)return -1;var x=c.getContext('2d');var d=x.getImageData(0,0,c.width,Math.min(c.height,600)).data;var n=0;for(var i=0;i<d.length;i+=4){if(d[i]<200||d[i+1]<200||d[i+2]<200)n++}return n})()`) as number;
  check(`@${width}: the PDF is drawn (the canvas is not blank)`, drawn > 500, `${drawn} dark pixels`);
  check(`@${width}: the PDF has "Open original"`, (await page.getByRole('link', { name: 'Open original' }).count()) === 1);
  await review(idOf('pl.png'));
  const img = await page.evaluate(`(function(){var i=document.querySelector('.img-page img');return i?[i.naturalWidth,i.clientWidth]:null})()`) as number[] | null;
  check(`@${width}: the image is shown`, !!img && img[0]! > 100 && img[1]! > 100, JSON.stringify(img));
  await review(idOf('gone.pdf'));
  const t1 = await page.locator('.preview-problem').innerText().catch(() => '');
  check(`@${width}: a missing stored file says so in plain words`, /No preview\. The stored file for this document could not be found/.test(t1) && !/http|Exception/.test(t1), t1.replace(/\n/g, ' ').slice(0, 120));
  check(`@${width}: ...and offers Open original`, (await page.locator('.preview-problem').getByRole('link', { name: 'Open original' }).count()) === 1);
  await review(idOf('scan.tif'));
  const t2 = await page.locator('.preview-problem').innerText().catch(() => '');
  check(`@${width}: a file a browser cannot show says why`, /TIFF files cannot be shown in the browser/.test(t2), t2.replace(/\n/g, ' ').slice(0, 100));
  check(`@${width}: no sideways scroll`, (await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth')) as boolean);
  if (width === 1360) await page.screenshot({ path: 'docs/design/built/after-v2/preview-problem-1360.png' });
  await ctx.close();
}
await browser.close();
const bad = results.filter((r) => !r[1]).length;
console.log(`${results.length - bad} of ${results.length} passed`);
process.exit(bad ? 1 : 0);
