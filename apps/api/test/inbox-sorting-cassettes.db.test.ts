import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { CassetteJsonReader, SORTER_CASSETTE_DIR } from '@marsa/platform';
import { handleInboundMail, inbox, type MailText } from '@marsa/module-workflow';
import { newTenant, newUser, setupDb } from './helpers.ts';

/**
 * Shadow mode with the REAL model's recorded answers (fixtures/sorter-cassettes, recorded by `LLM_MODE=record pnpm sorter:eval` on 42 synthetic mails):
 * each mail goes through the real inbound path, the rules decide, the model's answer is logged beside them, and the agreement report gives real numbers.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const set = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/mail/sorting/set.json'), 'utf8')) as Array<{ id: string; expected_intent: string; from_addr: string; subject: string; body: string; attachments: string[] }>;
const evalRows = (JSON.parse(fs.readFileSync(path.join(root, 'docs/records/mail-sorting-eval.json'), 'utf8')) as { model: string; rows: Array<{ id: string; rules: string; ai: string | null }> });
let db: Db;
let T: string;
let mailbox: { address: string; userId: string };
const NOW = new Date('2026-11-12T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Sorting');
  const owner = await newUser(db, T, 'owner', { email: `owner.${randomUUID().slice(0, 6)}@marsa-test.example` });
  await newUser(db, T, 'sales_manager', { email: `sam.${randomUUID().slice(0, 6)}@marsa-test.example` });
  mailbox = { address: `sales.${randomUUID().slice(0, 6)}@marsa-test.example`, userId: owner.id };
});
afterAll(async () => db.end());

describe('shadow mode with recorded model answers', () => {
  it('logs every mail the model answered next to the rules, and the report matches the evaluation', async () => {
    const reader = new CassetteJsonReader(null, SORTER_CASSETTE_DIR, 'cassette', evalRows.model.split(':').slice(1).join(':'));
    const sorter = inbox.readerSorter(reader);
    for (const s of set) {
      const m: MailText = { messageId: `<${s.id}.${randomUUID()}@set.test>`, from: s.from_addr, fromName: null, to: [mailbox.address], date: NOW, inReplyTo: [], references: [], subject: s.subject, body: s.body, attachmentNames: s.attachments };
      await handleInboundMail(db, T, m, { reader: null, now: NOW, mailbox, sorter });
    }
    expect(reader.misses).toBe(0); // every mail of the set has a recording
    const r = await tx((t) => inbox.agreementReport(t, 30));
    const answered = evalRows.rows.filter((x) => x.ai !== null);
    expect(answered.length).toBe(set.length);
    expect(r.total).toBe(set.length);
    expect(r.agree).toBe(answered.filter((x) => x.ai === x.rules).length);
    expect(r.rate).toBeCloseTo(r.agree / r.total, 6);
    // The ledger carries the rules' choice (policy: shadow), never the model's.
    const led = await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM inbound_mail m JOIN mail_sort_shadow s ON s.mail_hash = m.mail_hash WHERE m.intent = s.rule_intent`)).rows[0].n);
    expect(led).toBe(set.length);
    expect(r.byIntent.length).toBeGreaterThan(5);
  });

  it('a recording is keyed on the exact mail: a changed mail has no recording and gets no model answer', async () => {
    const reader = new CassetteJsonReader(null, SORTER_CASSETTE_DIR, 'cassette', evalRows.model.split(':').slice(1).join(':'));
    expect(await inbox.readerSorter(reader)({ from: 'a@b.co', subject: 'a mail nobody recorded', body: 'nothing' })).toBeNull();
    expect(reader.misses).toBe(1);
  });
});
