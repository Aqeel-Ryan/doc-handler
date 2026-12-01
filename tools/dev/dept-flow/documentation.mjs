/* global document */
// Documentation, through the real screens: the job arrives from Sales; Documentation asks the customer for the shipping documents (a real send through the local mail
// server), the customer answers with the four documents attached, MARSA files and checks them, and Documentation passes the job to Operations.
// Every step: a screenshot (and the previous build's screen beside it with --before), what the page says, and anything the browser reported.
//   node tools/dev/dept-flow/documentation.mjs [--job JOB-2026-0018] [--before http://127.0.0.1:3100] [--from 3] [--only 4]
import fs from 'node:fs';
import path from 'node:path';
import { openSession, recorder, sendMail, until, sleep, ROOT, WEB } from '../sales-flow/harness.mjs';

const args = process.argv.slice(2);
const val = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const REF = val('--job', 'JOB-2026-0018');
const from = Number(val('--from', 1)), only = val('--only', null) ? Number(val('--only')) : null;
const CORPUS = path.join(ROOT, 'test-corpus-synthetic/shipments/MRS-4448_Al');
const DOCS = ['MRS-4448_04_commercial_invoice.pdf', 'MRS-4448_05_packing_list.pdf', 'MRS-4448_10_certificate_of_origin.pdf', 'MRS-4448_09_draft_bill_of_lading.pdf'];

const run = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const rec = recorder(path.join(ROOT, 'tmp/dept-flow', `documentation-${run}`));
const s = await openSession({ email: 'operations@marsa.local', key: 'dept.operations' });
rec.problems = () => s.problems.splice(0);
if (args.includes('--before')) { const origin = val('--before'); const b = await openSession({ email: 'operations@marsa.local', key: 'dept.operations', origin }); rec.before = { page: b.page, origin }; }
const { page, api } = s;
const jobs = async () => (await api('GET', '/jobs')).body ?? [];
const job = async () => { const j = (await jobs()).find((x) => x.reference === REF); if (!j) throw new Error(`${REF} is not visible to Documentation`); return (await api('GET', `/jobs/${j.id}`)).body; };
const url = async () => `${WEB}/jobs/${(await job()).id}`;
const pill = async () => (await page.locator('.page-head .status-pill').first().innerText().catch(() => '(no status pill)')).replace(/\s+/g, ' ');
const buttons = async () => page.locator('main button:visible').evaluateAll((e) => e.map((x) => `${x.textContent.trim()}${x.disabled ? ' (disabled)' : ''}`));
const height = () => page.evaluate(() => document.documentElement.scrollHeight);
const docStates = async () => page.locator('main li.actions').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter((t) => /Missing|Received|Review|Ready|OK|Problem/i.test(t)));
const sf = path.join(ROOT, 'tmp/dept-flow/documentation-state.json');
const state = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : {};
const save = () => { fs.mkdirSync(path.dirname(sf), { recursive: true }); fs.writeFileSync(sf, JSON.stringify(state, null, 2)); };

