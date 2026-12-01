/* global document */
// Screens that are not part of the Sales flow but changed in this round, shot on the previous build (before) and this one (after), with what the browser reported on each.
//   node tools/dev/change-report/extras.mjs --before http://127.0.0.1:3100 --out tmp/change-report/extras
import fs from 'node:fs';
import path from 'node:path';
import { openSession, ROOT, WEB, sleep } from '../sales-flow/harness.mjs';

const args = process.argv.slice(2);
const val = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const BEFORE = val('--before', 'http://127.0.0.1:3100');
const OUT = path.resolve(ROOT, val('--out', 'tmp/change-report/extras'));
const REF = val('--job', 'JOB-2026-0017');
fs.mkdirSync(OUT, { recursive: true });

const SCREENS = [
  { id: 'bad-address', title: 'An address that is not a job at all', acct: ['sales@marsa.local', 'dept.sales'], path: () => '/jobs/not-a-real-id',
    what: 'A mistyped or old link. Before: a server error page. After: the plain "not available" page.' },
  { id: 'not-available', title: 'A page this role may not use', acct: ['operations@marsa.local', 'dept.operations'], path: () => '/expected-documents',
    what: 'Operations types the address of an Owner-only page. Before: the app crashed with a server error. After: a plain "not available" page with a way back.' },
  { id: 'settings-sending', title: 'Settings: the Sandbox card is gone', acct: ['owner@marsa.local', 'owner'], path: () => '/settings',
    what: 'The "Sending: Sandbox or Live" card is removed with the Sandbox itself. Every send now goes to the recipients written on the message, after a person presses Send.' },
];

const results = [];
for (const sc of SCREENS) {
  const row = { id: sc.id, title: sc.title, what: sc.what };
  for (const [label, origin] of [['before', BEFORE], ['after', WEB]]) {
    let s;
    for (let t = 0; t < 4 && !s; t++) { try { s = await openSession({ email: sc.acct[0], key: sc.acct[1], origin }); } catch { await sleep(8000); } }
    if (!s) { row[label] = { error: 'could not sign in' }; continue; }
    const ref = sc.job === true ? REF : sc.job;
    const route = sc.job ? `/jobs/${((await s.api('GET', '/jobs')).body ?? []).find((j) => j.reference === ref)?.id}` : sc.path();
    s.problems.length = 0;
    const res = await s.page.goto(origin + route, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => null);
    await sleep(1800);
    const file = `${sc.id}-${label}.png`;
    await s.page.screenshot({ path: path.join(OUT, file), fullPage: true });
    row[label] = { file, status: res?.status() ?? 0, problems: [...new Set(s.problems)], height: await s.page.evaluate(() => document.documentElement.scrollHeight) };
    console.log(sc.id, label, row[label].status, `${row[label].problems.length} browser error(s)`);
    await s.close();
  }
  results.push(row);
}
fs.writeFileSync(path.join(OUT, 'extras.json'), JSON.stringify(results, null, 2));
console.log('saved', OUT);
