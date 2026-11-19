// Keeps the partner replies that arrived BEFORE replies were stored (migration 0039), while the mails are still in the mailbox.
// A reply is known by the hash on the rate request it answered; the mail is found again in the connected mailboxes and stored like a new one
// (new text only, attachments kept). Dry run unless --yes.
//   pnpm backfill:partner-replies                      list what is missing and what would be found
//   pnpm backfill:partner-replies --yes                store them (nothing about a job changes)
//   pnpm backfill:partner-replies --yes --reread       also read again, with today's rules, the replies where no price was read (open Sales jobs only)
//   --days 90   how far back to look in each mailbox (default 60)      --tenant <id>   one company only
import { withoutTenant, withTenant } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { googleConfig, microsoftConfig, recentMail } from '@marsa/mail';
import { createDeps } from '@marsa/module-consistency';
import { backfillPartnerReply, hashId, missingPartnerReplies } from '@marsa/module-workflow';
import { attachmentsToText } from '@marsa/platform';

loadEnv();
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const yes = process.argv.includes('--yes');
const reread = process.argv.includes('--reread');
const days = Number(arg('--days') ?? 60);
const only = arg('--tenant');
const deps = await createDeps({ queue: { enqueue: async () => undefined } as never });
const cfgs = { google: googleConfig(), microsoft: microsoftConfig() };

const tenants = await withoutTenant(deps.db, async (tx) => (await tx.query(`SELECT tenant_id, name FROM tenant_directory WHERE status = 'active' AND ($1::uuid IS NULL OR tenant_id = $1)`, [only ?? null])).rows);
let total = 0;
for (const t of tenants) {
  const missing = await withTenant(deps.db, t.tenant_id, (tx) => missingPartnerReplies(tx));
  if (!missing.length) continue;
  const want = new Map(missing.map((m) => [m.mail_hash.trim(), m]));
  console.log(`${t.name}: ${missing.length} partner repl${missing.length === 1 ? 'y' : 'ies'} not kept`);
  const boxes = await withTenant(deps.db, t.tenant_id, async (tx) => (await tx.query(`SELECT id, address FROM mailbox WHERE status = 'connected'`)).rows);
  for (const mb of boxes) {
    if (!want.size) break;
    const read = await recentMail(deps, cfgs, t.tenant_id, mb.id, days, 2000, async (mail) => {
      if (!mail.messageId) return;
      const target = want.get(hashId(mail.messageId));
      if (!target) return;
      want.delete(target.mail_hash.trim());
      total++;
      if (!yes) { console.log(`  found: ${target.partner_name} — ${mail.subject}`); return; }
      const r = await withTenant(deps.db, t.tenant_id, (tx) => backfillPartnerReply(tx, target, {
        messageId: mail.messageId, from: mail.from, to: mail.to, cc: mail.cc, subject: mail.subject, body: mail.bodyText, date: mail.date, inReplyTo: mail.inReplyTo, references: mail.references,
        attachmentsText: () => attachmentsToText(deps.ocr, mail.attachments), attachmentNames: mail.attachments.map((a) => a.filename),
        attachmentFiles: () => mail.attachments.filter((a) => !a.inline).map((a) => ({ filename: a.filename, mimeType: a.mimeType, bytes: a.bytes })),
      }, { files: { store: deps.store, scanner: deps.scanner }, reread, now: deps.now() }));
      console.log(`  kept: ${target.partner_name} — ${r.outcome}${r.reread ? ' (price read again: now a quote on the job)' : ''}${r.files ? `, ${r.files} file(s)` : ''}`);
    }).catch((e) => { console.log(`  ${mb.address}: could not be read (${(e as Error).message})`); return 0; });
    if (read == null) console.log(`  ${mb.address}: not connected or its provider is not set up; skipped`);
  }
  for (const m of want.values()) console.log(`  NOT FOUND in the last ${days} days: ${m.partner_name} (it may have been deleted or is older; try --days)`);
}
console.log(total ? (yes ? `\nDone: ${total} kept.` : `\nDry run: ${total} would be kept. Re-run with --yes${reread ? '' : ' (add --reread to read unread ones again)'}.`) : '\nNothing to backfill, or nothing found.');
process.exit(0);
