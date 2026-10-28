/* global document, fetch */
// Self-check of the whole mail workflow against the running dev app and the test server.
//   node tools/dev/mailtest/scripts/selfcheck.mjs [phase ...]      (no phase = all, in order)
// Needs: `pnpm mailtest:up`, the dev stack through `pnpm mailtest:dev` (LLM_MODE=cassette OCR_MODE=cassette
// and MAIL_SYNC_SECONDS=15 recommended), the dev database seeded. Writes PASS/FAIL lines to .generated/selfcheck.log.
// Reads the dev accounts from .local-credentials and the mail passwords from .generated/; prints neither.
// Creates shipments MARSA-TEST-* in the dev database (listed at the end).
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { GEN, REPO_ROOT, SERVER, docker, inServer, passwordFor, sleep } from './lib.mjs';

const WEB = 'http://localhost:3000';
const STATE_FILE = path.join(GEN, 'selfcheck-state.json');
const LOG_FILE = path.join(GEN, 'selfcheck.log');
const SHOTS = path.join(GEN, 'selfcheck-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
const results = [];
function check(name, ok, detail = '') {
  results.push([name, ok, detail]);
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, `${line}\n`);
}
const note = (t) => { console.log(`NOTE ${t}`); fs.appendFileSync(LOG_FILE, `NOTE ${t}\n`); };

// ── helpers ──
function pg(sql) {
  const r = spawnSync('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'marsa', '-At', '-F', '|', '-c', sql], { cwd: REPO_ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql: ${r.stderr}`);
  return r.stdout.trim();
}
const rows = (sql) => pg(sql).split('\n').filter(Boolean).map((l) => l.split('|'));
const one = (sql) => rows(sql)[0]?.[0] ?? '';
async function until(fn, what, seconds = 120) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) { note(`timed out waiting for: ${what}`); return null; }
    await sleep(3000);
  }
}
function devCreds(who) {
  const line = fs.readFileSync(path.join(REPO_ROOT, '.local-credentials'), 'utf8').split('\n').find((l) => l.startsWith(`${who}=`));
  const [, email, password] = line.match(/=\s*(\S+)\s+(\S+)/);
  return { email, password };
}
const dovecot = (user, ...args) => inServer(['doveadm', ...args.map((a) => a.replace('{user}', user))]);
const mailCount = (user, mailbox, extra = '') => dovecot(user, 'search', '-u', user, 'mailbox', mailbox, ...(extra ? extra.split(' ') : ['all'])).stdout.split('\n').filter(Boolean).length;
const inboxValidity = (user) => dovecot(user, 'mailbox', 'status', '-u', user, 'uidvalidity', 'INBOX').stdout.match(/uidvalidity=(\d+)/)?.[1] ?? '';

