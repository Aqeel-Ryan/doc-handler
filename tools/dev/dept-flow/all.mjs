// One whole job through every department, one after the other, with the previous build's screen beside every step:
// Sales (enquiry to booking) → Documentation → Operations → Customs → Transport → Accounts (closed). Each part prints its steps as it goes.
//   node tools/dev/dept-flow/all.mjs --customer customer7 --before http://127.0.0.1:3100
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../sales-flow/harness.mjs';

const args = process.argv.slice(2);
const val = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const customer = val('--customer', 'customer7'); const before = val('--before', null);
const bf = before ? ['--before', before] : [];
const run = (label, file, a) => { console.log(`\n████ ${label}`); const r = spawnSync('node', [path.join(ROOT, file), ...a], { stdio: 'inherit', cwd: ROOT, timeout: 25 * 60_000 }); if (r.status !== 0) { console.log(`████ ${label} stopped (exit ${r.status})`); process.exit(r.status ?? 1); } };

if (!args.includes('--skip-sales')) run('SALES', 'tools/dev/sales-flow/sales-flow.mjs', ['--customer', customer, ...bf]);
const ref = JSON.parse(fs.readFileSync(path.join(ROOT, 'tmp/ui-flow/state.json'), 'utf8')).ref;
console.log(`\nthe job is ${ref}`);
run('DOCUMENTATION', 'tools/dev/dept-flow/documentation.mjs', ['--job', ref, ...bf]);
run('OPERATIONS', 'tools/dev/dept-flow/operations.mjs', ['--job', ref, ...bf]);
run('CUSTOMS', 'tools/dev/dept-flow/customs.mjs', ['--job', ref, ...bf]);
run('TRANSPORT', 'tools/dev/dept-flow/transport.mjs', ['--job', ref, ...bf]);
run('ACCOUNTS', 'tools/dev/dept-flow/accounts.mjs', ['--job', ref, ...bf]);
console.log('\n████ the whole job is done:', ref);
