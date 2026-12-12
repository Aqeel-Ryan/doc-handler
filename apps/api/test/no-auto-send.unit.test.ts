// The structural proof that nothing sends without a person: a source scan, not a behaviour test. Only the Send route
// (apps/api/src/modules/send/send.controller.ts, built in Round 4, inside a signed-in person's request) may call the
// send door. Anything else that can put mail on the wire fails this test by name.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const files: string[] = [];
(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'reference', '.git', '.results', '.report', '.logs'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|mjs)$/.test(e.name) && !/[\\/]test[\\/]/.test(p) && !/\.test\.ts$/.test(p)) files.push(p);
  }
})(root);
const rel = (f: string) => path.relative(root, f);
const text = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));
const where = (re: RegExp) => files.filter((f) => re.test(text.get(f)!)).map(rel).sort();

const SEND_ROUTE = 'apps/api/src/modules/send/send.controller.ts';
const SEND_DOORS = 'apps/api/src/modules/send/doors.ts';   // builds the doors (never calls one); imported by the Send route, which holds the one call

// Round 7.2 (decision 75): MARSA's own account mail (sign-up link, password-reset link, access-end reminder). A separate file, exported as '@spot/mail/system'; it sends fixed one-sentence texts to the person an account
// belongs to and never an RFQ, a quotation or a company's own mail. The proofs for it are the 'the system sender' tests at the end of this file.
const SYSTEM_MAILER = 'packages/mail/src/system-mailer.ts';

const INBOX_ROUTE = 'apps/api/src/modules/inbox/inbox.controller.ts';
const MANAGE_DOOR = 'packages/mail/src/inbox/manage.ts';
// Step 3c: composing ordinary mail from the person's own mailbox. The compose door (packages/mail/src/compose, exported as '@spot/mail/compose') is imported only by the compose routes.
const COMPOSE_ROUTE = 'apps/api/src/modules/inbox/compose.controller.ts';
const COMPOSE_DIR = 'packages/mail/src/compose/';
const COMPOSE_IMAP = 'packages/mail/src/compose/imap.ts';   // the IMAP draft's send: the one place besides the Send route that hands a mail to SMTP
const COMPOSE_PURE = new Set(['packages/mail/src/compose/footer.ts', 'packages/mail/src/compose/cc.ts', 'packages/mail/src/compose/build.ts', 'packages/mail/src/compose/types.ts']);   // pure helpers the package index exports

