// Urgency and mood, the worker's side: the hook it builds for the intake (apps/worker/src/mood.ts, the ONE place readMood is called). A customer mail on an RFQ is read in memory, and what the rules keep is saved
// with the rfq_mail_ref id; a failed or empty reading changes nothing and never breaks the intake; the company's cap stops the reading. The reader here is a stub (no model, no network); the fake mood
// reader of the browser tests is checked too, and refuses production.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import type { JsonReader, JsonTask } from '@spot/kernel';
import { handleInbound } from '@spot/intake/service';
import type { InboundMail } from '@spot/intake';
import { moodForRfq } from '@spot/signals/service';
import { installUsageSink, recordUsage, runWithUsage, setUsageSink } from '@spot/llm';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { inboundOptions } from '../src/intake.ts';
import { fakeMoodEnabled, fakeMoodReader, languageHint, moodHook } from '../src/mood.ts';

const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']] as const;
beforeAll(async () => { for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]); });
const worlds: string[] = [];
afterAll(async () => {
  setUsageSink(null);
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

const NOW = new Date('2026-11-12T08:00:00Z');
const BODY = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 24 tons, ready 20 December 2026. FOB.\nRegards';
let n = 0, seq = 0;
async function world() {
  const t = await makeCompany('Worker Mood Co');
  worlds.push(t);
  const dom = `wm${++n}-${Math.random().toString(36).slice(2, 7)}.test`;
  const commonId = await withTenant(appDb(), t, async (tx) => {
    const owner = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES (app_current_tenant(), $1, 'Olivia', 'owner') RETURNING id`, [`olivia@${dom}`])).rows[0].id as string;
    await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES (app_current_tenant(), $1, 'Sara', 'coordinator')`, [`sara@${dom}`]);
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    return (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'common', 'imap', $2) RETURNING id`, [owner, `rfq@${dom}`])).rows[0].id as string;
  });
  return { t, dom, commonId };
}
const mailOf = (w: { dom: string; commonId: string }, o: Partial<InboundMail> = {}): InboundMail => {
  seq++;
  return { mailboxId: w.commonId, providerId: `p${seq}`, messageId: `<m${seq}@test>`, inReplyTo: [], references: [], threadKey: 'conv', from: { address: 'ahmed@abc-trading.test', name: 'ABC' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'Rates please', receivedAt: NOW, text: BODY, attachments: [], senderCheck: { verified: true }, ...o };
};
/** A reader that answers the mood task with what it is told and counts its calls. */
const stub = (answer: (text: string) => unknown, o: { failing?: boolean } = {}) => {
  const r: JsonReader & { calls: JsonTask[] } = { id: 'stub', failures: 0, calls: [], async readJson(task: JsonTask) { r.calls.push(task); if (o.failing) { r.failures = (r.failures ?? 0) + 1; return null; } return answer(task.text); } };
  return r;
};
const urgent = (text: string) => ({ labels: text.includes('urgent') ? [{ kind: 'urgent', sentence: 'The goods are urgent for us.', reminder_count: 0 }] : [] });
const signals = (t: string, rfqId: string) => withTenant(appDb(), t, async (tx) => (await tx.query(`SELECT kind, sentence, mail_ref FROM rfq_signal WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows as Array<{ kind: string; sentence: string; mail_ref: string }>);

describe('the worker builds the mood hook for the intake', () => {
  it('a customer mail on an RFQ: the label and its sentence are saved against the rfq_mail_ref id and shown by moodForRfq; a calm mail hides it; nothing else is stored', async () => {
    const w = await world();
    const reader = stub(urgent);
    const opts = inboundOptions({ reader: null, moodReader: reader });
    const first = await handleInbound(appDb(), w.t, mailOf(w, { text: `${BODY}\nThe goods are urgent for us.` }), { ...opts, now: NOW });
    if (first.outcome !== 'rfq') throw new Error(first.outcome);
    expect(reader.calls.length).toBe(1);
    expect(reader.calls[0]!.name).toBe('mood-read');
    expect(reader.calls[0]!.text).toContain('Earlier mails from this customer on this request: 0');
    const rows = await signals(w.t, first.rfqId);
    expect(rows.map((r) => [r.kind, r.sentence])).toEqual([['urgent', 'The goods are urgent for us.']]);
    const ref = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT id FROM rfq_mail_ref WHERE rfq_id = $1`, [first.rfqId])).rows[0].id as string);
    expect(rows[0]!.mail_ref).toBe(ref);
    expect(await withTenant(appDb(), w.t, (tx) => moodForRfq(tx, first.rfqId))).toMatchObject([{ kind: 'urgent', label: 'Urgent', sentence: 'The goods are urgent for us.' }]);
    // a later calm mail from the customer: the earlier label stops showing (one calm row, no sentence)
    const calm = mailOf(w, { subject: 'Re: Rates please', text: 'Thank you, all clear now.' });
    expect((await handleInbound(appDb(), w.t, calm, { ...opts, now: NOW })).outcome).toBe('handled');
    expect(reader.calls[1]!.text).toContain('Earlier mails from this customer on this request: 1');
    expect(await withTenant(appDb(), w.t, (tx) => moodForRfq(tx, first.rfqId))).toEqual([]);
  });

  it('a failed reading (the model is down) saves nothing and the intake is unharmed; no reader at all builds no hook', async () => {
    const w = await world();
    const down = stub(() => null, { failing: true });
    const out = await handleInbound(appDb(), w.t, mailOf(w), { ...inboundOptions({ reader: null, moodReader: down }), now: NOW });
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    expect(down.calls.length).toBe(1);
    expect(await signals(w.t, out.rfqId)).toEqual([]);
    expect(moodHook(null)).toBeUndefined();
    const none = await handleInbound(appDb(), w.t, mailOf(w, { subject: 'Re: Rates please', text: 'ok' }), { ...inboundOptions({ reader: null }), now: NOW });
    expect(none.outcome).toBe('handled');
  });

  it('partner, colleague and unlinked mail never reach the reader', async () => {
    const w = await world();
    await withTenant(appDb(), w.t, (tx) => tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'Seaway', 'seaway', $1)`, [['rates@seaway.test']]));
    const reader = stub(urgent);
    const opts = { ...inboundOptions({ reader: null, moodReader: reader }), now: NOW };
    const first = await handleInbound(appDb(), w.t, mailOf(w), opts);
    if (first.outcome !== 'rfq') throw new Error(first.outcome);
    const before = reader.calls.length;
    for (const from of ['rates@seaway.test', `olivia@${w.dom}`]) await handleInbound(appDb(), w.t, mailOf(w, { from: { address: from, name: 'X' }, subject: 'Re: Rates please', text: 'urgent urgent' }), opts);
    await handleInbound(appDb(), w.t, mailOf(w, { subject: 'Lunch?', threadKey: 'other', text: 'urgent lunch', from: { address: 'friend@elsewhere.test', name: 'F' } }), opts);
    expect(reader.calls.length).toBe(before);
  });

  it('the company\'s cap is a count of the model usage log (task mood-read, last hour, this company): at the cap no label, nothing queued; an hour later it reads again; another company is unaffected', async () => {
    installUsageSink(appDb());
    const w = await world(), other = await world();
    // a reader that, like the real one, writes every read to the usage log
    const logged = () => { const r = stub(urgent); const inner = r.readJson.bind(r); r.readJson = async (t) => { await recordUsage({ task: t.name, model: 'stub', status: 'ok', input: 10, output: 5 }); return inner(t); }; return r; };
    const reader = logged();
    const env = { ...process.env, MOOD_MAX_PER_HOUR: '2' } as NodeJS.ProcessEnv;
    const opts = { reader: null, now: NOW, mood: moodHook(reader, env)! };
    const run = (c: { t: string; dom: string; commonId: string }, o: Partial<InboundMail> = {}) => runWithUsage({ tenantId: c.t }, () => handleInbound(appDb(), c.t, mailOf(c, o), opts));
    const usage = (t: string) => withTenant(appDb(), t, async (tx) => Number((await tx.query(`SELECT count(*)::int AS n FROM llm_usage WHERE task = 'mood-read'`)).rows[0].n));
    const first = await run(w, { text: `${BODY}\nurgent please` });
    if (first.outcome !== 'rfq') throw new Error(first.outcome);
    await run(w, { subject: 'Re: Rates please', text: 'one more urgent' });
    expect(await usage(w.t)).toBe(2);                       // the cap is reached by log rows
    await run(w, { subject: 'Re: Rates please', text: 'a third urgent one' });
    await run(w, { subject: 'Re: Rates please', text: 'and a fourth urgent one' });
    expect(reader.calls.length).toBe(2);                    // the third and fourth were never read
    expect(await usage(w.t)).toBe(2);
    expect((await withTenant(appDb(), w.t, (tx) => moodForRfq(tx, first.rfqId))).length).toBeLessThanOrEqual(1);
    // nothing is queued: no table of ours holds a pending reading; time passing reads none of the mails that met the cap
    const own = await ownerDb().connect();   // the table owner is filtered by row-level security too: the company is set first
    try { await own.query('BEGIN'); await own.query(`SELECT set_config('app.tenant_id', $1, true)`, [w.t]); await own.query(`UPDATE llm_usage SET at = at - interval '2 hours'`); await own.query('COMMIT'); } finally { own.release(); }
    expect(reader.calls.length).toBe(2);
    await run(w, { subject: 'Re: Rates please', text: 'a fifth, after the hour' });
    expect(reader.calls.length).toBe(3);                    // the next hour works, and only for the new mail
    expect(await usage(w.t)).toBe(3);
    // another company is unaffected by this company's rows (the count is per company by row-level security)
    await run(w, { subject: 'Re: Rates please', text: 'sixth' }); await run(w, { subject: 'Re: Rates please', text: 'seventh' });
    expect(await usage(w.t)).toBe(4);                       // 2 old rows + the fifth + one more, then the cap holds again
    const o1 = await run(other, { text: `${BODY}\nurgent please` });
    if (o1.outcome !== 'rfq') throw new Error(o1.outcome);
    expect(await usage(other.t)).toBe(1);
    // the old separate counter is gone
    const fs = await import('node:fs');
    expect(fs.readFileSync(new URL('../src/mood.ts', import.meta.url), 'utf8')).not.toMatch(/FROM rfq_signal/);
  });

  it('the language hint is the mail\'s script, nothing more', () => {
    expect(languageHint('Please confirm')).toBe('en');
    expect(languageHint('الأمر عاجل جداً ونحتاج الرد')).toBe('ar');
    expect(languageHint('الأمر عاجل جداً please confirm')).toBe('both');
    expect(languageHint('12345')).toBeNull();
  });
});

describe('the browser tests\' fake mood reader (E2E_FAKE_MOOD)', () => {
  it('is off unless its switch is set and never on in production', () => {
    expect(fakeMoodEnabled({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe(false);
    expect(fakeMoodEnabled({ E2E_FAKE_MOOD: '1', NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe(true);
    expect(fakeMoodEnabled({ E2E_FAKE_MOOD: '1', NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe(false);
  });
  it('gives a fixed urgent label (English or Arabic) copied from the mail, calm otherwise, and answers no other task', async () => {
    const r = fakeMoodReader();
    const text = (mail: string) => `Earlier mails from this customer on this request: 0\nLanguage (a hint): unknown\n\nEmail:\n${mail}`;
    const call = (mail: string) => r.readJson({ name: 'mood-read', instructions: '', schema: {}, text: text(mail) });
    expect(await call('Hello.\nThis shipment is urgent. Please answer today.\nThanks')).toEqual({ labels: [{ kind: 'urgent', sentence: 'This shipment is urgent.', reminder_count: 0 }] });
    expect(await call('السلام عليكم\nالأمر عاجل جداً.\nشكراً')).toEqual({ labels: [{ kind: 'urgent', sentence: 'الأمر عاجل جداً.', reminder_count: 0 }] });
    expect(await call('Thank you, all clear.')).toEqual({ labels: [] });
    expect(await r.readJson({ name: 'enquiry', instructions: '', schema: {}, text: 'urgent' })).toBeNull();
  });
  it('main.ts registers it only behind the guard', async () => {
    const fs = await import('node:fs');
    const main = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/fakeMoodEnabled\(\) \? \{ moodReader: fakeMoodReader\(\) \} : \{\}/);
  });
});