const steps = [
  ['the job arrives in Documentation', async () => {
    const d = await job();
    await page.goto(await url(), { waitUntil: 'networkidle' }); await sleep(1200);
    const f = [`${d.reference}: ${d.current_department} / ${d.stage_label}; customer ${d.customer_name} <${d.customer_email}>`, `header: ${await pill()}`, `page height ${await height()}px`, `buttons: ${(await buttons()).join(' | ')}`, `documents: ${(await docStates()).join(' ; ')}`];
    if (d.current_department !== 'documentation') f.push(`✗ expected the job to be in Documentation, it is in ${d.current_department}`);
    if (await page.getByText(/Connect your mailbox to send/).count()) f.push('✗ "Connect your mailbox to send" is still showing: the mailbox is not connected');
    state.customer = d.customer_email; state.name = d.customer_name; save();
    await rec.shot(page, 'job-in-documentation', '', f);
  }],
  ['ask the customer for the documents', async () => {
    // MARSA drafts the request within a minute of the job arriving: look again until it is there.
    await until('the document request is drafted', async () => { await page.goto(await url(), { waitUntil: 'networkidle' }); return (await page.locator('li', { hasText: 'Request for documents' }).count()) > 0; }, { ms: 120000, every: 8000 });
    const li = page.locator('li', { hasText: 'Request for documents' }).filter({ has: page.getByRole('button', { name: 'Send', exact: true }) }).first();
    const f = [];
    f.push(`the draft: ${(await li.innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
    await li.getByRole('button', { name: 'Read and edit' }).click(); await sleep(800);
    await rec.shot(page, 'request-opened', 'the draft opened to read before sending', [...f, `buttons: ${(await buttons()).join(' | ')}`]);
    await page.reload({ waitUntil: 'networkidle' });
    const li2 = page.locator('li', { hasText: 'Request for documents' }).filter({ has: page.getByRole('button', { name: 'Send', exact: true }) }).first();
    await li2.getByRole('button', { name: 'Send', exact: true }).click();
    await until('the request is sent', async () => (await sales().catch(() => null))?.some?.((m) => m.kind === 'document_request' && m.status === 'sent') ?? false, { ms: 45000, every: 1500 }).catch(() => {});
    await sleep(1500); await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'request-sent', '', [`header: ${await pill()}`, ...(await page.getByText(/Sent\.|sent/).count() ? ['the page shows the message as sent'] : ['✗ nothing on the page says the request was sent'])]);
  }],
  ['the customer answers with the four documents', async () => {
    const d = await job();
    await sendMail({
      from: state.customer, fromName: state.name ?? 'Customer', to: 'ops', subject: `Re: [${REF}] Documents needed: Commercial invoice, Packing list and 2 more`,
      text: 'Hello,\n\nPlease find attached the commercial invoice, packing list, certificate of origin and the draft bill of lading.\n\nRegards',
      attachments: DOCS.map((f) => ({ filename: f.replace('MRS-4448_', ''), path: path.join(CORPUS, f) })),
    });
    console.log('  the customer sent four documents; waiting for MARSA to file them…');
    await until('documents filed on the job', async () => /[1-4] of 4 required documents received/.test(await (async () => { await page.goto(await url(), { waitUntil: 'networkidle' }); return page.locator('main').innerText(); })()), { ms: 120000, every: 6000 });
    await sleep(1000);
    const f = [`header: ${await pill()}`, `page height ${await height()}px`, `documents: ${(await docStates()).join(' ; ')}`];
    const txt = await page.locator('main').innerText();
    f.push(`summary line: ${(txt.match(/\d of \d required documents received[^\n]*/) ?? ['(none)'])[0]}`);
    const probs = (txt.match(/Problems the check found \(\d+\)/) ?? [''])[0];
    if (probs) f.push(`${probs}: ${(await page.locator('main h3:has-text("Problems the check found") + ul li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')).join(' | ')}`);
    await rec.shot(page, 'documents-received', `${d.reference}`, f);
  }],
  ['MARSA checks them against each other', async () => {
    await page.goto(await url(), { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Check now' }).first().click(); await sleep(6000);
    await page.reload({ waitUntil: 'networkidle' });
    const txt = await page.locator('main').innerText();
    const f = [`header: ${await pill()}`, `summary: ${(txt.match(/\d of \d required documents received[^\n]*/) ?? ['(none)'])[0]}`, `documents: ${(await docStates()).join(' ; ')}`];
    // These documents are for another consignment than the job: the page must say so, and the header must not say "in order".
    const notice = await page.getByText('The documents do not match this job.').count();
    f.push(notice ? `✓ the page says the documents do not match the job: ${(await page.locator('.notice', { hasText: 'do not match this job' }).locator('li').allInnerTexts()).map((x) => x.replace(/\\s+/g, ' ')).join(' | ')}` : '✗ the documents are for different goods and a different destination than the job, and the page does not say so');
    if (/in order/i.test(await pill()) && notice) f.push('✗ the header says the documents are in order although they differ from the job');
    await rec.shot(page, 'checked', '', f);
  }],
  ['open the shipment file', async () => {
    await page.goto(await url(), { waitUntil: 'networkidle' });
    await Promise.all([page.waitForURL(/\/shipments\//, { timeout: 20000 }), page.locator('a:has-text("Open the shipment file")').first().click()]);
    await page.waitForLoadState('networkidle'); await sleep(1500);
    const txt = await page.locator('main').innerText();
    const f = [`address: ${new URL(page.url()).pathname}`, `page height ${await height()}px`, `top line: ${(txt.match(/JOB-[^\n]*\n[^\n]*\n[^\n]*/) ?? [''])[0].replace(/\n/g, ' · ')}`];
    const d = await job();
    f.push(`the job says: ${d.origin_port} → ${d.destination_port}, ${d.commodity?.slice(0, 40)}, ${d.weight_kg} kg`);
    const shipLine = txt.match(/Ningbo[^\n]*/)?.[0] ?? ''; const goods = txt.match(/Goods description\s*\n?\s*([^\n]+)/)?.[1] ?? '';
    f.push(`the file says: ${shipLine} ; goods "${goods}"`);
    await rec.shot(page, 'shipment-file', '', f);
  }],
  ['review each document (confirm the values MARSA read)', async () => {
    const d = await job();
    let shot = 0;
    for (let round = 0; round < 5; round++) {
      await page.goto(`${WEB}/review`, { waitUntil: 'networkidle' });
      const link = page.locator(`a[href*="sid=${d.shipment_id}"]`).first();
      if (!(await link.count())) break;
      await link.click(); await page.waitForLoadState('networkidle'); await sleep(2500);
      for (let k = 0; k < 6; k++) {
        const title = (await page.locator('main h1').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
        const f = [`screen: ${title || new URL(page.url()).pathname}`, `buttons: ${(await buttons()).slice(0, 14).join(' | ')}`];
        const confirms = page.getByRole('button', { name: 'Confirm', exact: true });
        let n = 0; while (await confirms.count() && n < 20) { await confirms.first().click(); await sleep(450); n++; }
        if (n) f.push(`confirmed ${n} value(s)`);
        rec.step(6); await rec.shot(page, `review-${++shot}`, '', f);
        const next = page.getByRole('button', { name: /^(Save and next|Next|Continue|Done|Finish|Looks right)/ }).first();
        if (!(await next.count())) break;
        await next.click(); await sleep(2500);
        if (!/\/review\/.+/.test(page.url())) break;
      }
    }
    const d2 = await job(); await page.goto(await url(), { waitUntil: 'networkidle' });
    await rec.shot(page, 'after-review', '', [`header: ${await pill()}`, `documents: ${(await page.locator('main li.actions').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')).join(' ; ')}`, `stage: ${d2.stage_label}`]);
  }],
  ['say the documents are in order and pass the job to Operations', async () => {
    await page.goto(await url(), { waitUntil: 'networkidle' });
    const f = [];
    // Pressing "Done" asks first when something is open (documents missing, documents that differ from the job); the second press is deliberate.
    const done = page.getByRole('button', { name: /^Done: move to/ });
    if (await done.count() && await done.first().isEnabled()) {
      f.push(`pressing: ${(await done.first().innerText()).trim()}`); await done.first().click(); await sleep(2500);
      const panel = page.locator('.notice', { hasText: 'Not everything is done for this step' });
      if (await panel.count()) { await rec.shot(page, 'done-asks-first', '', ['✓ "Done" listed what is still open before moving on:', ...(await panel.locator('li').allInnerTexts()).map((x) => x.replace(/\\s+/g, ' '))]); await page.getByRole('button', { name: 'Move on anyway' }).click(); await sleep(2500); }
      else f.push('✗ "Done" moved on without asking although documents are missing');
      await page.reload({ waitUntil: 'networkidle' });
    }
    f.push(`stage now: ${(await job()).stage_label}; header: ${await pill()}`);
    const sel = page.locator('select').filter({ has: page.locator('option', { hasText: 'Operations' }) }).first();
    if (await sel.count()) { await page.getByPlaceholder(/Anything they need/).fill('Documents checked; the customer sent all four.').catch(() => {}); }
    await rec.shot(page, 'ready-to-hand-on', '', f);
    const hand = page.getByRole('button', { name: /^Hand to Operations/ });
    if (!(await hand.count()) || !(await hand.isEnabled())) { f.push('✗ "Hand to Operations" is not available'); await rec.shot(page, 'cannot-hand-on', '', f); throw new Error('the hand-over is not available'); }
    await hand.click();
    await until('job is in Operations', async () => (await job()).current_department === 'operations', { ms: 20000, every: 1000 });
    await page.reload({ waitUntil: 'networkidle' }).catch(() => {});
    const d = await job();
    await rec.shot(page, 'handed-on', '', [`job is now ${d.current_department} / ${d.stage_label}`, `header: ${await pill()}`, `✓ handed to Operations`]);
  }],
];
const sales = async () => ((await api('GET', `/jobs/${(await job()).id}/sales`)).body ?? {}).messages ?? [];

for (let i = 0; i < steps.length; i++) {
  const n = i + 1;
  if (n < from || (only && n !== only)) continue;
  rec.step(n);
  console.log(`\n══ Step ${n}/${steps.length}: ${steps[i][0]}`);
  try { await steps[i][1](); } catch (e) { console.log(`  ✗ step ${n} failed: ${e.message}`); await rec.shot(page, `step-${n}-failed`, e.message, [`✗ ${e.message.split('\n')[0]}`]).catch(() => {}); rec.save(); await s.close(); process.exit(1); }
}
rec.save();
console.log(`\nReport: ${path.join(rec.dir, 'report.html')}`);
await s.close();
process.exit(0);
