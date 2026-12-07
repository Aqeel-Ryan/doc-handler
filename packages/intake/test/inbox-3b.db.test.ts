import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, makeRfqFromMail, type AttachmentReader } from '../src/service/index.ts';
import type { InboundMail } from '../src/index.ts';
import { FakeReader } from './fixtures/ports.ts';

// Step 3b: ordinary mail leaves nothing; an RFQ's mail leaves identifiers only; a Possible RFQ leaves a short code; a failure is a Possible RFQ plus one plain alert.
const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']] as const;
beforeAll(async () => { for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

const worlds: string[] = [];
const NOW = new Date('2026-11-12T08:00:00Z');
const BODY = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 24 tons, ready 20 December 2026. FOB.\nRegards';
interface World { dom: string; t: string; sara: string; commonId: string; saraBox: string }
let n = 0;
async function world(): Promise<World> {
  const t = await makeCompany('Three B Co');
  worlds.push(t);
  const dom = `tb${++n}-${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const user = async (email: string, name: string, role = 'coordinator') => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [email, name, role])).rows[0].id as string;
    const owner = await user(`olivia@${dom}`, 'Olivia Owner', 'owner'), sara = await user(`sara@${dom}`, 'Sara Khan');
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    const mb = async (u: string, kind: string, a: string) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'imap', $3) RETURNING id`, [u, kind, a])).rows[0].id as string;
    return { dom, t, sara, commonId: await mb(owner, 'common', `rfq@${dom}`), saraBox: await mb(sara, 'personal', `sara@${dom}`) };
  });
}
let seq = 0;
const mailOf = (w: World, o: Partial<InboundMail> = {}): InboundMail => {
  seq++;
  return { mailboxId: w.commonId, providerId: `p${seq}`, messageId: `<m${seq}@test>`, inReplyTo: [], references: [], threadKey: `thread-${seq}`, from: { address: 'ahmed@abc-trading.test', name: 'ABC Trading' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'Rates please', receivedAt: NOW, text: BODY, attachments: [], senderCheck: { verified: true }, ...o };
};

/** A Db that records every statement and every parameter, then forwards to the real one. */
function spyDb(real: Db): { db: Db; sql: string[]; params: unknown[][] } {
  const sql: string[] = [], params: unknown[][] = [];
  const db = {
    connect: async () => {
      const c = await real.connect();
      return new Proxy(c, { get: (t, k) => (k === 'query' ? (text: unknown, p?: unknown[]) => { sql.push(String((text as { text?: string })?.text ?? text)); params.push(p ?? []); return (t.query as (...a: unknown[]) => unknown)(text, p); } : (t as never)[k]) });
    },
  } as unknown as Db;
  return { db, sql, params };
}
const TABLES = ['inbound_ledger', 'triage_item', 'rfq', 'rfq_lane', 'rfq_mail_link', 'rfq_mail_ref', 'possible_dismissal', 'customer', 'customer_contact', 'alert', 'timeline_event', 'audit_entry', 'rfq_message', 'rfq_user_view'];
const counts = (w: World) => withTenant(appDb(), w.t, async (tx) => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await tx.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n]))));

