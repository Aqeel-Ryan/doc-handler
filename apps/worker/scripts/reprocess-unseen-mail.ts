// Finds inbound mail that the Sales flow left NO trace of (an ignored mail is not recorded anywhere), by re-reading the connected mailboxes, and
// reprocesses it with the same call the worker makes. Written for the live-model bug (every live enquiry read failed and the mail was dropped).
// Idempotent: a mail that now makes a job, a triage card or a link is recorded and is not found again.
//   pnpm reprocess:unseen-mail [--days 6] [--tenant <id>] [--yes]       (dry run unless --yes)
import { withoutTenant, withTenant } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { googleConfig, microsoftConfig, recentMail } from '@marsa/mail';
import { createDeps } from '@marsa/module-consistency';
import { handleInboundMail, hashId } from '@marsa/module-workflow';
import { attachmentsToText, jsonReaderFromEnv } from '@marsa/platform';
import { senderCheck } from '../src/sales.ts';

loadEnv();
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const yes = process.argv.includes('--yes');
const days = Number(arg('--days') ?? 6);
const only = arg('--tenant');
const deps = await createDeps({ queue: { enqueue: async () => undefined } as never });
const cfgs = { google: googleConfig(), microsoft: microsoftConfig() };
const reader = jsonReaderFromEnv();
console.log(`reader: ${reader ? reader.id : 'none (rules only)'}; looking back ${days} days; ${yes ? 'REPROCESSING' : 'dry run'}`);

const tenants = await withoutTenant(deps.db, async (tx) => (await tx.query(`SELECT tenant_id, name FROM tenant_directory WHERE status = 'active' AND ($1::uuid IS NULL OR tenant_id = $1)`, [only ?? null])).rows);
const tally: Record<string, number> = {};
const rows: string[] = [];
let looked = 0, untraced = 0;
for (const t of tenants) {
  const boxes = await withTenant(deps.db, t.tenant_id, async (tx) => (await tx.query(`SELECT id, address, user_id, provider FROM mailbox WHERE status = 'connected'`)).rows);
  for (const mb of boxes) {
    const known = await withTenant(deps.db, t.tenant_id, async (tx) => new Set<string>((await tx.query(
      `SELECT message_id_hash::text AS h FROM job_mail UNION SELECT mail_hash::text FROM inbound_mail UNION SELECT mail_hash::text FROM inbound_triage UNION SELECT mail_hash::text FROM partner_reply UNION SELECT mail_hash::text FROM late_request
       UNION SELECT reply_message_id_hash::text FROM job_message WHERE reply_message_id_hash IS NOT NULL UNION SELECT rfc_message_id_hash::text FROM job_message WHERE rfc_message_id_hash IS NOT NULL`)).rows.map((r) => String(r.h).trim())));
    const read = await recentMail(deps, cfgs, t.tenant_id, mb.id, days, 3000, async (mail) => {
      looked++;
      const key = mail.messageId ?? `<no-id:${mail.from ?? ''}:${mail.date?.toISOString() ?? ''}:${mail.subject}>`;
      if (known.has(hashId(key))) return;
      if (mail.from && mail.from.toLowerCase() === String(mb.address).toLowerCase()) return; // our own mail
      untraced++;
      let outcome = 'not reprocessed (dry run)';
      if (yes) {
        try {
          const o = await handleInboundMail(deps.db, t.tenant_id, {
            messageId: mail.messageId, from: mail.from, to: mail.to, cc: mail.cc, subject: mail.subject, body: mail.bodyText, date: mail.date, inReplyTo: mail.inReplyTo, references: mail.references,
            attachmentsText: () => attachmentsToText(deps.ocr, mail.attachments), attachmentNames: mail.attachments.map((a) => a.filename),
            attachmentFiles: () => mail.attachments.filter((a) => !a.inline).map((a) => ({ filename: a.filename, mimeType: a.mimeType, bytes: a.bytes })),
            ...senderCheck(mail, mb.provider),
          }, { reader, now: deps.now(), mailbox: { address: mb.address, userId: mb.user_id }, files: { store: deps.store, scanner: deps.scanner } });
          outcome = o.kind === 'enquiry' ? `JOB ${o.reference}` : o.kind === 'triage' ? `needs a person: ${o.why}` : o.kind === 'linked' ? `linked ${o.as}: ${o.detail}` : o.kind;
          tally[o.kind] = (tally[o.kind] ?? 0) + 1;
        } catch (e) { outcome = `ERROR ${(e as Error).message}`; tally.error = (tally.error ?? 0) + 1; }
      }
      rows.push(`${(mail.date?.toISOString() ?? '?').slice(0, 16)} | ${mail.from ?? '?'} | ${mail.subject.slice(0, 70)} | ${outcome}`);
    }).catch((e) => { console.log(`${mb.address}: could not be read (${(e as Error).message})`); return null; });
    if (read == null) console.log(`${t.name} / ${mb.address}: not readable now`);
  }
}
console.log(`\nmails read: ${looked}; with no trace (excluding our own): ${untraced}`);
for (const r of rows) console.log(`  ${r}`);
if (yes) console.log(`\nreprocessed -> ${JSON.stringify(tally)}`);
else console.log('\nDry run. Re-run with --yes to reprocess these.');
process.exit(0);
