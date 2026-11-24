// Operations, through the real screens: the job arrives from Documentation; Operations records the voyage milestones (departed, arrived, discharged), the arrival notice goes
// to the customer (a real send), the delivery order is released, and the job passes to Customs.
//   node tools/dev/dept-flow/operations.mjs [--job JOB-2026-0018] [--from 3] [--only 4]
import { startFlow, until, sleep, WEB } from './lib.mjs';

const args = process.argv.slice(2);
const REF = args.includes('--job') ? args[args.indexOf('--job') + 1] : 'JOB-2026-0018';
const h = await startFlow({ name: 'operations', email: 'operations@marsa.local', key: 'dept.operations', ref: REF, args });
const { page, rec } = h;
const track = async () => { const d = await h.job(); await page.goto(`${WEB}/tracking/shipments/${d.shipment_id}`, { waitUntil: 'networkidle' }); await sleep(1200); };
const milestone = async (label, when, container) => {
  await track();
  const sel = page.locator('select').first();
  const options = await sel.locator('option').allInnerTexts();
  await sel.selectOption({ label }).catch(() => { throw new Error(`no milestone "${label}"; choices are ${options.join(', ')}`); });
  await page.locator('input[type=datetime-local]').first().fill(when);
  if (container) await page.locator('label:has-text("Container") input').first().fill(container);
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await sleep(2500);
  return options;
};

await h.run([
  ['the job arrives in Operations', async () => {
    const d = await h.job(); await h.open();
    const f = [`${d.reference}: ${d.current_department} / ${d.stage_label}`, `header: ${await h.pill()}`, `page height ${await h.height()}px`, `buttons: ${(await h.buttons()).join(' | ')}`];
    if (d.current_department !== 'operations') f.push(`✗ expected Operations, the job is in ${d.current_department}`);
    await rec.shot(page, 'job-in-operations', '', f);
  }],
  ['record that the vessel departed', async () => {
    const opts = await milestone('Departed', '2026-11-20T10:00', 'COSU7120441');
    const f = [`milestone choices: ${opts.join(', ')}`, `the page now: ${(await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 260)}`];
    await rec.shot(page, 'milestone-departed', '', f);
    await h.open();
    await rec.shot(page, 'job-after-departed', '', [`header: ${await h.pill()}`, `stage: ${(await h.job()).stage_label}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['move the job to In transit', async () => {
    await h.open();
    const f = await h.advance();
    await rec.shot(page, 'in-transit', '', [...f, `header: ${await h.pill()}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['the vessel arrives: record Arrived and Discharged', async () => {
    await milestone('Arrived', '2026-11-23T20:00', 'COSU7120441');
    await rec.shot(page, 'milestone-arrived', '', [`the page: ${(await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 220)}`]);
    await milestone('Discharged', '2026-11-23T23:00', 'COSU7120441');
    await h.open();
    const msgs = await h.messages();
    await rec.shot(page, 'job-after-arrival', '', [`header: ${await h.pill()}`, `stage: ${(await h.job()).stage_label}`, `drafts waiting: ${msgs.filter((m) => m.status === 'draft').map((m) => m.kind).join(', ') || 'none'}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['issue the arrival notice to the customer', async () => {
    await h.open();
    let f = await h.advance();
    const msgs = await h.messages();
    f.push(`messages: ${msgs.map((m) => `${m.kind}:${m.status}`).join(', ') || 'none'}`);
    await rec.shot(page, 'arrival-notice-stage', '', [...f, `header: ${await h.pill()}`]);
    const li = page.locator('li', { hasText: /Status update|Arrival notice|update for/i }).filter({ has: page.getByRole('button', { name: 'Send', exact: true }) }).first();
    if (await li.count()) {
      await li.getByRole('button', { name: 'Send', exact: true }).click();
      await until('arrival notice sent', async () => (await h.messages()).some((m) => ['arrival_notice', 'status_update'].includes(m.kind) && m.status === 'sent'), { ms: 45000, every: 1500 });
      await page.reload({ waitUntil: 'networkidle' });
      await rec.shot(page, 'arrival-notice-sent', '', [`✓ arrival notice sent to the customer`, `header: ${await h.pill()}`]);
    } else await rec.shot(page, 'arrival-notice-missing', '', ['✗ no arrival notice draft with a Send button on the page', `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['release the delivery order and pass the job to Customs', async () => {
    await h.open();
    const f = await h.advance();
    await rec.shot(page, 'delivery-order', '', [...f, `header: ${await h.pill()}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
    const hand = page.getByRole('button', { name: /^Hand to Customs/ });
    if (!(await hand.count()) || !(await hand.isEnabled())) throw new Error('"Hand to Customs" is not available');
    await hand.click();
    await sleep(3000);
    // After the hand-over the job is no longer Operations' to see: it vanishing from their list is the proof.
    const gone = await h.job().then(() => false, () => true);
    await rec.shot(page, 'handed-to-customs', '', [gone ? '✓ the job has left Operations (handed to Customs)' : '✗ the job is still in Operations after the hand-over']);
  }],
]);
