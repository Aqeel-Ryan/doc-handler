import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TELEGRAM_APPROVABLE as TELEGRAM_APPROVABLE_KINDS } from '@marsa/module-workflow';

/**
 * MARSA never sends a message by itself. Proven structurally:
 *   - Gmail's send is called in exactly one place, the "Send now" route (apps/api/src/modules/send/send.controller.ts);
 *   - nothing reachable from the worker (which runs every scheduled and background job) or from the
 *     draft generator can reach that route or call send;
 *   - only the Send route ever creates an outgoing message (through apps/api/src/modules/send/outbound.ts, which nothing else imports);
 *   - for IMAP mailboxes, SMTP delivery and the copy saved in Sent live behind '@marsa/mail/send', which
 *     only the Send route imports (the worker cannot reach it).
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rel = (f: string) => path.relative(root, f);

function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(ts|tsx|mts)$/.test(e.name)) out.push(p);
  }
  return out;
}
const all = ['packages', 'apps', 'tools'].flatMap((d) => sources(path.join(root, d)));
const text = new Map(all.map((f) => [f, fs.readFileSync(f, 'utf8')]));

const PKG: Record<string, string> = {
  '@marsa/mail': 'packages/mail/src/index.ts', '@marsa/access': 'packages/access/src/index.ts', '@marsa/db': 'packages/db/src/index.ts',
  '@marsa/kernel': 'packages/kernel/src/index.ts', '@marsa/module-consistency': 'packages/module-consistency/src/index.ts',
  '@marsa/module-requirements': 'packages/module-requirements/src/index.ts', '@marsa/module-tracking': 'packages/module-tracking/src/index.ts', '@marsa/module-workflow': 'packages/module-workflow/src/index.ts',
  '@marsa/platform': 'packages/platform/src/index.ts',
};

/** Every repo file reachable by imports from an entry point. */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [path.join(root, entry)];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f) || !text.has(f)) continue;
    seen.add(f);
    for (const m of text.get(f)!.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = (m[1] ?? m[2])!;
      if (PKG[spec]) stack.push(path.join(root, PKG[spec]!));
      else if (spec.startsWith('.')) stack.push(path.resolve(path.dirname(f), spec));
    }
  }
  return seen;
}

