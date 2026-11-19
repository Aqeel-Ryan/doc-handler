// Lists every quotation that was marked ACCEPTED or DECLINED by the automation (from the customer's email, not by a person), with the customer's
// own words fetched again from the mailbox (customer mail is not stored), so each can be checked by hand. Read-only.
// Why: before the reader was fixed, "We can't accept this price" was read as an acceptance and "too expensive" as a refusal.
//   pnpm report:auto-answers [--days 120] [--tenant <id>]
import { withoutTenant, withTenant } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { googleConfig, microsoftConfig, recentMail } from '@marsa/mail';
import { createDeps } from '@marsa/module-consistency';
import { hashId, readReply, stripQuoted } from '@marsa/module-workflow';

loadEnv();
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const days = Number(arg('--days') ?? 120);
const only = arg('--tenant');
const deps = await createDeps({ queue: { enqueue: async () => undefined } as never });
const cfgs = { google: googleConfig(), microsoft: microsoftConfig() };
const tenants = await withoutTenant(deps.db, async (tx) => (await tx.query(`SELECT tenant_id, name FROM tenant_directory WHERE ($1::uuid IS NULL OR tenant_id = $1)`, [only ?? null])).rows);
let total = 0;
for (const t of tenants) {
  const rows = await withTenant(deps.db, t.tenant_id, async (tx) => (await tx.query(
    `SELECT j.reference, j.status, j.stage, j.current_department, j.customer_name, e.kind, e.created_at,
            (SELECT m.reply_message_id_hash FROM job_message m WHERE m.job_id = j.id AND m.kind = 'customer_quote' AND m.reply_message_id_hash IS NOT NULL AND m.replied_at <= e.created_at + interval '1 minute' ORDER BY m.replied_at DESC LIMIT 1) AS reply_hash
     FROM job_event e JOIN job j ON j.id = e.job_id
     WHERE e.kind IN ('quote.accepted', 'quote.declined') AND e.actor NOT LIKE 'user:%' ORDER BY e.created_at`)).rows);
  if (!rows.length) continue;
  const words = new Map<string, string>();
  const want = new Set(rows.map((r) => String(r.reply_hash ?? '').trim()).filter(Boolean));
  const boxes = await withTenant(deps.db, t.tenant_id, async (tx) => (await tx.query(`SELECT id FROM mailbox WHERE status = 'connected'`)).rows);
  for (const mb of boxes) {
    if (!want.size) break;
    await recentMail(deps, cfgs, t.tenant_id, mb.id, days, 5000, async (mail) => {
      const h = mail.messageId ? hashId(mail.messageId) : '';
      if (want.has(h)) { words.set(h, stripQuoted(mail.bodyText).slice(0, 1500)); want.delete(h); }
    }).catch(() => null);
  }
  console.log(`\n== ${t.name}: ${rows.length} quotation(s) answered by the automation ==`);
  for (const r of rows) {
    total++;
    const text = words.get(String(r.reply_hash ?? '').trim());
    const now = text ? await readReply({ subject: '', body: text }, null) : null;
    const was = r.kind === 'quote.accepted' ? 'accepted' : 'declined';
    console.log(`\n${r.reference} (${r.customer_name ?? 'customer'}) — marked ${was.toUpperCase()} on ${r.created_at.toISOString().slice(0, 16)}; the job is now ${r.current_department}/${r.stage} (${r.status})`);
    console.log(text ? `  The customer wrote:\n    ${text.replace(/\n/g, '\n    ')}\n  Today's reader says: ${now ?? 'nothing about the quotation'}${now !== was ? '   <-- DIFFERENT: check this one first' : ''}` : `  The customer's mail was not found in a connected mailbox in the last ${days} days (deleted, older, or the mailbox is disconnected). Check it by hand.`);
  }
}
console.log(total ? `\n${total} to check.` : '\nNo quotation was accepted or declined by the automation in this database.');
process.exit(0);
