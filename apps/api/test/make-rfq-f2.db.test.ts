import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, bootCompany, inviteVia, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { InboxNotFound, type MailReadPort } from '@spot/mail/inbox';
import type { MailItem } from '@spot/mail';

/**
 * F2 over HTTP: (1) the panel of a Possible RFQ shows ONLY the reason and the two buttons, and computes it with no model call, no attachment read and no mail fetch; (2) "Make an RFQ from it" is the full
 * read: it fetches the mail with its attachments live and reads them like intake does (a PDF-only enquiry makes an RFQ from the PDF); (3) the same route works on a mail the sorter called ORDINARY (a sorter
 * miss costs a click, and it changes nothing in the mailbox: not even the read state); (4) the list says, for every row, whether the action can work.
 */
const PW = 'correct-horse-battery';
let server: Server, base = '', tenant = '';
let sara = { cookie: '', csrf: '', id: '' };
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null, headers: r.headers };
}

interface Held { id: string; subject: string; from: string; text: string; read?: boolean }
const held = new Map<string, Held[]>();
const providers = new Map<string, 'google' | 'imap'>();
const log = { model: [] as string[], attachments: [] as string[], fetched: [] as string[], manage: [] as string[], mailReads: 0 };
const portOf = (mailboxId: string): MailReadPort => {
  const full = (m: Held) => ({ id: m.id, threadId: null, folderId: 'INBOX', subject: m.subject, from: { name: null, address: m.from }, preview: '', receivedAt: new Date().toISOString(), hasAttachments: false, read: !!m.read, flagged: false,
    to: [], cc: [], messageIdHeader: `<${m.id}@t>`, html: null, text: m.text, remoteImagesBlocked: 0, imagesShown: false, attachments: [] });
  return {
    provider: providers.get(mailboxId) ?? 'google',
    folders: async () => [{ id: 'INBOX', name: 'Inbox', kind: 'inbox' as const, unread: 0, total: 0 }],
    list: async () => ({ items: (held.get(mailboxId) ?? []).map(full), nextCursor: null }),
    message: async (id: string) => { log.mailReads++; const m = (held.get(mailboxId) ?? []).find((x) => x.id === id); if (!m) throw new InboxNotFound('gone'); return full(m); },
    conversation: async () => { throw new Error('not used'); }, attachment: async () => { throw new Error('not used'); }, findByMessageId: async () => null, changes: async () => ({ token: 't', newCount: 0, newest: [], unread: 0 }),
  } as MailReadPort;
};
const mailItem = (mailboxId: string, providerId: string, o: { subject: string; text: string; from: string; pdf?: boolean }): MailItem => ({
  mailboxId, provider: 'google', providerId, messageId: `<${providerId}@t>`, inReplyTo: null, references: [], threadKey: null, from: { address: o.from, name: 'Buyer' }, replyTo: null, to: ['rfq@f2.test'], cc: [], subject: o.subject, receivedAt: new Date(), text: o.text,
  attachments: o.pdf ? [{ filename: 'enquiry.pdf', mime: 'application/pdf', size: 3, inline: false, bytes: async () => new Uint8Array([1, 2, 3]) }] : [], rawHeaders: {}, senderCheck: { verified: true },
} as unknown as MailItem);
const items = new Map<string, MailItem>();

// a model that sees only a cover note says "not an enquiry"; shown the PDF's text it reads the enquiry
const reader = { id: 'fake', failures: 0, async readJson(t: { name: string; text: string }) {
  log.model.push(t.name);
  if (t.name !== 'enquiry') return null;
  const base = { is_enquiry: false, customer_name: '', contact_name: '', contact_email: '', mode: 'none', origin: '', destination: '', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0, weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'likely', unsure_fields: [] };
  return /Shanghai/.test(t.text) ? { ...base, is_enquiry: true, mode: 'FCL', origin: 'Shanghai', destination: 'Doha', container_type: '40HC', container_count: 1, goods: 'tiles' } : base;
} };