describe('no code path from the draft generator or any scheduler can send', () => {
  it('Gmail send is called only by the Send route', () => {
    const callers = all.filter((f) => /\.sendRaw\(/.test(text.get(f)!)).map(rel);
    expect(callers).toEqual(['apps/api/src/modules/send/send.controller.ts']);
  });

  it('the Send route is wired only into the API app, never imported elsewhere', () => {
    const importers = all.filter((f) => /from\s+['"][./]*(?:modules\/send\/)?send\.controller\.ts['"]/.test(text.get(f)!)).map(rel);
    expect(importers).toEqual(['apps/api/src/app.module.ts']);
    const outboundImporters = all.filter((f) => /from\s+['"][./]*(?:modules\/send\/)?outbound\.ts['"]/.test(text.get(f)!)).map(rel);
    expect(outboundImporters).toEqual(['apps/api/src/modules/send/send.controller.ts']);
  });

  it('the worker (background and scheduled jobs) cannot reach the Send route or call send', () => {
    const r = reachable('apps/worker/src/main.ts');
    expect(r.size).toBeGreaterThan(20);
    expect([...r].map(rel)).not.toContain('apps/api/src/modules/send/send.controller.ts');
    expect([...r].map(rel)).not.toContain('apps/api/src/modules/send/outbound.ts');
    expect([...r].filter((f) => /\.sendRaw\(/.test(text.get(f)!)).map(rel)).toEqual([]);
  });

  it('the draft generator and the finding code cannot reach send', () => {
    for (const entry of ['packages/module-consistency/src/findings/draft.ts', 'packages/module-consistency/src/findings/state.ts', 'packages/module-consistency/src/index.ts']) {
      const r = [...reachable(entry)].map(rel);
      expect(r.some((f) => f.startsWith('packages/mail/') || f.startsWith('apps/'))).toBe(false);
    }
  });

  it('IMAP/SMTP: SMTP delivery and the Sent-folder copy exist only in the send door, which only the Send route imports', () => {
    // The only other sendMail is the sign-in mailer (confirm your email, reset your password) to the account holder: no shipment content,
    // imported only by the API's own system-mailer.ts, never reachable from the worker or the chat.
    // The third is the notice mailer (D-52): a person's OWN alerts to their OWN verified address, when they asked. Its limits are pinned in the next test.
    expect(all.filter((f) => /\.sendMail\(/.test(text.get(f)!)).map(rel).sort()).toEqual(['packages/mail/src/notice-mailer.ts', 'packages/mail/src/send-door.ts', 'packages/mail/src/system-mailer.ts']);
    expect(all.filter((f) => /from\s+['"](?:@marsa\/mail\/system|[^'"]*system-mailer\.ts)['"]/.test(text.get(f)!)).map(rel).sort()).toEqual(['apps/api/src/common/system-mailer.ts', 'apps/api/src/modules/auth/auth.controller.ts']);
    expect([...reachable('apps/worker/src/main.ts')].map(rel)).not.toContain('packages/mail/src/system-mailer.ts');
    expect(all.filter((f) => /\.appendTo\(/.test(text.get(f)!)).map(rel)).toEqual(['packages/mail/src/send-door.ts']);
    expect(all.filter((f) => /mayAppend:\s*true/.test(text.get(f)!)).map(rel)).toEqual(['packages/mail/src/send-door.ts']);
    expect(all.filter((f) => /from\s+['"](?:@marsa\/mail\/send|[^'"]*send-door\.ts)['"]/.test(text.get(f)!)).map(rel)).toEqual(['apps/api/src/modules/send/send.controller.ts']);
    expect(text.get(path.join(root, 'packages/mail/src/index.ts'))).not.toMatch(/from\s+['"]\.\/send-door/);
    const r = [...reachable('apps/worker/src/main.ts')].map(rel);
    expect(r).toContain('packages/mail/src/imap-sync.ts');
    expect(r).not.toContain('packages/mail/src/send-door.ts');
  });

  // Alert delivery (D-52) is INTERNAL ONLY. Its two doors are the notice mailer and the Telegram adapter, both used by one file in the worker, and the recipient is always read from the person's account.
  it('alert delivery: the notice mailer is used only by the worker\'s notice pass, the operator\'s cost alert (an address from the server\'s own configuration) and the trial-erasure confirmation to the account holder, which take every address from the person\'s own account', () => {
    expect(all.filter((f) => /from\s+['"](?:@marsa\/mail\/notice|[^'"]*notice-mailer\.ts)['"]/.test(text.get(f)!)).map(rel).sort()).toEqual(['apps/worker/src/cost-alert.ts', 'apps/worker/src/main.ts', 'apps/worker/src/notices.ts', 'apps/worker/src/trials.ts', 'tools/scripts/trial-erase.ts']);   // trials.ts only takes the type: the warnings and the erasure confirmation go to the account holder
    expect(all.filter((f) => /smtpNoticeMailer\(/.test(text.get(f)!)).map(rel).sort()).toEqual(['apps/worker/src/main.ts', 'packages/mail/src/notice-mailer.ts', 'tools/scripts/trial-erase.ts']);
    // the API never sends these (it only stores a person's preferences), and the mailer has no attachment, cc or bcc: one recipient, a subject and plain text
    expect([...reachable('apps/api/src/main.ts')].map(rel)).not.toContain('packages/mail/src/notice-mailer.ts');
    const mailer = text.get(path.join(root, 'packages/mail/src/notice-mailer.ts'))!;
    expect(mailer).not.toMatch(/attachments|\bcc\b|bcc|replyTo/);
    // the addresses come from the account (pendingDeliveries reads app_user.email and person_channel), never from an alert's data or a document
    const mod = text.get(path.join(root, 'packages/module-workflow/src/phase8/notices.ts'))!;
    expect(mod).toMatch(/u\.email_verified_at/);
    expect(mod).toMatch(/pc\.kind = 'telegram' AND pc\.verified_at IS NOT NULL AND pc\.opted_in_at IS NOT NULL/);
    expect(mod).not.toMatch(/\.data\??\.(email|to|address|telegram)\b|d\.(email|to|address)\b/);
    // Telegram: only a person's own chat. Every send in the notice pass is audience 'person'; the adapter refuses 'external' whatever the grant.
    const pass = text.get(path.join(root, 'apps/worker/src/notices.ts'))!;
    expect(pass).not.toMatch(/audience:\s*'external'|grant/);
    expect(pass).toMatch(/personByUser\(/);
  });

  it('a draft approved from Telegram is sent only through the Send route (no second send path), after two taps, for the two customer drafts', () => {
    const hook = text.get(path.join(root, 'apps/api/src/modules/whatsapp/draft-approval.ts'))!;
    expect(hook).not.toMatch(/claimJobMessage|markJobMessageSent|sendRaw|new ApprovalGate|approveAndConsume|INSERT INTO outbound_message/);
    expect(hook).toMatch(/TELEGRAM_APPROVABLE/);
    expect(TELEGRAM_APPROVABLE_KINDS).toEqual(['status_update', 'payment_reminder']);
    // the hook is wired in one place, from the one provider app.module builds out of the Send route
    expect(all.filter((f) => /SEND_JOB_MESSAGE/.test(text.get(f)!)).map(rel).sort()).toEqual(['apps/api/src/app.module.ts', 'apps/api/src/modules/whatsapp/draft-approval.ts', 'apps/api/src/modules/whatsapp/whatsapp.controller.ts']);
    // the worker's Telegram polling (local development) has no approval hook: a tap there cannot send
    expect(text.get(path.join(root, 'apps/worker/src/telegram-poll.ts'))).not.toMatch(/onButton|draftApprovalHook/);
  });

  it('only the Send route creates outgoing messages; nothing schedules one', () => {
    const inserts = all.filter((f) => /INSERT INTO outbound_message/i.test(text.get(f)!)).map(rel);
    expect(inserts).toEqual(['apps/api/src/modules/send/outbound.ts']);
    const schedulers = all.filter((f) => /INSERT INTO scheduled_action/i.test(text.get(f)!)).map(rel);
    expect(schedulers).toEqual([]);
  });

  // The Sales flow writes drafts (rate requests, quotations, booking confirmations). A draft only becomes a sent message
  // when a person presses Send: claiming it, and recording it as sent, live in one file that only the Send route calls.
  it('Sales drafts: claiming and sending a job message is reachable only from the Send route', () => {
    const claimers = all.filter((f) => /\b(claimJobMessage|markJobMessageSent)\(/.test(text.get(f)!)).map(rel).sort();
    expect(claimers).toEqual(['apps/api/src/modules/send/send.controller.ts', 'packages/module-workflow/src/sales/send-state.ts']);
    const movers = all.filter((f) => /UPDATE job_message SET status = '(sending|sent)'/i.test(text.get(f)!)).map(rel);
    expect(movers).toEqual(['packages/module-workflow/src/sales/send-state.ts']);
    // The mail worker (which runs the automation: reading enquiries, drafting requests, comparing quotes) never calls them.
    const fromWorker = [...reachable('apps/worker/src/main.ts')].filter((f) => rel(f) !== 'packages/module-workflow/src/sales/send-state.ts');
    expect(fromWorker.filter((f) => /\b(claimJobMessage|markJobMessageSent|markJobMessageFailed)\(/.test(text.get(f)!)).map(rel)).toEqual([]);
    expect(fromWorker.map(rel)).not.toContain('apps/api/src/modules/send/send.controller.ts');
  });

  it('the automation itself only ever inserts drafts', () => {
    // Every INSERT INTO job_message in the code lets the status default to 'draft'; none names a status.
    for (const f of all) {
      for (const m of text.get(f)!.matchAll(/INSERT INTO job_message \(([^)]*)\)/gi)) expect(m[1], rel(f)).not.toMatch(/\bstatus\b/);
    }
  });

  it('Outlook: the Graph calls that send exist only in the send door, built only by the Send route; reading Outlook stays GET-only', () => {
    expect(all.filter((f) => /\/me\/sendMail/.test(text.get(f)!)).map(rel)).toEqual(['packages/mail/src/send-door.ts']);
    expect(all.filter((f) => /new OutlookSender\(/.test(text.get(f)!)).map(rel)).toEqual(['apps/api/src/modules/send/send.controller.ts']);
    expect([...reachable('apps/worker/src/main.ts')].map(rel)).not.toContain('packages/mail/src/send-door.ts');
    const reading = text.get(path.join(root, 'packages/mail/src/microsoft.ts'))!;
    expect(reading.match(/method: '(POST|PATCH|PUT|DELETE)'/g)).toEqual(["method: 'POST'"]); // the OAuth token call, nothing else
  });
});