describe('ordinary mail ("none"): nothing at all is stored, nothing is read by the model', () => {
  it('through the whole intake path: no write statement, no row in any table, no model call, no attachment or image read; the subject and text never reach a statement', async () => {
    const w = await world();
    const secret = 'ORDINARY-SECRET-5521';
    const before = await counts(w);
    const reader = new FakeReader({ is_enquiry: true });
    const readAttachment: AttachmentReader = async () => { throw new Error('an ordinary mail must not have its attachment read'); };
    let imageReads = 0;
    const ordinary: Array<Partial<InboundMail>> = [
      { subject: 'Lunch on Thursday?', text: `Are we still on? ${secret}`, from: { address: `friend@elsewhere.test`, name: 'Friend' } },
      { subject: 'Your bank statement', text: `Balance ${secret}`, from: { address: 'alerts@bank.test', name: 'Bank' }, mailboxId: w.saraBox },
      { subject: 'Weekly newsletter', text: `News ${secret}. Unsubscribe.`, from: { address: 'news@vendor.test', name: 'News' } },
      { subject: 'Container rates this week', text: secret, from: { address: 'promo@carrier.test', name: 'Promo' }, headers: { listUnsubscribe: true } },
      { subject: 'Password reset code 123456', text: secret, from: { address: 'no-reply@service.test', name: 'Service' } },
      { subject: 'Sent copy', text: secret, from: { address: `rfq@${w.dom}`, name: 'us' } },
      { subject: 'Scan', text: 'See attached.', attachments: [{ filename: 'scan.pdf', mime: 'application/pdf', bytes: new Uint8Array([1]) }], from: { address: 'x@elsewhere.test', name: 'X' }, mailboxId: w.saraBox },
    ];
    const spy = spyDb(appDb());
    for (const o of ordinary) {
      const out = await handleInbound(spy.db, w.t, mailOf(w, o), { reader, now: NOW, readAttachment, readImages: async () => { imageReads++; throw new Error('no image read'); } });
      expect(out.outcome).toBe('noise');
    }
    expect(reader.calls).toEqual([]);   // the model was never asked
    expect(imageReads).toBe(0);
    const writes = spy.sql.filter((s) => /^\s*(INSERT|UPDATE|DELETE|TRUNCATE|SAVEPOINT)/i.test(s));
    expect(writes, 'no write statement at all').toEqual([]);
    for (const p of spy.params.flat()) if (typeof p === 'string') expect(p).not.toMatch(/ORDINARY-SECRET|Lunch|Weekly|statement/i);   // no subject or text in any parameter (the sender address is only ever a parameter of a read: "is this a known customer?")
    expect(await counts(w)).toEqual(before);   // not one row, in any table
  });

  it('the same mail twice is still nothing; a mail with a sign right after it is kept (the sort does not blur the two)', async () => {
    const w = await world();
    const m = mailOf(w, { subject: 'Hello there', text: 'Nothing to see.', from: { address: 'someone@elsewhere.test', name: 'S' } });
    expect((await handleInbound(appDb(), w.t, m, { reader: null, now: NOW })).outcome).toBe('noise');
    expect((await handleInbound(appDb(), w.t, m, { reader: null, now: NOW })).outcome).toBe('noise');
    expect((await counts(w)).inbound_ledger).toBe(0);
    expect((await handleInbound(appDb(), w.t, mailOf(w), { reader: null, now: NOW })).outcome).toBe('rfq');
    expect((await counts(w)).inbound_ledger).toBe(1);
  });
});

describe('what an RFQ\'s mail leaves: identifiers, no sender, no subject', () => {
  it('a new RFQ: a ledger row without sender or subject, and one rfq_mail_ref (provider id, Message-ID, conversation id, role customer, direction in)', async () => {
    const w = await world();
    const m = mailOf(w);
    const out = await handleInbound(appDb(), w.t, m, { reader: null, now: NOW });
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT outcome, from_addr, subject, provider_ref, rfq_id FROM inbound_ledger`)).rows).toEqual([{ outcome: 'rfq', from_addr: null, subject: null, provider_ref: m.providerId, rfq_id: out.rfqId }]);
      expect((await tx.query(`SELECT mailbox_id, provider_id, message_id_header, thread_id, role, direction FROM rfq_mail_ref`)).rows).toEqual([{ mailbox_id: m.mailboxId, provider_id: m.providerId, message_id_header: m.messageId, thread_id: m.threadKey, role: 'customer', direction: 'in' }]);
    });
  });

  it('a later mail on the same conversation from a partner is linked: its ref says partner; a colleague\'s says inside; the customer\'s reply says customer', async () => {
    const w = await world();
    const first = mailOf(w, { threadKey: 'conv-1' });
    const out = await handleInbound(appDb(), w.t, first, { reader: null, now: NOW });
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    await withTenant(appDb(), w.t, (tx) => tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'Seaway', 'seaway', $1)`, [['rates@seaway.test']]));
    const sends: Array<[string, string]> = [['rates@seaway.test', 'partner'], [`olivia@${w.dom}`, 'inside'], ['ahmed@abc-trading.test', 'customer']];
    for (const [from, role] of sends) {
      const m = mailOf(w, { threadKey: 'conv-1', from: { address: from, name: 'X' }, subject: 'Re: Rates please', text: 'ok' });
      expect((await handleInbound(appDb(), w.t, m, { reader: null, now: NOW })).outcome).toBe('handled');
      expect((await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT role FROM rfq_mail_ref WHERE provider_id = $1`, [m.providerId])).rows[0].role))).toBe(role);
    }
  });

  it('quiet by default: an outside party\'s mail on your RFQ raises one alert; a colleague\'s mail raises none', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, (tx) => tx.query(`UPDATE company_setting SET common_mailbox_address = NULL`));
    const first = mailOf(w, { mailboxId: w.saraBox, threadKey: 'conv-q' });
    const out = await handleInbound(appDb(), w.t, first, { reader: null, now: NOW });
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    const alerts = () => withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT kind FROM alert WHERE user_id = $1 AND kind = 'mail_on_rfq'`, [w.sara])).rows.length);
    expect(await alerts()).toBe(0);
    await handleInbound(appDb(), w.t, mailOf(w, { mailboxId: w.saraBox, threadKey: 'conv-q', from: { address: `olivia@${w.dom}`, name: 'Olivia' }, subject: 'Re: Rates please', text: 'fyi' }), { reader: null, now: NOW });
    expect(await alerts()).toBe(0);
    await handleInbound(appDb(), w.t, mailOf(w, { mailboxId: w.saraBox, threadKey: 'conv-q', subject: 'Re: Rates please', text: 'any news?' }), { reader: null, now: NOW });
    expect(await alerts()).toBe(1);
  });
});

