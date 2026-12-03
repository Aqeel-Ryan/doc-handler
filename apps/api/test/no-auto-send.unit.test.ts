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
  it("'@spot/mail/send' is imported only by the Send route", () => {
    expect(where(/from\s+['"]@spot\/mail\/send['"]/).filter((f) => f !== SEND_ROUTE)).toEqual([]);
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
  it('nothing in the repo writes outbound mail outside packages/mail', () => {
    const smtpUsers = where(/createTransport\(/);
    expect(smtpUsers.filter((f) => !f.startsWith('packages/mail/src/'))).toEqual([]);
  });
});
