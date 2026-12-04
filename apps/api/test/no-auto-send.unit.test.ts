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

describe('nothing sends without a person', () => {
  it('.sendRaw( is called only by the Send route (and defined in the door)', () => {
    const callers = where(/\.sendRaw\(/);
    expect(callers.filter((f) => ![SEND_ROUTE].includes(f))).toEqual([]);
  });
  it('nodemailer sendMail, the Graph sendMail call and IMAP APPEND live in the send door only', () => {
    expect(where(/\.sendMail\(/)).toEqual(['packages/mail/src/send-door.ts']);
    expect(where(/\/me\/sendMail/)).toEqual(['packages/mail/src/send-door.ts']);
    expect(where(/mayAppend:\s*true/)).toEqual(['packages/mail/src/send-door.ts']);
    expect(where(/\.appendTo\(/)).toEqual(['packages/mail/src/send-door.ts']);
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
    expect(where(/from\s+['"]nodemailer['"]/).filter((f) => !/^packages\/mail\/src\/(send-door|smtp)\.ts$/.test(f))).toEqual([]);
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
    expect(where(/\bnew (ImapSender|OutlookSender)\(/).filter((f) => f !== 'apps/api/src/modules/send/doors.ts')).toEqual([]);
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
    const ACTS = ['claimRfq', 'passOnRfq', 'reassignRfq', 'extendSourcing', 'closeSourcing', 'startSourcing', 'recordOutcome', 'cancelRfq', 'reopenRfq', 'pauseRfq', 'chooseOption', 'draftQuotation', 'reviseQuotation', 'prepareSend', 'recordSent', 'reopenFailed'];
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
      send: 'POST /rfqs/:id/messages/:mid/send', claim: 'POST /rfqs/:id/claim', pass_on: 'POST /rfqs/:id/pass-on', extend: 'POST /rfqs/:id/sourcing/extend', outcome: 'POST /rfqs/:id/outcome', create_rfq: 'POST /rfqs',
    });
  });
  it('the draft view Aqeel reads (and what it imports) writes nothing', () => {
    for (const f of ['view.ts', 'hash.ts', 'lines.ts']) expect(/INSERT |UPDATE |DELETE /.test(text.get(path.join(root, 'packages/quoting/src/send', f))!), f).toBe(false);
  });
  it('Aqeel SQL never marks a message sent or sending', () => {
    for (const f of assistant()) expect(/status\s*=\s*'(sent|sending)'\s*,|SET[^;`]*status\s*=\s*'(sent|sending)'/.test(text.get(path.join(root, f))!), f).toBe(false);
  });
  it('nothing in the repo writes outbound mail outside packages/mail', () => {
    const smtpUsers = where(/createTransport\(/);
    expect(smtpUsers.filter((f) => !f.startsWith('packages/mail/src/'))).toEqual([]);
  });
});