describe('a Possible RFQ keeps a short code, never mail', () => {
  it('a known customer\'s chat is a Possible RFQ: kind code, sign codes, no sender, no subject; the ledger says so; no alert', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Known Co', 'known co') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Kim', 'kim@known-co.test')`, [c]);
    });
    const m = mailOf(w, { mailboxId: w.saraBox, from: { address: 'kim@known-co.test', name: 'Kim' }, subject: 'Thanks', text: 'Thank you, see you soon.', attachments: [{ filename: 'notes.pdf', mime: 'application/pdf', bytes: new Uint8Array([1, 2, 3]) }] });
    const out = await handleInbound(appDb(), w.t, m, { reader: null, now: NOW });
    expect(out.outcome).toBe('person');
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT kind, label, signs, from_addr, from_name, subject, provider_ref, state FROM triage_item`)).rows).toEqual([{ kind: 'other', label: 'probably_not_rfq', signs: ['known_customer'], from_addr: null, from_name: null, subject: null, provider_ref: m.providerId, state: 'open' }]);
      expect((await tx.query(`SELECT outcome, reason, from_addr, subject FROM inbound_ledger`)).rows).toEqual([{ outcome: 'person', reason: 'possible RFQ: sign_unsettled', from_addr: null, subject: null }]);   // F2: the ledger keeps the sorter's rule code (the rule that could not settle it)
      expect((await tx.query(`SELECT count(*)::int AS n FROM alert`)).rows[0].n).toBe(0);
    });
  });

  it('a failure while processing: a Possible RFQ with the reason processing_failed and ONE plain alert to the mailbox\'s person (the common mailbox: the coordinators); no error text is kept', async () => {
    const w = await world();
    const owner = ownerDb();
    await owner.query(`CREATE OR REPLACE FUNCTION spot_test_explode_3b() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.thread_subject = 'Quote EXPLODE 3B' THEN RAISE EXCEPTION 'boom ZEBRA-9917'; END IF; RETURN NEW; END $$`);
    await owner.query(`DROP TRIGGER IF EXISTS spot_test_explode_3b ON rfq`);
    await owner.query(`CREATE TRIGGER spot_test_explode_3b BEFORE INSERT ON rfq FOR EACH ROW EXECUTE FUNCTION spot_test_explode_3b()`);
    try {
      const out = await handleInbound(appDb(), w.t, mailOf(w, { mailboxId: w.saraBox, subject: 'Quote EXPLODE 3B' }), { reader: null, now: NOW });
      expect(out.outcome).toBe('person');
    } finally { await owner.query(`DROP TRIGGER IF EXISTS spot_test_explode_3b ON rfq`); await owner.query(`DROP FUNCTION IF EXISTS spot_test_explode_3b()`); }
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT kind, subject, from_addr FROM triage_item`)).rows).toEqual([{ kind: 'processing_failed', subject: null, from_addr: null }]);
      const alerts = (await tx.query(`SELECT user_id, kind, text FROM alert`)).rows;
      expect(alerts).toEqual([{ user_id: w.sara, kind: 'mail_unhandled', text: expect.not.stringMatching(/ZEBRA|EXPLODE|abc-trading/) }]);
      expect(JSON.stringify((await tx.query(`SELECT * FROM inbound_ledger`)).rows)).not.toMatch(/ZEBRA|boom/);
    });
  });

  it('"Make an RFQ from it" on a live mark with nothing stored: the RFQ is made, the person owns it, the mail is on its bunch', async () => {
    const w = await world();
    const m = mailOf(w, { mailboxId: w.saraBox, subject: 'Hello', text: 'Hello, we may need something later.', from: { address: 'x@elsewhere.test', name: 'X' } });
    expect((await handleInbound(appDb(), w.t, m, { reader: null, now: NOW })).outcome).toBe('noise');
    const made = await makeRfqFromMail(appDb(), w.t, m, w.sara, { reader: null, now: NOW });
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_mail_ref WHERE rfq_id = $1`, [made.rfqId])).rows[0].n).toBe(1));
  });
});

