// Erases the trial companies whose trial ended (and was not upgraded or extended) more than the grace period ago, then emails their account holders that it was done.
//   pnpm trials:erase                 dry run: lists the trial companies that are due, changes nothing
//   pnpm trials:erase --execute       erases them (stored document files, then every row) and sends the confirmation
// Needs the OWNER database connection (DATABASE_OWNER_URL) and the object store; run it on a schedule (a Cloud Run job). The grace period is TRIAL_ERASE_GRACE_HOURS (24).
// The confirmation goes through the notice mailer (NOTICE_MAIL_URL, else SYSTEM_MAIL_URL), to the account holder only, with no company data in it.
import { createPool } from '@marsa/db';
import { objectStoreFromEnv } from '@marsa/module-consistency';
import { smtpNoticeMailer } from '@marsa/mail/notice';
import { dueTrials, eraseDueTrials, TRIAL_GRACE_HOURS } from '@marsa/module-workflow';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
const execute = process.argv.includes('--execute');
const app = createPool(process.env.DATABASE_URL);
const owner = createPool(process.env.DATABASE_OWNER_URL);
const now = new Date();
const due = await dueTrials(app, now);
console.log(`${due.length} trial company(ies) ended more than ${TRIAL_GRACE_HOURS()} hour(s) ago and are due to be erased`);
for (const t of due) console.log(`  ${t}`);
if (!execute) console.log('\ndry run: nothing erased. Re-run with --execute.');
else if (due.length) {
  const store = objectStoreFromEnv();
  await store.ensureReady();
  const mailer = smtpNoticeMailer();
  const res = await eraseDueTrials({ app, owner, now, purgeObject: (k) => store.purge(k), mail: mailer ? (to, subject, text) => mailer.send({ to, subject, text }) : null, log: console.log });
  for (const r of res) console.log(r.erased ? `erased ${r.tenantId}: ${r.objects} file(s), ${r.emailed} confirmation email(s)${r.emailError ? ` (email problem: ${r.emailError})` : ''}` : `NOT erased ${r.tenantId}: ${r.reason}`);
}
await app.end(); await owner.end();
