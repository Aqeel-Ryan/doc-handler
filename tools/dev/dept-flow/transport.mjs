// Transport, through the real screens: the job arrives from Customs; Transport asks hauliers for a truck (real sends), a haulier answers, one is chosen, the delivery is
// followed to "Delivered", the empty container is returned, and the job passes to Accounts.
//   node tools/dev/dept-flow/transport.mjs [--job JOB-2026-0018] [--from 3] [--only 4]
import { startFlow, sendMail, until, sleep } from './lib.mjs';

const args = process.argv.slice(2);
const REF = args.includes('--job') ? args[args.indexOf('--job') + 1] : 'JOB-2026-0018';
const h = await startFlow({ name: 'transport', email: 'transport@marsa.local', key: 'dept.transport', ref: REF, args });
const { page, rec } = h;
const tv = async () => { const d = await h.job(); return (await h.api('GET', `/jobs/${d.id}/transport`)).body; };

await h.run([
  ['the job arrives in Transport', async () => {
    const d = await h.job(); await h.open();
    const f = [`${d.reference}: ${d.current_department} / ${d.stage_label}`, `header: ${await h.pill()}`, `page height ${await h.height()}px`, `buttons: ${(await h.buttons()).join(' | ')}`];
    if (d.current_department !== 'transport') f.push(`✗ expected Transport, the job is in ${d.current_department}`);
    const t = await tv(); f.push(`transport view: ${JSON.stringify(t).slice(0, 260)}`);
    await rec.shot(page, 'job-in-transport', '', f);
  }],
  ['a local haulier is on the list (setup)', async () => {
    const csv = ['haulier,email,country,port,area,equipment', 'Al Dafna Haulage,dispatch@haulier.test,QA,Hamad,Doha,40HC', 'Al Dafna Haulage,dispatch@haulier.test,QA,Hamad,Industrial Area,40HC'].join('\n');
    const r = await h.api('POST', '/hauliers/import', { csv });
    const list = (await h.api('GET', '/hauliers')).body ?? [];
    await h.open();
    await rec.shot(page, 'hauliers-setup', '', [`import answered ${r.status}: ${JSON.stringify(r.body).slice(0, 160)}`, `${list.length} haulier(s) on the list: ${list.map((x) => x.name).join(', ')}`]);
  }],
  ['enter the delivery details and ask the hauliers for prices', async () => {
    await h.open();
    await page.locator('input[name=address]').fill('Warehouse 14, Street 42, Industrial Area');
    await page.locator('input[name=area]').fill('Doha');
    await page.locator('input[name=cn]').fill('Mr Yousef');
    await page.locator('input[name=cp]').fill('+97455512345');
    await page.locator('input[name=date]').fill('2026-12-20');
    await rec.shot(page, 'details-filled', '', [`header: ${await h.pill()}`]);
    await page.getByRole('button', { name: /Save and ask the hauliers/ }).click(); await sleep(3500); await page.reload({ waitUntil: 'networkidle' });
    const t = await tv();
    const drafts = (t.messages ?? []).map((m) => `${m.kind}:${m.status}->${(m.to_addrs ?? []).join(',')}`);
    const f = [`header: ${await h.pill()}`, `messages: ${drafts.join(' | ') || 'none'}`, `buttons: ${(await h.buttons()).join(' | ')}`];
    if (!drafts.some((d) => /haulage|truck/.test(d))) f.push('✗ no truck request was drafted for the haulier');
    await rec.shot(page, 'hauliers-asked', '', f);
  }],
  ['send the truck request to the local haulier', async () => {
    await h.open();
    const li = page.locator('li', { hasText: 'dispatch@haulier.test' }).filter({ has: page.getByRole('button', { name: 'Send', exact: true }) }).first();
    await li.getByRole('button', { name: 'Send', exact: true }).click();
    await until('truck request sent', async () => ((await tv()).messages ?? []).some((m) => m.kind === 'truck_request' && m.status === 'sent' && (m.to_addrs ?? []).includes('dispatch@haulier.test')), { ms: 45000, every: 1500 });
    await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'truck-request-sent', '', [`✓ sent to dispatch@haulier.test`, `header: ${await h.pill()}`]);
  }],
  ['the haulier answers with a price', async () => {
    await sendMail({ from: 'dispatch@haulier.test', fromName: 'Al Dafna Dispatch', to: 'transport', subject: `Re: [${REF}] Truck request: Hamad to Doha, 2 × 40HC`, text: 'Hello,\n\nWe can collect from Hamad Port and deliver to Industrial Area, Doha.\n\nRate: QAR 1,450 per truck (2 trucks, QAR 2,900 in total), valid until 31 December 2026.\nTransit: same day. Waiting time: 2 free hours, then QAR 100 per hour.\n\nRegards,\nDispatch' });
    await until('the haulier price is read', async () => { const d = await h.job(); const r = (await h.api('GET', `/jobs/${d.id}/received-quotes?purpose=haulage`)).body ?? []; return r.some((x) => x.outcome === 'quote'); }, { ms: 120000, every: 5000 });
    await h.open();
    const d = await h.job(); const r = (await h.api('GET', `/jobs/${d.id}/received-quotes?purpose=haulage`)).body ?? [];
    const q = r.find((x) => x.outcome === 'quote')?.quote;
    await rec.shot(page, 'haulier-price-read', '', [`the price read: ${q ? `${q.currency} ${q.unit_amount} ${q.unit ?? ''}, total ${q.total_amount}, valid until ${q.valid_until ?? '?'}` : '(none)'}`, ...(q && Number(q.total_amount) === 2900 ? ['✓ total read as QAR 2,900'] : ['✗ the total was not read as QAR 2,900']), `header: ${await h.pill()}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['compare the prices and choose the haulier', async () => {
    await h.open();
    const f = [`header: ${await h.pill()}`, `buttons: ${(await h.buttons()).join(' | ')}`];
    const cmp = page.getByRole('button', { name: /Compare|Close the hauliers/i }).first();
    if (await cmp.count()) { f.push(`pressing: ${(await cmp.innerText()).trim()}`); await cmp.click(); await sleep(3500); await page.reload({ waitUntil: 'networkidle' }); }
    f.push(`after: header ${await h.pill()}; buttons: ${(await h.buttons()).join(' | ')}`);
    const use = page.getByRole('button', { name: /^(Use this|Choose|Select)/ }).first();
    if (await use.count()) { await use.click(); await sleep(2500); await page.reload({ waitUntil: 'networkidle' }); f.push(`chosen: header ${await h.pill()}`); }
    await rec.shot(page, 'haulier-chosen', '', f);
  }],
  ['draft the booking and send it to the haulier', async () => {
    await h.open();
    await page.getByRole('button', { name: /Draft the booking for the chosen haulier/ }).click(); await sleep(3000); await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'booking-drafted', '', [`header: ${await h.pill()}`, `messages: ${((await tv()).messages ?? []).map((m) => m.kind + ':' + m.status).join(', ')}`]);
    const li = page.locator('li', { hasText: /booking/i }).filter({ has: page.getByRole('button', { name: 'Send', exact: true }) }).first();
    await li.getByRole('button', { name: 'Send', exact: true }).click();
    await until('booking sent', async () => ((await tv()).messages ?? []).some((m) => m.kind === 'truck_booking' && m.status === 'sent'), { ms: 45000, every: 1500 });
    await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'booking-sent', '', [`✓ booking sent`, `order: ${(await tv()).order.status}`, `header: ${await h.pill()}`]);
  }],
  ['record the port appointment and that the truck has left', async () => {
    await h.open();
    await page.locator('input[name=at]').fill('2026-11-26T09:30'); await page.locator('input[name=ref]').fill('APPT-55821'); await page.locator('input[name=gp]').fill('GP-90421');
    await page.getByRole('button', { name: 'Record the appointment' }).click(); await sleep(2500); await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'appointment', '', [`order: ${(await tv()).order.status}`, `header: ${await h.pill()}`]);
    await page.getByRole('button', { name: 'The truck has left the port' }).click(); await sleep(2500); await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'truck-left', '', [`order: ${(await tv()).order.status}`, `header: ${await h.pill()}`, `job stage: ${(await h.job()).stage_label}`]);
  }],
  ['record the delivery and the empty container return', async () => {
    await h.open();
    await page.locator('input[name=note]').fill('Signed by Mr Yousef, POD attached to the haulier mail'); await page.locator('input[name=depot]').fill('Hamad Empty Depot'); await page.locator('input[name=by]').fill('2026-12-02');
    await page.getByRole('button', { name: 'Record the delivery' }).click(); await sleep(2500); await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'delivered', '', [`order: ${(await tv()).order.status}`, `header: ${await h.pill()}`, `job stage: ${(await h.job()).stage_label}`, `messages: ${((await tv()).messages ?? []).map((m) => m.kind + ':' + m.status).join(', ')}`]);
    await page.getByRole('button', { name: 'The empty container is back' }).click(); await sleep(2500); await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'empty-returned', '', [`order: ${(await tv()).order.status}`, `header: ${await h.pill()}`, `job stage: ${(await h.job()).stage_label}`]);
  }],
  ['pass the job to Accounts', async () => {
    await h.open();
    const f = [];
    for (let i = 0; i < 3 && !(await page.getByRole('button', { name: /^Hand to Accounts/ }).isEnabled().catch(() => false)); i++) f.push(...await h.advance());
    const hand = page.getByRole('button', { name: /^Hand to Accounts/ });
    await rec.shot(page, 'ready-to-hand-on', '', [...f, `header: ${await h.pill()}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
    if (!(await hand.count()) || !(await hand.isEnabled())) throw new Error('"Hand to Accounts" is not available');
    await hand.click(); await sleep(3000);
    await rec.shot(page, 'handed-to-accounts', '', ['✓ handed to Accounts']);
  }],
]);