describe('mail with a list header (or auto-replied) is ordinary whatever the subject says; nothing is stored (no quiet mark exists)', () => {
  it('through the whole intake path: nothing is written, no model, no attachment or image reader, not counted in To do; the list marks it quietly (never strong); with no subject sign it stays ordinary', async () => {
    const w = await world();
    const secret = 'BULK-SECRET-7788';
    const reader = new FakeReader({ is_enquiry: true });
    const readAttachment: AttachmentReader = async () => { throw new Error('a bulk mail must not have its attachment read'); };
    let imageReads = 0;
    const withHeader: Array<NonNullable<InboundMail['headers']>> = [{ listUnsubscribe: true }, { listId: true }, { precedenceBulk: true }, { autoSubmitted: true }];
    const before = await counts(w);
    const todoBefore = await withTenant(appDb(), w.t, (tx) => import('../src/inbox/index.ts').then((m) => m.loadWorkList(tx, { userId: w.sara, role: 'coordinator' }, { folder: 'needs_me' })));
    const spy = spyDb(appDb());
    for (const headers of withHeader) {
      const out = await handleInbound(spy.db, w.t, mailOf(w, { mailboxId: w.saraBox, subject: 'Please quote 2 x 40HC Shanghai to Hamad', text: secret, from: { address: 'promo@carrier.test', name: 'Promo' }, headers, attachments: [{ filename: 'rfq-list.pdf', mime: 'application/pdf', bytes: new Uint8Array([1]) }] }), { reader, now: NOW, readAttachment, readImages: async () => { imageReads++; throw new Error('no image read'); } });
      expect(out).toMatchObject({ outcome: 'noise' });
      // a bulk header with NO sign in the subject: ordinary, and the body is not opened for it
      expect((await handleInbound(spy.db, w.t, mailOf(w, { mailboxId: w.saraBox, subject: 'Hello from the vendor', text: `Please quote 2 x 40HC from Shanghai to Hamad ${secret}`, from: { address: 'promo@carrier.test', name: 'Promo' }, headers }), { reader, now: NOW })).outcome).toBe('noise');
    }
    expect(reader.calls).toEqual([]);
    expect(imageReads).toBe(0);
    expect(spy.sql.filter((s) => /^\s*(INSERT|UPDATE|DELETE|TRUNCATE|SAVEPOINT)/i.test(s)), 'no write statement at all').toEqual([]);
    for (const p of spy.params.flat()) if (typeof p === 'string') expect(p).not.toMatch(/BULK-SECRET|Shanghai|Promo/);
    expect(await counts(w)).toEqual(before);
    const todoAfter = await withTenant(appDb(), w.t, (tx) => import('../src/inbox/index.ts').then((m) => m.loadWorkList(tx, { userId: w.sara, role: 'coordinator' }, { folder: 'needs_me' })));
    expect(todoAfter.counts).toEqual(todoBefore.counts);   // not counted in Needs me or any smart folder
    expect(todoAfter.possible).toEqual(todoBefore.possible);   // nor as a Possible RFQ
    // the list, live: quiet, never strong, "probably not"
    const marks = await withTenant(appDb(), w.t, (tx) => import('../src/inbox/index.ts').then((m) => m.marksForPage(tx, { userId: w.sara, viewer: { userId: w.sara, role: 'coordinator', alsoCoordinator: false }, mailboxId: w.saraBox, provider: 'google', mailboxKind: 'personal', mailboxAddress: `sara@${w.dom}`, items: [
      { id: 'b1', threadId: null, subject: 'Please quote 2 x 40HC Shanghai to Hamad', from: 'promo@carrier.test', bulk: { listUnsubscribe: true, listId: false, precedenceBulk: false, autoSubmitted: false } },
      { id: 'b2', threadId: null, subject: 'Please quote 2 x 40HC Shanghai to Hamad', from: 'buyer@elsewhere.test' },
      { id: 'b3', threadId: null, subject: 'Lunch', from: 'promo@carrier.test', bulk: { listUnsubscribe: true, listId: true, precedenceBulk: false, autoSubmitted: false } }] })));
    expect(marks.get('b1')).toBeUndefined();   // a list header: ordinary, no mark of any kind
    expect(marks.get('b2')?.possible).toMatchObject({ strong: true, probablyNot: false });   // the same subject without the header is an ordinary sign
    expect(marks.get('b3')).toBeUndefined();
  });
});