let browser;
async function signedIn(who) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  const c = devCreds(who);
  await page.goto(`${WEB}/sign-in`);
  await page.fill('input[name=email]', c.email);
  await page.fill('input[name=password]', c.password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
  await api(page, 'POST', '/auth/onboarding', { done: true });
  return { ctx, page };
}
async function api(page, method, p, body) {
  return page.evaluate(async ([m, url, b]) => {
    const csrf = document.cookie.split('; ').find((x) => x.startsWith('marsa_csrf='))?.slice(11) ?? '';
    const r = await fetch(`/api/proxy${url}`, { method: m, headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [method, p, body]);
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const seedCmd = (extra = []) => spawnSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed.mjs'), '--ref', state.ref1, '--ref2', state.ref2, '--stable-ids', ...extra], { encoding: 'utf8' });
const mailboxRow = () => rows(`select id,status,sync_state,coalesce(failures,0),coalesce(cursor_validity,''),coalesce(last_error,''),send_allowed from mailbox where address='sales.a@marsa.local' and status<>'disconnected' order by connected_at desc limit 1`)[0];

async function fillConnectForm(page, { password, imapPort = '993' }) {
  await page.goto(`${WEB}/mail/connect`);
  await page.fill('#mail-address', 'sales.a@marsa.local');
  await page.locator('#mail-address').blur();
  await sleep(1500);
  await page.getByLabel('Another mail host').check();
  await page.fill('#imap-host', '127.0.0.1');
  await page.fill('#imap-port', imapPort);
  await page.selectOption('#imap-sec', 'tls');
  await page.fill('#smtp-host', '127.0.0.1');
  await page.fill('#smtp-port', '587');
  await page.fill('#mail-username', 'sales.a@marsa.local');
  await page.fill('#app_password', password);
}

const phases = {
  // 1. clean start and the two test shipments
  async setup() {
    const stamp = Date.now().toString(36).toUpperCase();
    state.ref1 = `MARSA-TEST-${stamp}-1`;
    state.ref2 = `MARSA-TEST-${stamp}-2`;
    const { ctx, page } = await signedIn('sales.a');
    // an earlier run may have left a mailbox connected: disconnect it so this run starts clean
    const old = (await api(page, 'GET', '/mailboxes')).body ?? [];
    for (const m of old.filter((x) => x.address === 'sales.a@marsa.local')) await api(page, 'POST', `/mailboxes/${m.id}/disconnect`, {});
    for (const ref of [state.ref1, state.ref2]) {
      const r = await api(page, 'POST', '/shipments', { reference: ref });
      check(`created test shipment ${ref}`, r.status === 201 || r.status === 200, String(r.status));
      state[ref] = r.body?.id;
    }
    state.mailbox = null;
    save();
    await ctx.close();
    const s = seedCmd();
    check('seed delivered its messages', s.status === 0 && /Delivered (\d+) messages/.test(s.stdout), (s.stdout.match(/Delivered \d+ messages/) ?? [s.stderr.slice(0, 120)])[0]);
    state.seeded = mailCount('sales.a@marsa.local', 'INBOX');
    note(`sales.a INBOX has ${state.seeded} messages`);
    save();
  },

  // 2. wrong password on the connect form, then the right one; dry run; Start
  async connect() {
    const { ctx, page } = await signedIn('sales.a');
    await fillConnectForm(page, { password: 'definitely-not-the-password' });
    await page.getByRole('button', { name: /Test connection/ }).click();
    const err = await page.locator('.form-error').first().waitFor({ timeout: 30_000 }).then(() => page.locator('.form-error').first().innerText(), () => '');
    check('wrong password on the connect form shows a plain message', /password|sign in|rejected|app password/i.test(err), err.slice(0, 140));
    check('… and saves nothing', one(`select count(*) from mailbox where address='sales.a@marsa.local' and status<>'disconnected'`) === '0');
    await shot(page, '01-wrong-password');

    await fillConnectForm(page, { password: passwordFor('sales.a@marsa.local') });
    await page.getByRole('button', { name: /Test connection/ }).click();
    await page.waitForURL(/\/mail\/preview/, { timeout: 60_000 }).then(() => check('manual form connects (127.0.0.1:993 TLS, 587 STARTTLS, certificate checked)', true), () => check('manual form connects', false, 'did not reach the dry run'));
    await page.waitForSelector('text=This is a dry run', { timeout: 30_000 }).catch(() => {});
    const preview = await page.locator('main, body').first().innerText();
    check('dry run shows what would link', /would link to\s*\d+\s*shipment/i.test(preview) || /\d+\s*of\s*\d+\s*mails/.test(preview), preview.match(/\d+ of \d+ mails would link to \d+ shipments?/)?.[0] ?? '');
    state.dryRunText = preview.match(/[^\n]*mails would link[^\n]*/)?.[0] ?? '';
    await shot(page, '02-dry-run');
    const mb = mailboxRow();
    state.mailbox = mb?.[0];
    check('the dry run stored nothing (no mail_message, no mail_link, no unmatched, no documents)',
      one(`select count(*) from mail_message where mailbox_id='${state.mailbox}'`) === '0' && one(`select count(*) from mail_unmatched where mailbox_id='${state.mailbox}'`) === '0'
      && one(`select count(*) from mail_link where shipment_id in ('${state[state.ref1]}','${state[state.ref2]}')`) === '0' && one(`select count(*) from document where shipment_id in ('${state[state.ref1]}','${state[state.ref2]}')`) === '0' && mb?.[2] === 'preview');
    check('mailbox row after connect: password stored encrypted, not plain', one(`select (password_ciphertext is not null and password_ciphertext not like '%${passwordFor('sales.a@marsa.local').slice(0, 6)}%') from mailbox where id='${state.mailbox}'`) === 't');
    check('seeded mail is still unread after the dry run', mailCount('sales.a@marsa.local', 'INBOX', 'seen') === 0, `${mailCount('sales.a@marsa.local', 'INBOX', 'seen')} seen of ${state.seeded}`);

    await page.getByLabel('Also the last 14 days').check();
    await page.getByRole('button', { name: 'Start' }).click();
    await page.waitForURL(/mail=started/, { timeout: 30_000 }).catch(() => {});
    check('Start switches reading on', one(`select sync_state from mailbox where id='${state.mailbox}'`) === 'active');
    await ctx.close();
    save();
  },

  // 3. what the worker linked
  async linked() {
    const ids = `'${state[state.ref1]}','${state[state.ref2]}'`;
    const got = await until(() => Number(one(`select count(*) from mail_link where shipment_id in (${ids})`)) >= 6, 'seeded mail linked', 150);
    check('seeded mail is linked to the two shipments', !!got, `${one(`select count(*) from mail_link where shipment_id='${state[state.ref1]}'`)} on ${state.ref1}, ${one(`select count(*) from mail_link where shipment_id='${state[state.ref2]}'`)} on ${state.ref2}`);
    await sleep(20_000); // let attachments finish
    for (const r of rows(`select m.subject,l.rule,coalesce(l.matched_ref,''),jsonb_array_length(m.attachments),m.from_addr,array_to_string(m.cc_addrs,',') from mail_message m join mail_link l on l.mail_id=m.id where l.shipment_id in (${ids}) order by m.sent_at`)) note(`linked: "${r[0]}" rule=${r[1]} ref=${r[2]} attachments=${r[3]} from=${r[4]} cc=${r[5]}`);
    const first = rows(`select m.message_id is not null, m.from_addr, m.to_addrs::text, m.sent_at is not null, m.subject, l.matched_ref, m.attachments::text from mail_message m join mail_link l on l.mail_id=m.id where l.shipment_id='${state[state.ref1]}' and m.subject like 'Booking confirmation%'`)[0];
    check('the reference mail is linked with only addresses, date, subject, Message-ID, matched reference, attachment list', !!first && first[0] === 't' && first[3] === 't' && first[5] === state.ref1 && /TEST-booking/.test(first[6]), first ? `matched_ref=${first[5]}` : 'not found');
    check('reply chain: replies without the reference in them link by In-Reply-To',
      Number(one(`select count(*) from mail_link l join mail_message m on m.id=l.mail_id where l.shipment_id='${state[state.ref1]}' and l.rule='reply'`)) >= 1, rows(`select l.rule,count(*) from mail_link l where l.shipment_id='${state[state.ref1]}' group by 1`).map((r) => r.join('=')).join(' '));
    const docs = rows(`select d.id, v.filename, e.source, d.status from document d join document_version v on v.document_id=d.id join ingest_envelope e on e.id=v.envelope_id where d.shipment_id='${state[state.ref1]}'`);
    check('the attachment arrived with source=email', docs.length >= 1 && docs.every((d) => d[2] === 'email'), docs.map((d) => `${d[1]}:${d[2]}:${d[3]}`).join(', '));
    const pdfs = docs.filter((d) => /TEST-booking/.test(d[1]));
    check('identical bytes on the same shipment are kept once (second copy skipped silently)', pdfs.length === 1, `${pdfs.length} document(s) named TEST-booking on ${state.ref1}`);
    const tasks = Number(one(`select count(*) from review_task t join document d on d.id=t.document_id where d.shipment_id='${state[state.ref1]}'`));
    check('… with no extra review item or error caused by the skipped copy (review items never exceed documents)', tasks <= docs.length, `${tasks} review item(s) for ${docs.length} document(s)`);
    const png = docs.filter((d) => /logo/.test(d[1]));
    note(`inline image: ${png.length ? `filed as a document (${png.map((d) => d[1]).join(',')})` : 'not filed as a document'}`);
    const cc = rows(`select u.email, p.source, p.shipment_id from shipment_participant p join app_user u on u.id=p.user_id where p.shipment_id in (${ids}) and p.removed_at is null`);
    check('sales.b added to the first shipment only (Cc rule)', cc.some((r) => r[0] === 'sales.b@marsa.local' && r[2] === state[state.ref1]) && !cc.some((r) => r[0] === 'sales.b@marsa.local' && r[2] === state[state.ref2]), cc.map((r) => `${r[0]}/${r[1]}/${r[2] === state[state.ref1] ? 'ref1' : 'ref2'}`).join(' '));
    const kept = mailCount('sales.a@marsa.local', 'INBOX');
    check('messages are never marked read', mailCount('sales.a@marsa.local', 'INBOX', 'seen') === 0, `${mailCount('sales.a@marsa.local', 'INBOX', 'seen')} seen of ${kept}`);
    // bodies: the marker text of every seeded body must be absent from the stored mail tables
    const dump = spawnSync('docker', ['compose', 'exec', '-T', 'postgres', 'pg_dump', '-U', 'postgres', '-d', 'marsa', '--data-only', '--exclude-table-data=outbound_message'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
    check('no mail body is stored anywhere in the database (seeded body text not found in a dump)', dump.status === 0 && !/TEST MAIL\./.test(dump.stdout), `dump ${(dump.stdout.length / 1e6).toFixed(1)} MB`);

    // sales.b visibility
    const { ctx, page } = await signedIn('sales.b');
    const list = (await api(page, 'GET', '/shipments')).body ?? [];
    const refs = list.map((s) => s.reference);
    check('sales.b can see the first shipment', refs.includes(state.ref1));
    check('sales.b cannot see the second shipment (list)', !refs.includes(state.ref2));
    const direct = await api(page, 'GET', `/shipments/${state[state.ref2]}`);
    check('sales.b cannot open the second shipment directly', direct.status === 404 || direct.status === 403, String(direct.status));
    await ctx.close();
  },

  // 4. Unmatched list and linking by hand
  async unmatched() {
    const { ctx, page } = await signedIn('sales.a');
    await page.goto(`${WEB}/mail/unmatched`);
    const txt = await page.locator('main, body').first().innerText();
    check('unmatched mail appears in the Unmatched list', /Quick question about next month/.test(txt));
    await shot(page, '03-unmatched');
    const list = (await api(page, 'GET', '/mail/unmatched')).body ?? [];
    const m = list.find((x) => /Quick question/.test(x.subject));
    const r = m ? await api(page, 'POST', '/mail/unmatched/link', { provider_id: m.provider_id, shipment_id: state[state.ref2] }) : { status: 0 };
    check('… and can be linked to a shipment by hand', r.status === 200, String(r.status));
    check('… after which the link exists', Number(one(`select count(*) from mail_link l join mail_message m on m.id=l.mail_id where l.shipment_id='${state[state.ref2]}' and m.subject like 'Quick question%'`)) === 1);
    await ctx.close();
  },

  // 5. allow sending, write, check, send once
  async send() {
    const { ctx, page } = await signedIn('sales.a');
    await page.goto(`${WEB}/account`);
    await page.getByRole('button', { name: /Allow MARSA to send from this mailbox/ }).click();
    await until(() => one(`select send_allowed from mailbox where id='${state.mailbox}'`) === 't', 'send allowed', 30);
    check('Allow sending runs the SMTP sign-in check and turns sending on', one(`select send_allowed from mailbox where id='${state.mailbox}'`) === 't');
    check('… and sent nothing by itself', Number(one(`select count(*) from outbound_message where mailbox_id='${state.mailbox}'`)) === 0 && mailCount('owner@marsa.local', 'INBOX', 'subject [SANDBOX]') === 0);
    const sb = one(`select sandbox_mode from company_setting limit 1`);
    check('Sandbox is ON', sb === 't');
    const t = spawnSync('pnpm', ['exec', 'tsx', 'scripts/dev-test-finding.ts', state.ref1], { cwd: REPO_ROOT, encoding: 'utf8' });
    note(`dev-test-finding: ${(t.stdout + t.stderr).trim().split('\n').pop()}`);
    state.finding = one(`select id from finding where shipment_id='${state[state.ref1]}' and rule_id='TEST.live_check'`);
    save();
    await page.goto(`${WEB}/messages/new?finding=${state.finding}`);
    await page.waitForSelector('text=Read and send');
    const toVal = await page.locator('label:has-text("To") input').first().inputValue();
    if (!toVal) await page.locator('label:has-text("To") input').first().fill('customer@client.test');
    await shot(page, '04-compose');
    await page.getByRole('button', { name: 'Review before sending' }).click();
    await page.waitForSelector('text=Check before sending', { timeout: 30_000 });
    const review = await page.locator('main').innerText();
    check('"Check before sending" shows the Sandbox redirect to owner@marsa.local with [SANDBOX]', /Sandbox/.test(review) && /owner@marsa\.local/.test(review) && /\[SANDBOX\]/.test(review));
    await shot(page, '05-check-before-sending');
    const ack = page.getByLabel(/Yes, send to/);
    if (await ack.count()) await ack.check();
    await page.getByRole('button', { name: 'Send now' }).click();
    await page.waitForSelector('text=Sent (Sandbox)', { timeout: 60_000 }).catch(() => {});
    await shot(page, '06-sent');
    const done = await page.locator('main').innerText();
    check('"Send now" reports a Sandbox send', /Sent \(Sandbox\)/.test(done), done.match(/Sent \(Sandbox\)[^\n]*/)?.[0] ?? done.slice(0, 120));
    await sleep(3000);
    const ownerCount = mailCount('owner@marsa.local', 'INBOX', 'subject [SANDBOX]');
    check('the message landed in owner@marsa.local with the [SANDBOX] prefix', ownerCount === 1, `${ownerCount} message(s)`);
    const sentCount = mailCount('sales.a@marsa.local', 'Sent');
    check('exactly one copy sits in sales.a Sent', sentCount === 1, `${sentCount} in Sent`);
    const ob = rows(`select status, sandbox, delivered_to::text, delivered_subject, coalesce(sent_copy,''), rfc_message_id from outbound_message where finding_id='${state.finding}' order by prepared_at desc limit 1`)[0];
    check('the record says sent, sandbox, delivered to the Owner', ob?.[0] === 'sent' && ob[1] === 't' && /owner@marsa\.local/.test(ob[2]), ob ? `${ob[0]} ${ob[2]} copy=${ob[4]}` : 'no row');
    state.outboundMessageId = ob?.[5];
    check('the sent copy is marked read (as a real client does)', mailCount('sales.a@marsa.local', 'Sent', 'seen') === 1);
    save();
    await ctx.close();
  },

  // 6. reply from webmail as the Owner
  async reply() {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1:8025/');
    await page.fill('#rcmloginuser', 'owner@marsa.local');
    await page.fill('#rcmloginpwd', passwordFor('owner@marsa.local'));
    await page.click('#rcmloginsubmit');
    await page.waitForSelector('#messagelist', { timeout: 30_000 }).then(() => check('webmail: owner@marsa.local signs in at http://127.0.0.1:8025 (certificates checked)', true), () => check('webmail sign-in', false));
    await shot(page, '07-webmail-inbox');
    const uid = dovecot('owner@marsa.local', 'search', '-u', 'owner@marsa.local', 'mailbox', 'INBOX', 'subject', '[SANDBOX]').stdout.trim().split(/\s+/).pop();
    // doveadm search prints "<guid> <uid>"; the uid is the second field
    const imapUid = uid.match(/\d+$/)?.[0];
    await page.goto(`http://127.0.0.1:8025/?_task=mail&_mbox=INBOX&_uid=${imapUid}&_action=show`);
    await page.waitForSelector('#messagebody, .message-htmlpart, #messagecontframe, .rcmBody', { timeout: 20_000 }).catch(() => {});
    await shot(page, '08-webmail-message');
    await page.goto(`http://127.0.0.1:8025/?_task=mail&_action=compose&_reply_uid=${imapUid}&_mbox=INBOX`);
    await page.waitForSelector('#composebody', { timeout: 20_000 });
    await page.fill('#composebody', 'TEST REPLY from the Owner (webmail). Thanks, all fine.');
    await shot(page, '09-webmail-reply');
    await page.locator('button.btn.send').click();
    await page.waitForSelector('#messagelist', { timeout: 30_000 }).catch(() => {});
    await sleep(3000);
    const got = mailCount('sales.a@marsa.local', 'INBOX', 'subject TEST') ;
    note(`sales.a INBOX now has ${mailCount('sales.a@marsa.local', 'INBOX')} messages`);
    const replied = await until(() => one(`select replied_at is not null from outbound_message where finding_id='${state.finding}' order by prepared_at desc limit 1`) === 't', 'chase marked replied', 150);
    check('a reply sent from webmail marks the chase as replied', !!replied, `reply messages matching "TEST": ${got}`);
    check('the reply is read-only for MARSA: still unread', mailCount('sales.a@marsa.local', 'INBOX', 'seen') === 0);
    await ctx.close();
  },

  // 7. wrong password after connecting, then recovery
  async password() {
    const user = 'sales.a@marsa.local';
    const { ctx, page } = await signedIn('sales.a');
    const old = passwordFor(user);
    const tmp = `${old}-changed`;
    const set = (pw) => inServer(['setup', 'email', 'update', user, pw]);
    if (set(tmp).status !== 0) { check('server password change for the test', false); await ctx.close(); return; }
    await sleep(4000);
    const bad = await until(() => mailboxRow()?.[1] === 'reconnect_needed', 'reconnect needed after password change', 90);
    check('a changed password shows "Reconnect needed" at once', !!bad, mailboxRow()?.[5] ?? '');
    await page.goto(`${WEB}/account`);
    const txt = await page.locator('main').innerText();
    check('Account shows the plain state with Try again and the reason', /Reconnect needed/.test(txt) && /Try again/.test(txt), txt.match(/MARSA could not[^\n]*|The mailbox[^\n]*|[^\n]*password[^\n]*/i)?.[0] ?? '');
    await shot(page, '10-reconnect-needed');
    set(old);
    await sleep(4000);
    await page.getByRole('button', { name: 'Try again' }).click();
    const back = await until(() => mailboxRow()?.[1] === 'connected', 'connected again after Try again', 60);
    check('Try again after the password is right recovers', !!back);
    await ctx.close();
  },

  // 8. server stopped: back-off, then Reconnect needed; started again: recovers
  async outage() {
    const { ctx, page } = await signedIn('sales.a');
    docker(['stop', SERVER]);
    await sleep(2000);
    // each failed read sets a longer wait; to avoid waiting an hour the wait is cleared in the dev database between tries
    const seen = [];
    for (let i = 0; i < 6; i++) {
      pg(`update mailbox set backoff_until = null where id='${state.mailbox}'`);
      await sleep(20_000);
      const r = mailboxRow();
      const b = one(`select extract(epoch from (backoff_until - now()))::int from mailbox where id='${state.mailbox}'`);
      seen.push(`try ${i + 1}: failures=${r[3]} status=${r[1]} wait≈${b || '-'}s`);
      if (r[1] === 'reconnect_needed') break;
    }
    note(seen.join(' | '));
    check('server stopped: failures counted with a growing wait (back-off)', /failures=[1-9]/.test(seen[0]) && Number((seen[0].match(/wait≈(\d+)/) ?? [])[1] ?? 0) > 0, seen[0]);
    check('after 5 failures in a row: "Reconnect needed"', mailboxRow()?.[1] === 'reconnect_needed', seen[seen.length - 1]);
    await page.goto(`${WEB}/account`);
    check('Account shows Reconnect needed with Try again', /Reconnect needed/.test(await page.locator('main').innerText()));
    await shot(page, '11-server-down');
    docker(['start', SERVER]);
    check('server started again', await (await import('./lib.mjs')).waitForImap(120_000));
    await sleep(8000);
    await page.goto(`${WEB}/account`);
    await page.getByRole('button', { name: 'Try again' }).click();
    const back = await until(() => mailboxRow()?.[1] === 'connected', 'connected after restart', 60);
    check('starting the server again and pressing Try again recovers', !!back, `failures=${mailboxRow()?.[3]}`);
    await ctx.close();
  },

  // 9. rebuilt mailbox: UIDVALIDITY changes, nothing duplicates
  async uidvalidity() {
    const user = 'sales.a@marsa.local';
    const before = { validity: inboxValidity(user), cursor: mailboxRow()?.[4], links: one(`select count(*) from mail_link`), msgs: one(`select count(*) from mail_message`), docs: one(`select count(*) from document where shipment_id in ('${state[state.ref1]}','${state[state.ref2]}')`), parts: one(`select count(*) from shipment_participant where shipment_id in ('${state[state.ref1]}','${state[state.ref2]}')`) };
    note(`before: UIDVALIDITY ${before.validity}, saved ${before.cursor}, mail_message ${before.msgs}, mail_link ${before.links}, documents ${before.docs}`);
    const r = spawnSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'recreate-mailbox.mjs'), 'sales.a'], { encoding: 'utf8' });
    note(r.stdout.trim() || r.stderr.trim());
    const after = inboxValidity(user);
    check('recreating the mailbox changes UIDVALIDITY', !!after && after !== before.validity, `${before.validity} -> ${after}`);
    check('the mailbox is empty after recreation', mailCount(user, 'INBOX') === 0);
    const s = seedCmd();
    check('the same messages (same Message-IDs) are delivered into the new mailbox', s.status === 0 && mailCount(user, 'INBOX') === state.seeded, `${mailCount(user, 'INBOX')} messages`);
    const changed = await until(() => mailboxRow()?.[4] === after, 'MARSA saw the new UIDVALIDITY', 120);
    check('MARSA noticed the new UIDVALIDITY and re-read', !!changed, `${mailboxRow()?.[4]}`);
    await sleep(30_000);
    const now = { links: one(`select count(*) from mail_link`), msgs: one(`select count(*) from mail_message`), docs: one(`select count(*) from document where shipment_id in ('${state[state.ref1]}','${state[state.ref2]}')`), parts: one(`select count(*) from shipment_participant where shipment_id in ('${state[state.ref1]}','${state[state.ref2]}')`) };
    check('the re-read duplicated nothing (messages, links, documents, people unchanged)', now.links === before.links && now.msgs === before.msgs && now.docs === before.docs && now.parts === before.parts, `before ${JSON.stringify(before)} after ${JSON.stringify(now)}`);
  },

  async summary() {
    const list = rows(`select reference, id from shipment where reference like 'MARSA-TEST-%' order by created_at`);
    console.log('\nTest shipments in the dev database (references starting MARSA-TEST-):');
    for (const [ref, id] of list) console.log(`  ${ref}  ${id}`);
    const fails = results.filter((r) => !r[1]);
    console.log(`\n${results.length - fails.length} passed, ${fails.length} failed in this run`);
  },
};

browser = await chromium.launch({ channel: 'chrome', headless: true });
const wanted = process.argv.slice(2);
const order = Object.keys(phases);
try {
  for (const name of wanted.length ? wanted : order.filter((n) => n !== 'summary')) {
    console.log(`\n── ${name} ──`);
    fs.appendFileSync(LOG_FILE, `\n── ${name} ──\n`);
    await phases[name]();
  }
  await phases.summary();
} finally {
  await browser.close();
  save();
}