// The inbox's own writes (decision 31: nothing changes a mail's state but a person's click): mark read or unread, flag, archive. Same shape of proof as for sending.
describe('nothing changes a mail without a person', () => {
  it("'@spot/mail/manage' is imported only by the inbox routes", () => {
    expect(where(/from\s+['"]@spot\/mail\/manage['"]/)).toEqual([INBOX_ROUTE]);
  });
  it('the calls that change a mailbox live in the manage door only', () => {
    expect(where(/\.manage\(/)).toEqual([MANAGE_DOOR]);
    expect(where(/\.(setFlag|moveOne|selectForWrite)\(/)).toEqual([COMPOSE_IMAP, MANAGE_DOOR].sort());   // the compose door removes a discarded IMAP draft (selectForWrite + deleteOne)
    // round 3.1 (decision 59): delete to the Trash, move, and the person's own folders: the manage door only
    expect(where(/\.(createFolder|renameFolder|deleteFolder|manageTrash|manageLabel)\(/)).toEqual([MANAGE_DOOR]);
    expect(where(/\bmanage(Many|Folder)\(/).filter((f) => f !== INBOX_ROUTE && f !== MANAGE_DOOR)).toEqual([]);
    expect(where(/mayManage:\s*true/)).toEqual([COMPOSE_IMAP, MANAGE_DOOR].sort());
    expect(where(/\buserClick\(/)).toEqual([MANAGE_DOOR]);
    expect(where(/\bmanageMessage\(/).filter((f) => f !== INBOX_ROUTE && f !== MANAGE_DOOR)).toEqual([]);
  });
  it('the read port and the sync can never write: they hold none of the write words', () => {
    const reads = files.map(rel).filter((f) => /^packages\/mail\/src\/(inbox\/(graph|gmail|imap|mime|open|sanitize|types)|sync\/[a-z]+)\.ts$/.test(f));
    expect(reads.length).toBeGreaterThan(8);
    for (const f of reads) {
      const t = text.get(path.join(root, f))!;
      expect(/UID STORE|\+FLAGS|-FLAGS|UID MOVE|UID COPY|EXPUNGE|isRead:|\/modify|method:\s*'(PATCH|POST|PUT|DELETE)'|mayManage:\s*true/.test(t.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), f).toBe(false);
    }
  });
  it('the worker, the intake, Aqeel and WhatsApp have no import path to the manage door', () => {
    for (const f of files.map(rel).filter((f) => /^(apps\/worker|packages\/intake|packages\/aqeel)\//.test(f) || f.split('/').some((seg) => ['aqeel', 'whatsapp'].includes(seg.toLowerCase())))) {
      expect(/@spot\/mail\/manage|inbox\/manage|manageMessage|ManageGrant/.test(text.get(path.join(root, f))!), f).toBe(false);
    }
  });
});

describe('nothing sends without a person', () => {
  it('.sendRaw( is called only by the Send route (and defined in the door)', () => {
    const callers = where(/\.sendRaw\(/);
    expect(callers.filter((f) => ![SEND_ROUTE, COMPOSE_IMAP].includes(f))).toEqual([]);   // COMPOSE_IMAP: sending an IMAP draft, behind the compose route (tested below)
  });
  it('nodemailer sendMail, the Graph sendMail call and IMAP APPEND live in the send door only', () => {
    expect(where(/\.sendMail\(/)).toEqual(['packages/mail/src/send-door.ts', SYSTEM_MAILER]);   // the system sender (round 7.2) is its own file: account mail only, see the tests below
    expect(where(/\/me\/sendMail/)).toEqual(['packages/mail/src/send-door.ts']);
    expect(where(/mayAppend:\s*true/)).toEqual([COMPOSE_IMAP, 'packages/mail/src/send-door.ts'].sort());   // the compose door saves IMAP drafts (APPEND with \Draft)
    expect(where(/\.appendTo\(/)).toEqual([COMPOSE_IMAP, 'packages/mail/src/send-door.ts'].sort());
  });
  it("'@spot/mail/send' is imported only by the Send route and the door builder next to it", () => {
    expect(where(/from\s+['"]@spot\/mail\/send['"]/).filter((f) => f !== SEND_ROUTE && f !== SEND_DOORS)).toEqual([]);
  });
  it('the web app, the scripts and the e2e folder cannot reach the mail package at all', () => {
    for (const f of files.map(rel).filter((f) => /^(apps\/web|tools\/scripts|e2e)\//.test(f))) {
      expect(/@spot\/mail|packages\/mail/.test(text.get(path.join(root, f))!), f).toBe(false);
    }
  });
  it('the worker reads mail (sync) but can never reach the send door, and calls no send function', () => {
    for (const f of files.map(rel).filter((f) => /^apps\/worker\//.test(f))) {
      const t = text.get(path.join(root, f))!;
      expect(/@spot\/mail\/send|send-door|\.sendRaw\(|\.sendMail\(|nodemailer/.test(t), f).toBe(false);
    }
  });
  it('no file but the send door imports nodemailer', () => {
    expect(where(/from\s+['"]nodemailer['"]/).filter((f) => !/^packages\/mail\/src\/(send-door|smtp|system-mailer)\.ts$/.test(f))).toEqual([]);
  });
  it('no draft is ever inserted with a sent status (the Send route marks it, nothing else)', () => {
    const bad = where(/INSERT INTO rfq_message[^;]*'(sent|sending)'/s);
    expect(bad).toEqual([]);
  });
  it('nothing in packages/quoting calls a send door (it holds the hash, the claim and the records; the Send route holds the one call)', () => {
    for (const f of files.map(rel).filter((f) => f.startsWith('packages/quoting/'))) {
      expect(/\.sendRaw\(|\.sendMail\(|@spot\/mail\/send|send-door|nodemailer|createTransport\(/.test(text.get(path.join(root, f))!), f).toBe(false);
    }
  });
  it('the Send route is the only file that opens a send door and the only caller of the mail door classes', () => {
    expect(where(/\bnew (ImapSender|OutlookSender)\(/).filter((f) => f !== 'apps/api/src/modules/send/doors.ts' && f !== COMPOSE_IMAP)).toEqual([]);
    expect(where(/from\s+['"][^'"]*modules\/send\/doors\.ts['"]|from\s+['"]\.\/doors\.ts['"]/).filter((f) => !/^apps\/api\/src\/modules\/(send|quotation)\//.test(f) && f !== 'apps/api/src/app.module.ts')).toEqual([]);
  });
  it('the folders of the assistant (Aqeel), the assistant channels and WhatsApp get no import path to the send code', () => {
    const FOLDERS = ['assistant', 'aqeel', 'whatsapp'];
    const inFolder = (f: string) => f.split('/').some((seg) => FOLDERS.includes(seg.toLowerCase()));
    for (const f of files.map(rel).filter(inFolder)) {
      expect(/modules\/send\/|@spot\/quoting\/send|@spot\/mail\/send|send\.controller|\.sendRaw\(/.test(text.get(path.join(root, f))!), f).toBe(false);
    }
  });
  // AQEEL.md F4: the assistant only builds cards. A person's click calls the normal route.
  const assistant = () => files.map(rel).filter((f) => f.split('/').some((seg) => ['aqeel', 'whatsapp'].includes(seg.toLowerCase())));
  it('Aqeel imports no act and no send: no claim, pass-on, extend, outcome, choose, quotation or send function, and no mail transport', () => {
    expect(assistant().length).toBeGreaterThan(8);
    const ACTS = ['claimRfq', 'passOnRfq', 'reassignRfq', 'extendSourcing', 'closeSourcing', 'startSourcing', 'recordOutcome', 'cancelRfq', 'reopenRfq', 'pauseRfq', 'chooseOption', 'draftQuotation', 'reviseQuotation', 'prepareSend', 'recordSent', 'reopenFailed', 'markSentByPerson', 'releaseToDraft'];
    for (const f of assistant()) {
      const t = text.get(path.join(root, f))!;
      const imported = [...t.matchAll(/(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from/g)].flatMap((m) => m[1]!.split(',').map((x) => x.trim().split(/\s+/)[0]));
      expect(imported.filter((x) => ACTS.includes(x!)), f).toEqual([]);
      expect(/\.sendMail\(|createTransport\(|send-door|import\(\s*['"]/.test(t), f).toBe(false);
    }
  });
  it('a card can name only the routes the normal pages call', async () => {
    const { CARD_ROUTES } = await import('../../../packages/aqeel/src/service/cards.ts');
    expect(Object.fromEntries(Object.entries(CARD_ROUTES).map(([k, v]) => [k, `${v.method} ${v.path}`]))).toEqual({
      send: 'POST /rfqs/:id/messages/:mid/send', claim: 'POST /rfqs/:id/claim', pass_on: 'POST /rfqs/:id/pass-on', extend: 'POST /rfqs/:id/sourcing/extend', outcome: 'POST /rfqs/:id/outcome', create_rfq: 'POST /rfqs', change_choice: 'POST /me/choices/change',
    });
  });
  it('the draft view Aqeel reads (and what it imports) writes nothing', () => {
    for (const f of ['view.ts', 'hash.ts', 'lines.ts', 'stuck.ts']) expect(/INSERT |UPDATE |DELETE /.test(text.get(path.join(root, 'packages/quoting/src/send', f))!), f).toBe(false);
  });
  // decision 53 (the revised quotation): nothing is sent or REPLACED by itself. A quotation becomes 'sent' only where the Send route's records are written (and an undone outcome puts the standing one back); an earlier
  // version is marked replaced only there, in the same step; amending, comparing, choosing and making the new version only draft.
  it('a quotation is marked sent, and an earlier version marked replaced, only by the Send records (prepare.ts); the revision-opening code sends and replaces nothing', () => {
    expect(where(/UPDATE customer_quote SET status = 'sent'/)).toEqual(['packages/outcome/src/service/outcome.ts', 'packages/quoting/src/send/prepare.ts']);
    expect(where(/replaced_by_version\s*=\s*\$/)).toEqual(['packages/quoting/src/send/prepare.ts']);
    expect(text.get(path.join(root, 'packages/quoting/src/send/prepare.ts'))!.match(/markQuotationSent\(/g)!.length).toBe(4);   // its definition and the three records that end a send (recordSent, recordSentWhatsApp: round 4.3, markSentByPerson)
    for (const f of ['packages/kernel/src/revision.ts', 'packages/answers/src/service/amend.ts', 'packages/quoting/src/service/compare.ts', 'packages/quoting/src/quotation/service.ts']) {
      const t = text.get(path.join(root, f))!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(/UPDATE customer_quote SET\s+status\s*=\s*'sent'|replaced_by_version\s*=\s*\$|'message\.sent'|recordSent|markSentByPerson/.test(t), f).toBe(false);
    }
  });
  it('Aqeel SQL never marks a message sent or sending', () => {
    for (const f of assistant()) expect(/status\s*=\s*'(sent|sending)'\s*,|SET[^;`]*status\s*=\s*'(sent|sending)'/.test(text.get(path.join(root, f))!), f).toBe(false);
  });
  it('nothing in the repo writes outbound mail outside packages/mail', () => {
    const smtpUsers = where(/createTransport\(/);
    expect(smtpUsers.filter((f) => !f.startsWith('packages/mail/src/'))).toEqual([]);
  });
});

// Round 11: the same proof, package by package and app by app (Aqeel and the worker included), and for every scheduled job.
const DIRS = ['packages', 'apps'].flatMap((top) => fs.readdirSync(path.join(root, top), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `${top}/${e.name}`));
const SEND_CALL = /\.sendRaw\(|\.sendMail\(|createTransport\(|\/me\/sendMail|\/messages\/send['"`]|from\s+['"]@spot\/mail\/send['"]|from\s+['"]nodemailer['"]/;
/** The only files that may hold a send primitive: the door and its SMTP transport and Gmail client (definitions), the door builder (the fake door's definition) and THE Send route (the one call). */
const MAY_HOLD_SEND = new Set(['packages/mail/src/send-door.ts', 'packages/mail/src/smtp.ts', 'packages/mail/src/google.ts', SEND_DOORS, SEND_ROUTE, COMPOSE_IMAP, SYSTEM_MAILER]);   // SYSTEM_MAILER: MARSA's own account mail (round 7.2), proven separate at the end of this file

describe('nothing sends without a person: every package and app, every scheduled job', () => {
  it('the sweep sees every package and app, Aqeel and the worker included', () => {
    for (const d of ['packages/aqeel', 'packages/sourcing', 'packages/quoting', 'packages/intake', 'packages/outcome', 'packages/answers', 'packages/signals', 'packages/mail', 'apps/api', 'apps/worker', 'apps/web']) expect(DIRS, d).toContain(d);
  });
  for (const dir of DIRS) {
    it(`${dir}: no send call, mail transport or send-door import outside the Send route and the door itself`, () => {
      const mine = files.map(rel).filter((f) => f.startsWith(`${dir}/`));
      expect(mine.length, dir).toBeGreaterThan(0);
      expect(mine.filter((f) => SEND_CALL.test(text.get(path.join(root, f))!) && !MAY_HOLD_SEND.has(f))).toEqual([]);
    });
  }
  it('in the door files themselves, .sendRaw( is CALLED only by the Send route (the others define it)', () => {
    for (const f of [...MAY_HOLD_SEND].filter((f) => f !== SEND_ROUTE && f !== COMPOSE_IMAP)) {
      const calls = [...text.get(path.join(root, f))!.matchAll(/(?<!async )\b[\w.]*\.sendRaw\(/g)];
      expect(calls.map((m) => m[0]), f).toEqual([]);
    }
  });

  const workerMain = text.get(path.join(root, 'apps/worker/src/main.ts'))!;
  it('the worker schedules exactly the known jobs, and none of them is a send', () => {
    const jobs = [...workerMain.matchAll(/every\('([\w-]+)'/g)].map((m) => m[1]);
    expect(jobs).toEqual(['poll', 'chase', 'unclaimed', 'sweep', 'aftersales', 'aqeel-purge', 'learning-idle', 'duplicates', 'lcl-digest', 'handover-files', 'whatsapp', 'wa-purge', 'staff-updates', 'access-reminders']);   // round 7.1: 'access-reminders' writes bell notices and reminder rows only (packages/access/src/access-reminders.ts), no mail, no send. Round 4.4: 'staff-updates' copies alerts to a linked person's OWN number on the staff line (the staff door only; never mail, never a customer: tested below)   // round 4.3: 'whatsapp' sorts the chats the webhook saved (no send); 'wa-purge' deletes text past its days (decision 33)   // duplicates: the daily full recompute of the possible-duplicate marks; learning-idle: the daily pass that demotes an entry nobody used for 180 days (no mail is read); handover-files: the hourly sweep of hand-over PDFs no draft keeps (decision 66, owner 3.3; nothing is sent)
    for (const j of jobs) expect(workerMain, j).toMatch(new RegExp(`job\\.name === '${j}'`));
    expect(jobs.filter((j) => /send|mail-out|outbox|deliver/i.test(j!))).toEqual([]);
  });
  it('no scheduler, timer loop or queue worker exists on the server outside the worker main file (the web pages only poll the API for reading)', () => {
    expect(where(/\bsetInterval\(|upsertJobScheduler\(|new Worker\(|new Queue\(|node-cron|\brepeat:\s*\{/).filter((f) => !f.startsWith('apps/web/'))).toEqual(['apps/worker/src/main.ts']);
  });

  /** Every file the worker can load (imports followed through @spot/<package>[/sub] exports and relative paths). */
  const closure = (() => {
    const exportsOf = new Map<string, Record<string, string>>();
    const resolve = (from: string, spec: string): string | null => {
      if (spec.startsWith('.')) { const p = path.resolve(path.dirname(from), spec); return fs.existsSync(p) ? p : null; }
      const m = spec.match(/^@spot\/([\w-]+)(\/.*)?$/);
      if (!m) return null;
      const pkg = path.join(root, 'packages', m[1]!);
      if (!exportsOf.has(pkg)) { const j = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')); exportsOf.set(pkg, typeof j.exports === 'string' ? { '.': j.exports } : j.exports ?? { '.': j.main }); }
      const target = exportsOf.get(pkg)![m[2] ? `.${m[2]}` : '.'];
      return target ? path.join(pkg, target) : null;
    };
    const seen = new Set<string>();
    const todo = [path.join(root, 'apps/worker/src/main.ts')];
    while (todo.length) {
      const f = todo.pop()!;
      if (seen.has(f) || !/\.(ts|tsx|mjs)$/.test(f)) continue;
      seen.add(f);
      const t = text.get(f) ?? fs.readFileSync(f, 'utf8');
      for (const m of t.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) { const r = resolve(f, (m[1] ?? m[2])!); if (r) todo.push(r); }
    }
    return [...seen].map(rel).sort();
  })();
  it('every module a scheduled job can load (Aqeel, outcome, sourcing, intake, mail reading ...) reaches no send door and calls no send function', () => {
    for (const must of ['apps/worker/src/intake.ts', 'packages/sourcing/src/service/chase.ts', 'packages/outcome/src/service/aftersales.ts', 'packages/aqeel/src/service/index.ts', 'packages/mail/src/sync/readers.ts']) expect(closure, must).toContain(must);
    expect(closure.filter((f) => f === SEND_ROUTE || f === SEND_DOORS || f === 'packages/mail/src/send-door.ts')).toEqual([]);
    // step 3c: nothing of the compose door, and not the compose routes, can be loaded by a scheduled job (only the pure helpers the package index exports: the footer point, the Cc rule, the address maths)
    expect(closure.filter((f) => (f.startsWith(COMPOSE_DIR) && !COMPOSE_PURE.has(f)) || f === COMPOSE_ROUTE)).toEqual([]);
    // smtp.ts is loaded (the mailbox sign-in check verifies a transport); it never sends, and nothing else in reach builds a transport
    // The one exception is the SYSTEM sender (round 7.2): the worker loads it to email the access-end reminder (one plain sentence and a date to a company's Owner and Admin). It is account mail, not RFQ or quotation mail;
    // it has no way to a mailbox or an attachment, and the worker reaches it only through deliverAccessReminderEmails (the last test of this file).
    for (const f of closure.filter((f) => f !== SYSTEM_MAILER)) expect(/\.sendRaw\(|\.sendMail\(|from\s+['"]@spot\/mail\/send['"]|from\s+['"][^'"]*modules\/send\//.test(text.get(path.join(root, f)) ?? ''), f).toBe(false);
    expect(closure.filter((f) => f !== SYSTEM_MAILER && /createTransport\(/.test(text.get(path.join(root, f)) ?? ''))).toEqual(closure.includes('packages/mail/src/smtp.ts') ? ['packages/mail/src/smtp.ts'] : []);
  });

  // Round 4.3: the WhatsApp customer line's worker passes (sorting the saved chats, the purge) are in reach; the WhatsApp door, the chat reply route and the webhook are not
  it('the worker reaches the WhatsApp sorter and the purge, never the WhatsApp door', () => {
    expect(closure).toContain('packages/intake/src/whatsapp/process.ts');
    expect(closure).toContain('packages/intake/src/whatsapp/purge.ts');
    expect(closure.filter((f) => ['apps/api/src/modules/send/wa-door.ts', 'apps/api/src/modules/inbox/chats.controller.ts', 'apps/api/src/modules/whatsapp/webhook.controller.ts'].includes(f))).toEqual([]);
  });

  // Round 1.5 (decisions 48 and 50): the colleague question is a DRAFT a person sends through the Send route; the weekly LCL digest is a text the worker writes and a person opens as a draft in their own mailbox.
  it('the weekly digest job is in reach of the worker, and neither it nor anything it loads reaches a send door, a compose door or a mailbox', () => {
    expect(closure).toContain('packages/outcome/src/service/lcl-digest.ts');
    const t = text.get(path.join(root, 'packages/outcome/src/service/lcl-digest.ts'))!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(SEND_CALL.test(t) || /@spot\/mail|compose|rfq_message|(?:FROM|INTO|UPDATE)\s+mailbox/i.test(t)).toBe(false);
    expect(workerMain).toMatch(/job\.name === 'lcl-digest'\) await lclDigestAll\(db, new Date\(\)\)/);
  });
  it('a question to a colleague is written only as a DRAFT, by one writer, and no code but the send records ever marks it sent', () => {
    const writers = where(/INSERT INTO rfq_message[^;`]*'colleague_question'/s);
    expect(writers).toEqual(['packages/intake/src/service/colleague.ts']);
    const t = text.get(path.join(root, 'packages/intake/src/service/colleague.ts'))!;
    expect(/'colleague_question', 'draft'/.test(t)).toBe(true);
    expect(SEND_CALL.test(t) || /UPDATE\s+rfq_message\s+SET[^;`]*status/i.test(t)).toBe(false);
    // the colleague code is in the worker's reach only through the intake (it reads and writes rows; it holds no send code, and the closure test above proves no send door is loaded)
    expect(workerMain).not.toMatch(/colleague/i);
  });
  it('the Send route checks a colleague question like every message, and the inside rule runs again there', () => {
    const p = text.get(path.join(root, 'packages/quoting/src/send/prepare.ts'))!;
    expect(p).toMatch(/m\.kind === 'colleague_question'[\s\S]{0,400}mustBeInside\(tx, \[\.\.\.to, \.\.\.cc\]\)/);
    // the partner "no customer" rule is for partner kinds only: a colleague mail MAY name the customer (isPartnerKind does not list the kind)
    expect(text.get(path.join(root, 'packages/quoting/src/quotation/templates.ts'))!).not.toMatch(/PARTNER_KINDS[^;]*colleague/);
    // every check of the route is still before the claim: hash, footer, signature, sanctions, mailbox, cap
    for (const must of ['changed', 'footerChanged', 'addSignatureForSend', 'sanctionsGuard', 'pickMailbox', 'hourly_cap']) expect(p, must).toContain(must);
  });
  it('the colleague routes and the digest routes can neither send nor reach a mail door', () => {
    for (const f of ['apps/api/src/modules/colleague/colleague.controller.ts', 'apps/api/src/modules/choices/lcl-digest.controller.ts', 'packages/intake/src/service/colleague.ts']) {
      expect(SEND_CALL.test(text.get(path.join(root, f))!), f).toBe(false);
      expect(/@spot\/mail|send-door|modules\/send\//.test(text.get(path.join(root, f))!), f).toBe(false);
    }
  });

  it('drafts only: nothing but the send records (packages/quoting/src/send/prepare.ts) marks a message sent or sending', () => {
    const re = /UPDATE\s+rfq_message\s+SET\s+(?:(?!\bWHERE\b)[^;`])*?\bstatus\s*=\s*'(sent|sending)'/;
    expect(where(re)).toEqual(['packages/quoting/src/send/prepare.ts']);
    expect(where(/INSERT INTO rfq_message[^;]*'(sent|sending)'/s)).toEqual([]);
  });
  it('a quotation is marked sent only by the send records; the outcome reopen may only restore one that was sent before (sent_at IS NOT NULL)', () => {
    const re = /UPDATE\s+customer_quote\s+SET\s+(?:(?!\bWHERE\b)[^;`])*?\bstatus\s*=\s*'sent'[^;`]*/g;
    expect(where(new RegExp(re.source))).toEqual(['packages/outcome/src/service/outcome.ts', 'packages/quoting/src/send/prepare.ts']);
    for (const m of text.get(path.join(root, 'packages/outcome/src/service/outcome.ts'))!.matchAll(re)) expect(m[0]).toMatch(/sent_at IS NOT NULL/);
  });
});

// Roles round 2: the approval engine (packages/quoting/src/approval). Approval is a person's decision on the RFQ page; it never sends, and Aqeel can neither ask for it nor decide it.
describe('approvals send nothing and Aqeel never approves', () => {
  const inApproval = files.map(rel).filter((f) => f.startsWith('packages/quoting/src/approval/'));
  const assistant = () => files.map(rel).filter((f) => f.split('/').some((seg) => ['aqeel', 'whatsapp'].includes(seg.toLowerCase())));
  const APPROVAL_CALLS = ['decideApproval', 'ensureApprovals', 'requestApproval', 'reconcileApprovals', 'cancelForQuotation', 'approvalState', 'approvalContext', 'needsOf', 'draftApproval'];
  it('the approval module exists and holds no send call, no mail import and no write to a message\'s sent state', () => {
    expect(inApproval.length).toBeGreaterThanOrEqual(5);
    for (const f of inApproval) {
      const t = text.get(path.join(root, f))!;
      expect(SEND_CALL.test(t) || /@spot\/mail|send-door|\.\.\/send\/|rfq_message/.test(t), f).toBe(false);
    }
  });
  it('the files that only read (hash, context, state) write nothing', () => {
    for (const f of ['hash.ts', 'context.ts', 'state.ts']) expect(/INSERT |UPDATE |DELETE /.test(text.get(path.join(root, 'packages/quoting/src/approval', f))!), f).toBe(false);
  });
  it('no file under Aqeel (or WhatsApp) imports the approval module or names an approval function', () => {
    expect(assistant().length).toBeGreaterThan(8);
    for (const f of assistant()) {
      const t = text.get(path.join(root, f))!;
      expect(/approval\/|@spot\/quoting\/approval|approval_request|\/approvals/.test(t), `${f} reaches the approval module, its table or its route`).toBe(false);
      for (const name of APPROVAL_CALLS) expect(new RegExp(`\\b${name}\\b`).test(t), `${f} names ${name}`).toBe(false);
    }
  });
  it('Aqeel\'s catalogue of tools and cards has nothing to do with approving', async () => {
    const { CARD_ROUTES } = await import('../../../packages/aqeel/src/service/cards.ts');
    expect(Object.values(CARD_ROUTES).filter((r) => /approv/i.test(r.path))).toEqual([]);
    const catalogue = text.get(path.join(root, 'packages/aqeel/src/catalogue.ts')) ?? '';
    expect(/approv/i.test(catalogue)).toBe(false);
  });
  it('the approval module is reached only from the places that need it, and no assistant or worker file is among them', () => {
    const users = where(/from\s+['"]@spot\/quoting\/approval['"]/).sort();
    // the booking service (round 2.3) asks the manager to skip the protection document through the engine's requestApproval; it decides nothing
    expect(users).toEqual([
      'apps/api/src/modules/approvals/approvals.controller.ts', 'apps/api/src/modules/quotation/quotation.controller.ts', 'apps/api/src/modules/rfqs/rfqs.controller.ts', 'apps/api/src/modules/settings/settings.controller.ts', 'apps/api/src/modules/team/team.controller.ts',
    ].concat(['packages/outcome/src/service/booking.ts']).sort());
    // inside the package: the quotation service and the send guard use it; nothing else
    const inner = where(/from\s+['"]\.\.\/approval\/[\w-]+(\.ts)?['"]/).sort();
    expect(inner).toEqual(['packages/quoting/src/quotation/service.ts', 'packages/quoting/src/send/prepare.ts', 'packages/quoting/src/send/view.ts']);
  });
  // ROUND 4.4, THE ONE NARROW CHANGE (the owner's order: "A Manager gets approval requests. Approve and decline by button only where the Owner already allows money figures on WhatsApp"; WHATSAPP-RECONCILE C5, F3):
  // a Manager's Approve or Decline pressed on the STAFF LINE calls the approvals route's OWN handlers (approve, decline), as the Manager, from ONE file: the staff line's press runner. decideApproval itself is still
  // called by the approvals controller alone (the test below is unchanged), so every check of the web app runs. The press runner is not under an aqeel or whatsapp folder, and no planner file can reach it.
  const PRESS_RUNNER = 'apps/api/src/modules/staff-line/press-runner.ts';
  it('the staff line\'s press runner is the ONLY caller of the approvals route\'s approve and decline outside that route, and only where the Owner allows prices on WhatsApp', () => {
    expect(where(/\bApprovalsController\b/).sort()).toEqual(['apps/api/src/app.module.ts', 'apps/api/src/common/rate-limit.guard.ts', 'apps/api/src/modules/approvals/approvals.controller.ts', PRESS_RUNNER].sort());   // the rate limits name its handlers
    expect(where(/\.(approve|decline)\(/).filter((f) => f.startsWith('apps/api/src/') && f !== 'apps/api/src/modules/approvals/approvals.controller.ts')).toEqual([PRESS_RUNNER]);
    const runner = text.get(path.join(root, PRESS_RUNNER))!;
    expect(runner.indexOf('whatsapp_prices_enabled')).toBeGreaterThan(-1);
    expect(runner.indexOf("if (!r.prices) return")).toBeLessThan(runner.indexOf('c.approve('));
    expect(runner).not.toMatch(/decideApproval|@spot\/quoting\/approval/);
    expect(PRESS_RUNNER.split('/').some((seg) => ['aqeel', 'whatsapp'].includes(seg))).toBe(false);
  });
  it('the planner can never reach the approval press: nothing under packages/aqeel (the catalogue, the planner, the tools, the cards) imports the staff line, its press runner or the approvals route', () => {
    for (const f of files.map(rel).filter((x) => x.startsWith('packages/aqeel/'))) {
      expect(/staff-line|press-runner|ApprovalsController|modules\/approvals|@spot\/intake\/staffline/.test(text.get(path.join(root, f))!), f).toBe(false);
    }
    // the press runner itself is loaded only by the staff line's service (which the WhatsApp webhook calls after it recorded the tap)
    expect(where(/from\s+['"][^'"]*press-runner(\.ts)?['"]/)).toEqual(['apps/api/src/modules/staff-line/staff-line.service.ts']);
  });
  it('only the approvals route decides: decideApproval is called by that controller and nowhere else', () => {
    expect(where(/\bdecideApproval\(/).sort()).toEqual(['apps/api/src/modules/approvals/approvals.controller.ts', 'packages/quoting/src/approval/service.ts']);
    // the decision route checks the permission, refuses an Aqeel card, and never opens a send door
    const c = text.get(path.join(root, 'apps/api/src/modules/approvals/approvals.controller.ts'))!;
    expect(c).toMatch(/can\(req\.session, 'rfq\.approve'\)/);
    expect(c).toMatch(/CARD_HEADER/);
    expect(/modules\/send|prepareSend|recordSent|@spot\/mail/.test(c)).toBe(false);
  });
  it('the reminder pass only writes an alert and a timeline line: no approve, no decline, no send', () => {
    const u = text.get(path.join(root, 'packages/intake/src/service/unclaimed.ts'))!;
    const reminder = u.slice(u.indexOf('export async function remindApprovals('));
    expect(reminder).not.toMatch(/status\s*=\s*'(approved|declined)'|decideApproval|sendRaw|sendMail/);
  });
});


// ───────────────────────── Step 3c: composing ordinary mail (reply, reply all, forward, new mail, drafts, send) ─────────────────────────
describe('nothing composes or sends ordinary mail without a person (step 3c)', () => {
  const nonType = /import\s+(?!type\b)[^;]*?from\s+['"]@spot\/mail\/compose['"]/;
  const ctl = () => text.get(path.join(root, COMPOSE_ROUTE))!;
  it("'@spot/mail/compose' is imported (for values) only by the compose routes", () => {
    expect(where(nonType)).toEqual([COMPOSE_ROUTE]);
    expect(files.map(rel).filter((f) => /^(apps\/worker|packages\/intake|packages\/aqeel|packages\/quoting|packages\/sourcing|packages\/outcome|packages\/signals)\//.test(f) && /@spot\/mail\/compose|mail\/src\/compose\/(?!footer|cc|build)/.test(text.get(path.join(root, f))!))).toEqual([]);
  });
  it('the compose functions are called only inside the compose door and the compose routes', () => {
    const outside = (re: RegExp) => where(re).filter((f) => !f.startsWith(COMPOSE_DIR));
    expect(outside(/\.sendDraft\(/)).toEqual([COMPOSE_ROUTE]);
    expect(outside(/\.(addAttachment|removeAttachment)\(/)).toEqual([COMPOSE_ROUTE]);
    expect(outside(/\bwithComposePort\(/)).toEqual([]);   // the route reaches it through deps.compose?.withPort ?? withComposePort (a reference, not a call)
    expect(where(/\bcomposeClick\(/)).toEqual([COMPOSE_DIR + 'index.ts']);
    expect(where(/kind:\s*'compose_click'/).sort()).toEqual(['packages/mail/src/compose/index.ts', 'packages/mail/src/grant.ts'].sort());
    // the provider doors: the compose methods of the Graph and Gmail clients are called only by the compose door
    expect(where(/\.compose\(this\.grant|\.compose\(grant/)).toEqual([COMPOSE_DIR + 'graph.ts', COMPOSE_DIR + 'gmail.ts'].sort());
    expect(where(/composeUploadChunk\(/).sort()).toEqual([COMPOSE_DIR + 'graph.ts', 'packages/mail/src/microsoft.ts'].sort());
  });
  it('the draft calls of each provider live in one file each (Graph draft send, Gmail drafts.send, IMAP APPEND and delete)', () => {
    expect(where(/\/send`/).filter((f) => f.startsWith('packages/mail/src/'))).toEqual([COMPOSE_DIR + 'graph.ts']);
    expect(where(/drafts\/send/).filter((f) => f.startsWith('packages/mail/src/')).sort()).toEqual([COMPOSE_DIR + 'gmail.ts', 'packages/mail/src/google.ts'].sort());
    expect(where(/\.deleteOne\(/)).toEqual([COMPOSE_IMAP]);
    const imap = text.get(path.join(root, COMPOSE_IMAP))!;
    expect([...imap.matchAll(/\.sendRaw\(/g)]).toHaveLength(1);
    expect(imap.indexOf('.sendRaw(')).toBeGreaterThan(imap.indexOf('async sendDraft('));
  });
  it('every compose route that changes anything is a POST, PUT or DELETE (CSRF-checked, rate-limited), and Send is two POSTs only', () => {
    const t = ctl();
    const routes = [...t.matchAll(/@(Get|Post|Put|Delete)\('([^']*)'\)[^\n]*\n\s+(?:async )?(\w+)\(/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
    expect(routes.filter((r) => r.startsWith('Get'))).toEqual(["Get :mailboxId/drafts/:id getDraft"]);
    const sends = [...t.matchAll(/this\.sendNow\(/g)].length;
    expect(sends).toBe(2);   // the send route and the send-new route, nothing else
    expect(routes).toEqual(expect.arrayContaining(['Post :mailboxId/drafts/:id/send send', 'Post :mailboxId/send-new sendNew']));
    expect(t).not.toMatch(/setInterval|setTimeout|@Cron|Interval\(|Timeout\(/);
    // the rate limits cover every route that sends or writes a draft
    const limits = text.get(path.join(root, 'apps/api/src/common/rate-limit.guard.ts'))!;
    for (const h of ['reply', 'replyAll', 'forward', 'newDraft', 'saveDraft', 'deleteDraft', 'attach', 'detach', 'send', 'sendNew']) expect(limits, h).toContain(`'ComposeController.${h}'`);
  });
  it('decision 42: the plain route no longer refuses RFQ mail; it checks the mailbox may send and the recipients, works out the audit facts BEFORE it sends, and sends nothing without a person', () => {
    const t = ctl();
    const send = t.slice(t.indexOf('private async sendNow('));
    expect(t).not.toMatch(/refuseRfq\(/);
    expect(send.indexOf('this.rfqFacts(')).toBeGreaterThan(-1);
    expect(send.indexOf('this.rfqFacts(')).toBeLessThan(send.indexOf('p.sendDraft('));
    expect(send.indexOf('send_allowed')).toBeLessThan(send.indexOf('p.sendDraft('));
    expect(send.indexOf("'no_recipient'")).toBeLessThan(send.indexOf('p.sendDraft('));
  });
  it('the compose door holds no database access and keeps nothing of a mail', () => {
    for (const f of files.map(rel).filter((f) => f.startsWith(COMPOSE_DIR))) {
      const t = text.get(path.join(root, f))!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(/\bINSERT\s+INTO|\bUPDATE\s+\w+\s+SET|\bDELETE\s+FROM|writeFile|appendFile|createWriteStream|localStorage/i.test(t), f).toBe(false);
    }
  });
  it('the RFQ draft maker writes only a draft (never sent or sending) and sends nothing', () => {
    const t = text.get(path.join(root, 'packages/intake/src/inbox/compose.ts'))!;
    expect(/'(sent|sending)'|\.sendRaw\(|@spot\/mail\/(send|compose)/.test(t.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    expect(t).toMatch(/VALUES \(app_current_tenant\(\), \$1, \$2, 'draft'/);
  });
});

// AFTER WON (round 2.3): the protection document message and the booking confirmation are DRAFTS made by a person's click and sent by a person through the Send route. Same shape of proof as above.
describe('After Won sends nothing by itself', () => {
  const BOOKING = ['packages/outcome/src/service/booking.ts', 'packages/outcome/src/service/handover.ts', 'packages/kernel/src/booking-state.ts', 'packages/kernel/src/passed-on.ts', 'apps/api/src/modules/booking/booking.controller.ts', 'apps/api/src/modules/booking/protection-document.controller.ts'];
  it('the booking code has no import path to the send door, the mail package or the Send route, and calls no send', () => {
    for (const f of BOOKING) {
      const t = (text.get(path.join(root, f)) ?? '').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(t.length, f).toBeGreaterThan(0);
      expect(/@spot\/mail|modules\/send|prepareSend|recordSent\(|sendRaw|openDoor|buildRfc822|nodemailer/.test(t), f).toBe(false);
    }
  });
  it('every message the booking code writes is a DRAFT: no INSERT names a status, so the database default (draft) is the only one', () => {
    const t = text.get(path.join(root, 'packages/outcome/src/service/booking.ts'))!;
    const inserts = [...t.matchAll(/INSERT INTO rfq_message[^`]*`/g)].map((m) => m[0]);
    expect(inserts).toHaveLength(2);   // the protection message and the booking confirmation
    for (const i of inserts) expect(/status|'sent'|'sending'/.test(i.split('VALUES')[0]!), i.slice(0, 120)).toBe(false);
    expect(/status = 'sent'|status = 'sending'/.test(t.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/WHERE[^`]*status IN \('draft', 'failed'\)/g, ''))).toBe(false);
  });
  it('the only callers of the booking confirmation hook are the Send route (after recordSent, in its transaction) and its "it went" route; the worker and Aqeel never call it', () => {
    expect(where(/\bonMessageSent\(/).filter((f) => !f.startsWith('packages/outcome/'))).toEqual([SEND_ROUTE]);
    expect(where(/\b(answerProtection|draftBooking|markBookingSentByHand|markReplyRead)\(/).filter((f) => !f.startsWith('packages/outcome/') && !f.startsWith('apps/api/src/modules/booking/'))).toEqual([]);
  });
});


// ───────────────────────── Round 4.3: the WhatsApp customer line (decisions 5, 67 to 69): a person writes every reply; the quotation goes through the ONE Send route ─────────────────────────
describe('nothing goes on WhatsApp without a person (round 4.3)', () => {
  const WA_DOOR = 'apps/api/src/modules/send/wa-door.ts';
  const CHATS_ROUTE = 'apps/api/src/modules/inbox/chats.controller.ts';
  const WEBHOOK = 'apps/api/src/modules/whatsapp/webhook.controller.ts';
  it('the WhatsApp door is opened only by the one Send route and the chat reply route', () => {
    expect(where(/\bwaDoor\(/).filter((f) => f !== WA_DOOR)).toEqual([CHATS_ROUTE, SEND_ROUTE].sort());
    expect(where(/from\s+['"][^'"]*wa-door(\.ts)?['"]/)).toEqual([CHATS_ROUTE, SEND_ROUTE].sort());   // round 4.5: the browser stack's memory outbox is gone (the Meta stand-in replaced it)
    // Meta's address is written in ONE place (round 4.5: graphBase, which the stand-in replaces outside production only); who calls Meta: the two doors (send), the file download and "Sync with Meta" (GET only)
    expect(where(/graph\.facebook\.com/)).toEqual(['packages/intake/src/whatsapp/transport.ts']);
    expect(where(/\bgraphBase\(/).sort()).toEqual(['packages/intake/src/staffline/graph.ts', 'packages/intake/src/whatsapp/account.ts', 'packages/intake/src/whatsapp/media.ts', 'packages/intake/src/whatsapp/transport.ts', WA_DOOR].sort());
    for (const f of ['packages/intake/src/whatsapp/media.ts', 'packages/intake/src/whatsapp/account.ts']) {
      const t = text.get(path.join(root, f))!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(/method:\s*['"](POST|PUT|PATCH|DELETE)['"]|\/messages['"`]|\/media['"`]/.test(t), f).toBe(false);
    }
    // the stand-in's address is taken only outside production (and the token goes only to Meta's own file hosts there)
    expect(text.get(path.join(root, 'packages/intake/src/whatsapp/transport.ts'))!).toMatch(/env\.NODE_ENV !== 'production' && env\.WA_GRAPH_BASE/);
  });
  it('an outgoing WhatsApp row is written only after a person\'s press: by the Send records and the chat reply route, never by the webhook, the sorter or the worker', () => {
    expect(where(/\brecordOutgoing\(/).sort()).toEqual(['packages/intake/src/whatsapp/outgoing.ts', 'packages/quoting/src/send/prepare.ts'].sort());
    expect(where(/\bclaimOutgoing\(/).sort()).toEqual([CHATS_ROUTE, 'packages/intake/src/whatsapp/outgoing.ts'].sort());   // a person's own reply, claimed in the checked transaction
    expect(where(/\bsettleOutgoing\(/)).toEqual([CHATS_ROUTE]);   // and settled by that route alone
    expect(where(/INSERT INTO wa_message/).sort()).toEqual(['packages/intake/src/whatsapp/outgoing.ts', 'packages/intake/src/whatsapp/store.ts'].sort());
    expect(text.get(path.join(root, 'packages/intake/src/whatsapp/store.ts'))!).toMatch(/VALUES \(\$1, app_current_tenant\(\), \$2, 'in'/);   // the webhook's rows are incoming only
    for (const f of [WEBHOOK, ...files.map(rel).filter((f) => f.startsWith('apps/worker/') || f.startsWith('packages/intake/src/whatsapp/'))]) {
      const t = text.get(path.join(root, f))!;
      expect(/wa-door|waDoor\(|modules\/send\/|@spot\/quoting\/send|recordSentWhatsApp|\.send\(\s*access/.test(t), f).toBe(false);
    }
  });
  it('nothing is put in front of the customer that no person sent: no read receipt, no typing indicator, no auto-reply', () => {
    // Meta's read receipt is a POST with status 'read' and a message id; the typing indicator rides on it. No WhatsApp file builds either.
    const waFiles = files.map(rel).filter((f) => f.startsWith('packages/intake/src/whatsapp/') || f.startsWith('apps/api/src/modules/whatsapp/') || [WA_DOOR, CHATS_ROUTE, SEND_ROUTE].includes(f));
    expect(waFiles.length).toBeGreaterThan(10);
    for (const f of waFiles) expect(/typing_indicator|messaging_product[^}]{0,80}status|status:\s*['"]read['"]\s*,\s*message_id/.test(text.get(path.join(root, f))!), f).toBe(false);
  });
});


// ───────────────────────── Round 4.4: the WhatsApp STAFF LINE (decision 67): a linked coordinator's or Manager's OWN number; never a customer, never mail, never Send ─────────────────────────
/** Every file the worker can load (a copy for the staff line's block) (imports followed through @spot/<package>[/sub] exports and relative paths). */
function workerClosure(): string[] {
    const exportsOf = new Map<string, Record<string, string>>();
    const resolve = (from: string, spec: string): string | null => {
      if (spec.startsWith('.')) { const p = path.resolve(path.dirname(from), spec); return fs.existsSync(p) ? p : null; }
      const m = spec.match(/^@spot\/([\w-]+)(\/.*)?$/);
      if (!m) return null;
      const pkg = path.join(root, 'packages', m[1]!);
      if (!exportsOf.has(pkg)) { const j = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')); exportsOf.set(pkg, typeof j.exports === 'string' ? { '.': j.exports } : j.exports ?? { '.': j.main }); }
      const target = exportsOf.get(pkg)![m[2] ? `.${m[2]}` : '.'];
      return target ? path.join(pkg, target) : null;
    };
    const seen = new Set<string>();
    const todo = [path.join(root, 'apps/worker/src/main.ts')];
    while (todo.length) {
      const f = todo.pop()!;
      if (seen.has(f) || !/\.(ts|tsx|mjs)$/.test(f)) continue;
      seen.add(f);
      const t = text.get(f) ?? fs.readFileSync(f, 'utf8');
      for (const m of t.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) { const r = resolve(f, (m[1] ?? m[2])!); if (r) todo.push(r); }
    }
    return [...seen].map(rel).sort();
}
describe('the staff line writes only to a linked person, through its own door (round 4.4)', () => {
  const closure = workerClosure();
  const STAFF_DIR = 'packages/intake/src/staffline/';
  const STAFF_DOOR = STAFF_DIR + 'door.ts';
  const SERVICE = 'apps/api/src/modules/staff-line/staff-line.service.ts';
  const RUNNER = 'apps/api/src/modules/staff-line/press-runner.ts';
  const staffFiles = () => files.map(rel).filter((f) => f.startsWith(STAFF_DIR) || f.startsWith('apps/api/src/modules/staff-line/'));
  it('one door: the transport is called only inside the staff door; sendStaff is called only by the alert dispatcher and the staff line\'s answers', () => {
    expect(staffFiles().length).toBeGreaterThan(8);
    for (const f of staffFiles()) if (f !== STAFF_DOOR && f !== STAFF_DIR + 'graph.ts') expect(/\.send\(\s*\{\s*phoneNumberId|transport\.send\(/.test(text.get(path.join(root, f))!), f).toBe(false);
    expect(where(/\bsendStaff\(/).sort()).toEqual([STAFF_DIR + 'dispatch.ts', STAFF_DOOR, SERVICE].sort());
  });
  it('the staff door writes only to whatsapp_identity numbers (never wa_party), only on the staff line, and only staff templates', () => {
    const door = text.get(path.join(root, STAFF_DOOR))!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(door).not.toMatch(/wa_party|CUSTOMER_TEMPLATES|isCustomerTemplate/);
    expect(door).toMatch(/identityOfUser\(/);
    expect(door).toMatch(/isStaffTemplate\(/);
    expect(door).toMatch(/staffParams\(/);
    expect(text.get(path.join(root, STAFF_DIR + 'identity.ts'))!).toMatch(/purpose = 'staff'/);
  });
  it('the two lines stay apart: the customer line never imports the staff line; the staff line imports only the shared keys, signature, payload reader and message shape of the customer folder', () => {
    for (const f of files.map(rel).filter((x) => x.startsWith('packages/intake/src/whatsapp/') || ['apps/api/src/modules/send/wa-door.ts', 'apps/api/src/modules/inbox/chats.controller.ts', SEND_ROUTE].includes(x))) {
      expect(/staffline|staff-line|sendStaff/.test(text.get(path.join(root, f))!), f).toBe(false);
    }
    for (const f of staffFiles()) {
      const t = text.get(path.join(root, f))!;
      for (const m of t.matchAll(/from\s+['"]\.\.\/whatsapp\/([\w-]+)\.ts['"]/g)) expect(['keys', 'payload', 'transport', 'signature'], `${f} imports whatsapp/${m[1]}`).toContain(m[1]);
      expect(/wa-door|waDoor\(|modules\/send\/|@spot\/quoting\/send|@spot\/mail\/send|recordOutgoing|claimOutgoing|INSERT INTO (wa_message|rfq_message|alert)\b/.test(t), f).toBe(false);
    }
  });
  it('the staff line never sends a prepared mail: no Send card is run, and the press runner names no send route', () => {
    const runner = text.get(path.join(root, RUNNER))!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(runner).not.toMatch(/SendController|\/send['"`]|'send'\s*[,\]]/);
    expect(runner).toMatch(/WHATSAPP_CARD_ACTIONS: readonly CardAction\[\] = \['claim', 'pass_on', 'extend', 'outcome', 'create_rfq', 'change_choice'\]/);
    expect(text.get(path.join(root, SERVICE))!).toMatch(/if \(c\.action === 'send'\) return;/);
  });
  it('each press runs in its own "via" store, so a press never marks the other events of the same delivery (W3 4.4)', () => {
    const runner = text.get(path.join(root, RUNNER))!;
    expect(runner).toMatch(/return withVia\(\(\) => this\.cardIn\(/);
    expect(runner).toMatch(/return withVia\(\(\) => this\.approvalIn\(/);
    expect(runner.indexOf("markVia('aqeel')")).toBeGreaterThan(runner.indexOf('private async cardIn('));
  });
  it('the sanctions alert never goes to the staff line: its template is named only in the template list, and the dispatcher queues no sanctions kind', () => {
    expect(where(/spot_sanctions_review/)).toEqual([STAFF_DIR + 'templates.ts']);
    expect(text.get(path.join(root, STAFF_DIR + 'dispatch.ts'))!).toMatch(/NOT \(a\.kind = ANY\(\$4::text\[\]\)\)/);
  });
  it('the webhook only records: it saves the staff line\'s events and hands them to the staff line\'s answers; it holds no press, no door and no Aqeel call', () => {
    const w = text.get(path.join(root, 'apps/api/src/modules/whatsapp/webhook.controller.ts'))!;
    expect(w).toMatch(/saveStaffEvents\(/);
    expect(w).not.toMatch(/press-runner|PressRunner|sendStaff|staffTransport|@spot\/aqeel|claimCard|runDeferred/);
  });
  it('the worker reaches the staff door (the alert copies) but never the customer line\'s door, the mail door or the press runner', () => {
    expect(closure).toContain(STAFF_DOOR);
    expect(closure.filter((f) => ['apps/api/src/modules/send/wa-door.ts', RUNNER, SERVICE, SEND_ROUTE].includes(f))).toEqual([]);
  });
});

// Round 7.2: the system sender is account mail only. It can be reached by the files that make account mail (never by an RFQ, quotation, send, compose or inbox file), and it can reach nothing of a company.
describe('the system sender (MARSA\'s own account mail) cannot be used for RFQ or quotation mail', () => {
  const USERS = ['apps/api/src/main.ts', 'apps/worker/src/main.ts'];
  it('the worker reaches the system sender for ONE thing: the access-end reminder email (it calls nothing else of it)', () => {
    const w = text.get(path.join(root, 'apps/worker/src/main.ts'))!;
    expect([...w.matchAll(/systemMailer/g)].length).toBeGreaterThan(0);
    expect(w.match(/systemMailer\)\s*await\s+(\w+)\(/g)).toEqual(['systemMailer) await deliverAccessReminderEmails(']);
    expect(/systemMailer\.send|mailer\.send/.test(w)).toBe(false);
  });
  it("'@spot/mail/system' is imported only by the two start-up files (the API and the worker)", () => {
    expect(where(/from\s+['"]@spot\/mail\/system['"]/).sort()).toEqual(USERS);
  });
  it('the system sender imports no mailbox, send door, compose, inbox or company code, and holds no attachment or HTML', () => {
    const t = text.get(path.join(root, SYSTEM_MAILER))!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const imports = [...t.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['@spot/kernel', 'nodemailer']);
    expect(/attachments|html:|\braw:|sendRaw|ImapSender|OutlookSender|requireGrant|ApprovalGrant/.test(t)).toBe(false);
  });
  it('the Send route, the compose door, the quotation code and the inbox never mention the system sender', () => {
    for (const f of files.map(rel).filter((f) => /^(apps\/api\/src\/modules\/(send|quotation|inbox|rfqs|sourcing)\/|packages\/(quoting|mail\/src\/(compose|inbox))\/)/.test(f))) {
      expect(/system-mailer|@spot\/mail\/system|SystemMailer|systemMailer/.test(text.get(path.join(root, f))!), f).toBe(false);
    }
  });
  it('only account code calls the sender: the invitation, the password-reset and the access-reminder mails of packages/access, and the controllers that ask for them', () => {
    expect(where(/\bmailer\.send\(|\.systemMailer\b/).sort()).toEqual([
      'apps/api/src/modules/auth/auth.controller.ts', 'apps/api/src/modules/operator/operator.controller.ts', 'apps/api/src/modules/team/team.controller.ts',
      'packages/access/src/account-mail.ts',
    ].sort());
  });
});