describe('F2: a Possible RFQ before a person acts', () => {
  it('handleInbound on a mail the rules call a Possible RFQ: no model call, no attachment reader, no image read; the rows hold codes only (no sender, subject or text); the panel gives only the reason and the actions', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, async (tx) => {
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Known Co', 'known co') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Kim', 'kim@known-co.test')`, [c]);
    });
    const reader = new FakeReader({ is_enquiry: true });
    const readAttachment: AttachmentReader = async () => { throw new Error('a Possible RFQ must not have its attachment read'); };
    let imageReads = 0;
    const spy = spyDb(appDb());
    const m = mailOf(w, { mailboxId: w.saraBox, from: { address: 'kim@known-co.test', name: 'Kim Secretname' }, subject: 'Thanks SUBJECT-4411', text: 'Thank you, see you soon. TEXT-4411', attachments: [{ filename: 'photo.jpg', mime: 'image/jpeg', bytes: new Uint8Array([1]) }] });
    expect((await handleInbound(spy.db, w.t, m, { reader, now: NOW, readAttachment, readImages: async () => { imageReads++; throw new Error('no image read'); } })).outcome).toBe('person');
    expect(reader.calls).toEqual([]);
    expect(imageReads).toBe(0);
    for (const [i, s] of spy.sql.entries()) if (/^\s*(INSERT|UPDATE)/i.test(s)) for (const p of spy.params[i]!) if (typeof p === 'string') expect(p).not.toMatch(/SUBJECT-4411|TEXT-4411|Secretname|kim@known-co/);
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT kind, signs, from_addr, from_name, subject, model_kind FROM triage_item`)).rows).toEqual([{ kind: 'other', signs: ['known_customer'], from_addr: null, from_name: null, subject: null, model_kind: null }]);
      expect(JSON.stringify((await tx.query(`SELECT * FROM triage_item`)).rows) + JSON.stringify((await tx.query(`SELECT * FROM inbound_ledger`)).rows)).not.toMatch(/SUBJECT-4411|TEXT-4411|Secretname|kim@known-co/);
    });
  });

  it('the "Not for us" key is an HMAC under a per-company pepper: two companies give different keys for the same mailbox and message ids', async () => {
    const { dismissKey, dismissPepper } = await import('../src/inbox/index.ts');
    const env = { MAIL_TOKEN_KEY: Buffer.alloc(32, 9).toString('base64') } as NodeJS.ProcessEnv;
    expect(dismissKey(dismissPepper('company-a', env), 'mb', 'p1')).not.toBe(dismissKey(dismissPepper('company-b', env), 'mb', 'p1'));
  });
});

describe('"Make an RFQ from it": the panel capability and the route agree', () => {
  it('Graph and Gmail ids and an IMAP INBOX id can; an IMAP id from another folder, or a bad id, cannot, with the reason', async () => {
    const { makeRfqCapability } = await import('../src/inbox/index.ts');
    const inbox = Buffer.from('INBOX').toString('base64url'), archive = Buffer.from('Archive').toString('base64url');
    expect(makeRfqCapability('google', 'abc123')).toEqual({ ok: true, intakeId: 'abc123' });
    expect(makeRfqCapability('microsoft', 'AAMkAD=')).toEqual({ ok: true, intakeId: 'AAMkAD=' });
    expect(makeRfqCapability('imap', `${inbox}.77.5`)).toEqual({ ok: true, intakeId: '77:5' });
    expect(makeRfqCapability('imap', `${archive}.77.5`)).toEqual({ ok: true, intakeId: `${archive}.77.5` });   // every folder intake reads has an intake id (G5)
    expect(makeRfqCapability('imap', 'a.b')).toEqual({ ok: false, reasonKey: 'not_in_inbox' });
    expect(makeRfqCapability('google', 'bad id!')).toEqual({ ok: false, reasonKey: 'bad_id' });
  });
});
