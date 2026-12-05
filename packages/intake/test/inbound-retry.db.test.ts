// FAILURE-BEHAVIOUR.md: the database fails while a mail is being taken in, so badly that even the card for a person cannot be written.
// The ledger row stays 'received'; the mailbox hands the mail over again (its cursor did not move) and it is processed then; once it is older than
// RETRY_MINUTES the stale-ledger sweep turns it into a card instead. A mail is never lost, and never makes two RFQs.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, sweepStaleLedger } from '../src/service/index.ts';
import type { InboundMail } from '../src/index.ts';

const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']] as const;
let t = '', box = '', seq = 0;
const NOW = new Date('2026-11-12T08:00:00Z');
const BODY = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 24 tons, ready 20 December 2026. FOB.\nRegards';
const q = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), t, fn);

beforeAll(async () => {
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  t = await makeCompany('Retry Co');
  box = await q(async (tx) => {
    const owner = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES (app_current_tenant(), 'olivia@retry.test', 'Olivia Owner', 'owner') RETURNING id`)).rows[0].id;
    await tx.query(`UPDATE company_setting SET common_mailbox_address = 'rfq@retry.test'`);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), 'retry.test')`);
    return (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'common', 'imap', 'rfq@retry.test') RETURNING id`, [owner])).rows[0].id as string;
  });
});
afterAll(async () => {
  await q((tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

const mail = (subject: string): InboundMail => {
  seq++;
  byProvider.set(subject, `r${seq}`);
  return {
    mailboxId: box, providerId: `r${seq}`, messageId: `<retry${seq}@test>`, inReplyTo: [], references: [], threadKey: null,
    from: { address: 'ahmed@abc-trading.test', name: 'ABC Trading' }, replyTo: null, to: ['rfq@retry.test'], cc: [], subject, receivedAt: NOW, text: BODY, attachments: [], senderCheck: { verified: true },
  };
};
const run = (m: InboundMail) => handleInbound(appDb(), t, m, { reader: null, now: NOW });

/** Makes both the RFQ insert and the card insert fail for one subject: the database is "down" for this mail only. */
async function breakFor(subject: string, providerId = '') {
  const o = ownerDb();
  await o.query(`CREATE OR REPLACE FUNCTION spot_test_down() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF coalesce(to_jsonb(NEW)->>'thread_subject', to_jsonb(NEW)->>'provider_ref') IN ('${subject}', '${providerId}') THEN RAISE EXCEPTION 'database unavailable'; END IF; RETURN NEW; END $$`);
  for (const table of ['rfq', 'triage_item']) {
    await o.query(`DROP TRIGGER IF EXISTS spot_test_down ON ${table}`);
    await o.query(`CREATE TRIGGER spot_test_down BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION spot_test_down()`);
  }
}
async function mend() {
  const o = ownerDb();
  for (const table of ['rfq', 'triage_item']) await o.query(`DROP TRIGGER IF EXISTS spot_test_down ON ${table}`);
  await o.query(`DROP FUNCTION IF EXISTS spot_test_down()`);
}
/** The ledger rows of a test mail: found by its provider id (the ledger holds no subject). */
const ledger = (subject: string) => q(async (tx) => (await tx.query(`SELECT id, outcome, reason FROM inbound_ledger WHERE provider_ref = $1`, [byProvider.get(subject)])).rows);
const byProvider = new Map<string, string>();

describe('mail taken in while the database fails', () => {
  it('the ledger stays received, the mailbox read hands it over again and it becomes ONE RFQ then', async () => {
    const m = mail('Quote DBDOWN one');
    await breakFor(m.subject, m.providerId);
    try { await expect(run(m)).rejects.toThrow(/database unavailable/); } finally { await mend(); }
    expect(await ledger(m.subject)).toMatchObject([{ outcome: 'received' }]);   // the handler threw, so the mailbox keeps its cursor and backs off (sync-poll.db.test.ts)
    const again = await run(m);
    expect(again.outcome).toBe('rfq');
    expect(await ledger(m.subject)).toMatchObject([{ outcome: 'rfq' }]);
    expect(await run(m)).toMatchObject({ outcome: 'duplicate_mail' });   // a third delivery: already done
    expect(await q(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM rfq WHERE thread_subject = $1`, [m.subject])).rows[0].n)).toBe(1);
  });

  it('two deliveries of the unfinished mail at the same moment make one RFQ', async () => {
    const m = mail('Quote DBDOWN race');
    await breakFor(m.subject, m.providerId);
    try { await expect(run(m)).rejects.toThrow(); } finally { await mend(); }
    const outs = await Promise.all([run(m), run(m)]);
    expect(outs.map((o) => o.outcome).sort()).toEqual(['duplicate_mail', 'rfq']);
    expect(await q(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM rfq WHERE thread_subject = $1`, [m.subject])).rows[0].n)).toBe(1);
  });

  it('after the retry window it is not tried again: the sweep turns it into a Possible RFQ with the reason', async () => {
    const m = mail('Quote DBDOWN late');
    await breakFor(m.subject, m.providerId);
    try { await expect(run(m)).rejects.toThrow(); } finally { await mend(); }
    await q((tx) => tx.query(`UPDATE inbound_ledger SET created_at = now() - interval '11 minutes' WHERE provider_ref = $1`, [byProvider.get(m.subject)]));
    expect(await run(m)).toMatchObject({ outcome: 'duplicate_mail' });
    expect(await q((tx) => sweepStaleLedger(tx, 10))).toBeGreaterThanOrEqual(1);
    expect(await ledger(m.subject)).toMatchObject([{ outcome: 'person', reason: 'possible RFQ: processing_failed' }]);
    expect(await q(async (tx) => (await tx.query(`SELECT kind FROM triage_item t JOIN inbound_ledger l ON l.id = t.ledger_id WHERE l.provider_ref = $1`, [byProvider.get(m.subject)])).rows)).toEqual([{ kind: 'processing_failed' }]);
  });
});

describe('the model is down while a mail is taken in', () => {
  it('a reader that throws on every call: the rules read the mail and it still becomes an RFQ; nothing is lost', async () => {
    const down = { id: 'down', async readJson(): Promise<unknown> { throw new Error('model API 529 overloaded'); } };
    const m = mail('Quote MODELDOWN');
    const out = await handleInbound(appDb(), t, m, { reader: down as never, now: NOW });
    expect(out.outcome).toBe('rfq');
    expect(await ledger(m.subject)).toMatchObject([{ outcome: 'rfq' }]);
  });
});