const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QADOH', 'QA', 'Doha', '1--45---']] as const;
beforeAll(async () => {
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  const app = await createApp({
    db: appDb(), now: () => new Date(), reader: reader as never,
    readAttachment: async (a) => { log.attachments.push(a.filename); return { text: 'Please quote 1 x 40HC from Shanghai to Doha. Cargo: tiles, 20 tons. FOB.', scanned: false }; },
    fetchOriginal: async (_db, mb, ref) => { log.fetched.push(ref); return items.get(`${mb}:${ref}`) ?? null; },
    inbox: { withPort: (async (_db: unknown, mailboxId: string, _o: unknown, run: (p: MailReadPort) => Promise<unknown>) => run(portOf(mailboxId))) as never, manage: async (_d, _m, id) => { log.manage.push(id); } },
  });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'F2 Freight', country: 'QA', ownerEmail: 'owner@f2.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  const inv = await inviteVia(appDb(), tenant, 'sara@f2.test', 'coordinator');
  await acceptInvite(appDb(), inv.token, 'Sara Coordinator', PW);
  const si = await call('POST', '/auth/sign-in', undefined, { email: 'sara@f2.test', password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  sara = { cookie, csrf: me.csrf as string, id: me.user.id as string };
});
afterAll(async () => {
  server?.close();
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);   // the places are shared reference data: nothing may point at them
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});
const q = <T,>(sql: string, p: unknown[] = []) => withTenant(appDb(), tenant, async (tx) => (await tx.query(sql, p)).rows as T[]);
let seq = 0;
const mailbox = async (provider: 'google' | 'imap' = 'google') => {
  const id = (await q<{ id: string }>(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', $2, $3) RETURNING id`, [sara.id, provider, `box-${++seq}-${Date.now()}@f2.test`]))[0]!.id;
  providers.set(id, provider);
  return id;
};
const reset = () => { log.model.length = 0; log.attachments.length = 0; log.fetched.length = 0; log.manage.length = 0; log.mailReads = 0; };

describe('F2 over HTTP', () => {
  it('the panel of a Possible RFQ: only {kind, reason, probablyNot, actions, canMakeRfq}; no model call, no attachment read, no mail fetch', async () => {
    const box = await mailbox();
    held.set(box, [{ id: 'live-1', subject: 'Container', from: 'x@elsewhere.test', text: 'SECRET-PANEL-TEXT 40HC Shanghai' }]);
    // a stored mark as well: the stored form of a Possible RFQ is codes only
    const ledger = (await q<{ id: string }>(`INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, received_at, provider_ref, outcome, reason) VALUES (app_current_tenant(), $1, 'k-1', now(), 'stored-1', 'person', 'possible RFQ: sign_unsettled') RETURNING id`, [box]))[0]!.id;
    await q(`INSERT INTO triage_item (tenant_id, ledger_id, mailbox_id, provider_ref, kind, received_at, reason, signs) VALUES (app_current_tenant(), $1, $2, 'stored-1', 'other', now(), 'It needs a person.', ARRAY['shipping_words'])`, [ledger, box]);
    held.get(box)!.push({ id: 'stored-1', subject: 'Hello', from: 'y@elsewhere.test', text: 'SECRET-PANEL-TEXT' });
    reset();
    for (const id of ['live-1', 'stored-1']) {
      const p = await call('GET', `/inbox/panel?mailbox=${box}&message=${id}`, sara);
      expect(p.status).toBe(200);
      expect(Object.keys(p.json).sort()).toEqual(['actions', 'canMakeRfq', 'kind', 'probablyNot', 'reason']);
      expect(p.json).toMatchObject({ kind: 'possible', actions: ['make_rfq', 'not_for_us'], canMakeRfq: true });
      expect(JSON.stringify(p.json)).not.toMatch(/SECRET|Shanghai|elsewhere/);
    }
    expect(log.model, 'no model call').toEqual([]);
    expect(log.attachments, 'no attachment read').toEqual([]);
    expect(log.fetched, 'the original was not fetched (it has the attachments)').toEqual([]);
    expect(log.manage, 'nothing changed in the mailbox').toEqual([]);
  });

  it('"Make an RFQ from it" fetches the mail WITH its attachments and reads them: a PDF-only enquiry makes an RFQ with its fields from the PDF; the model is passed; the mail\'s read state is untouched', async () => {
    const box = await mailbox();
    held.set(box, [{ id: 'pdf-1', subject: 'Enquiry', from: 'buyer@gulf-tiles.test', text: 'Please see the attached.', read: true }]);
    items.set(`${box}:pdf-1`, mailItem(box, 'pdf-1', { subject: 'Enquiry', text: 'Please see the attached.', from: 'buyer@gulf-tiles.test', pdf: true }));
    reset();
    const made = await call('POST', `/inbox/${box}/messages/pdf-1/make-rfq`, sara);
    expect(made.status).toBe(200);
    expect(log.fetched).toEqual(['pdf-1']);
    expect(log.attachments).toEqual(['enquiry.pdf']);
    expect(log.model).toContain('enquiry');
    expect(log.manage, 'the read state was not touched').toEqual([]);
    const lane = (await q<{ origin_text: string; dest_text: string; mode: string }>(`SELECT origin_text, dest_text, mode FROM rfq_lane WHERE rfq_id = $1`, [made.json.id]))[0]!;
    expect(lane).toMatchObject({ origin_text: 'Shanghai', dest_text: 'Doha', mode: 'FCL' });
    expect((await q<{ assignee_id: string }>(`SELECT assignee_id FROM rfq WHERE id = $1`, [made.json.id]))[0]!.assignee_id).toBe(sara.id);
  });

  it('the same route on a mail the sorter called ORDINARY: one call, an RFQ exists, nothing else changed (a sorter miss costs a click)', async () => {
    const box = await mailbox();
    const text = 'Hi Sara, can you tell me what 2 x 40HC from Shanghai to Doha would cost, tiles, 24 tons?';
    held.set(box, [{ id: 'ord-1', subject: 'Lunch on Thursday?', from: 'friend@elsewhere.test', text, read: true }]);
    items.set(`${box}:ord-1`, mailItem(box, 'ord-1', { subject: 'Lunch on Thursday?', text, from: 'friend@elsewhere.test' }));
    const list = (await call('GET', `/inbox/${box}/messages`, sara)).json.items[0];
    expect(list.possible).toBeUndefined(); expect(list.rfq).toBeUndefined();   // the sorter called it ordinary: no mark
    expect(await q(`SELECT 1 FROM inbound_ledger WHERE mailbox_id = $1`, [box])).toHaveLength(0);   // and nothing is stored
    reset();
    const made = await call('POST', `/inbox/${box}/messages/ord-1/make-rfq`, sara);
    expect(made.status).toBe(200);
    expect(made.json.reference).toMatch(/^RFQ-/);
    expect(log.manage).toEqual([]);
    const after = (await call('GET', `/inbox/${box}/messages`, sara)).json.items[0];
    expect(after.read).toBe(true);   // unchanged
    expect(after.rfq).toMatchObject({ id: made.json.id });   // the mail is now on its RFQ
    expect((await call('POST', `/inbox/${box}/messages/ord-1/make-rfq`, sara)).status).toBe(409);   // a second click is refused plainly
  });

  it('the list says, for each mail, whether "Make an RFQ from this mail" can work (the same check the route makes), with the one-line reason when not', async () => {
    const g = await mailbox('google'), imap = await mailbox('imap');
    held.set(g, [{ id: 'g-1', subject: 'Hello', from: 'a@b.test', text: 'x' }]);
    const inbox = Buffer.from('INBOX').toString('base64url'), archive = Buffer.from('Archive').toString('base64url');
    held.set(imap, [{ id: `${inbox}.7.1`, subject: 'In inbox', from: 'a@b.test', text: 'x' }, { id: `${archive}.7.2`, subject: 'In archive', from: 'a@b.test', text: 'x' }]);
    expect((await call('GET', `/inbox/${g}/messages`, sara)).json.items[0]).toMatchObject({ canMakeRfq: true });
    const rows = (await call('GET', `/inbox/${imap}/messages`, sara)).json.items as Array<{ subject: string; canMakeRfq: boolean; makeRfqWhy?: string }>;
    expect(rows.find((r) => r.subject === 'In inbox')).toMatchObject({ canMakeRfq: true });
    expect(rows.find((r) => r.subject === 'In archive')).toMatchObject({ canMakeRfq: false, makeRfqWhy: 'not_in_inbox' });
    expect((await call('POST', `/inbox/${imap}/messages/${archive}.7.2/make-rfq`, sara)).status).toBe(409);
  });
});
