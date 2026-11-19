import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import type { Out } from '../src/modules/whatsapp/client.ts';
import { handleIncoming } from '../src/modules/whatsapp/handle.ts';

/** WhatsApp through the real routes: link a number with a one-time code, then ask as that person (sales@ or operations@). */
const run = randomUUID().slice(0, 8);
let db: Db, T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let deps: ReturnType<typeof testDeps>;
let S: Client, P: Client, O: Client;
const sent: Array<{ to: string; o: Out }> = [];
const send = async (to: string, o: Out) => { sent.push({ to, o }); return true; };
const phone = () => `9745${Math.floor(1e7 + Math.random() * 9e7)}`;
const say = async (from: string, text?: string, buttonId?: string) => {
  sent.length = 0;
  await handleIncoming(deps, { id: `wamid.${randomUUID()}`, from, text, buttonId, phoneNumberId: null }, send);
  return sent.map((s) => s.o);
};
const texts = (outs: Out[]) => outs.map((o) => o.text).join('\n');
const link = async (c: Client, from: string) => {
  const r = await c.post('/whatsapp/link-code');
  expect(r.status).toBe(200);
  const outs = await say(from, `link ${r.body.code}`);
  expect(texts(outs)).toContain('Linked to MARSA as');
};

beforeAll(async () => {
  Object.assign(process.env, { WA_PHONE_NUMBER_ID: '111', WA_TOKEN: 't', WA_VERIFY_TOKEN: 'verify-me', WA_APP_SECRET: 'secret', WEB_ORIGIN: 'https://marsa.example' });
  db = await setupDb();
  T = await newTenant(db, 'WhatsappApi');
  deps = testDeps(db);
  api = await startApi(deps);
  const mk = async (role: 'owner' | 'staff', department?: 'sales' | 'operations') => new Client(api.base).signIn((await newUser(db, T, role, { department, scope: 'all', email: `${department ?? role}.${run}@example.test` })).email);
  O = await mk('owner'); S = await mk('staff', 'sales'); P = await mk('staff', 'operations');
  expect((await O.post('/shipments', { reference: `MRS-${run}`, direction: 'import' })).status).toBeLessThan(300);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('linking', () => {
  it('a code links a number to the person who made it, once', async () => {
    const r = await S.post('/whatsapp/link-code');
    const a = phone(), b = phone();
    expect(texts(await say(a, r.body.code))).toContain('Linked to MARSA as');
    expect(texts(await say(b, `link ${r.body.code}`))).toContain('did not work');
    expect((await S.get('/whatsapp')).body).toMatchObject({ configured: true, linked: { phone_tail: a.slice(-4) } });
    expect((await S.post('/whatsapp/unlink')).body).toEqual({ ok: true });
    expect(texts(await say(a, 'hi'))).toContain('not linked');
  });
  it('a wrong code, and a stranger, get a pointer and nothing else', async () => {
    expect(texts(await say(phone(), 'link ABCD-EFGH'))).toContain('did not work');
    expect(texts(await say(phone(), 'status MRS-1'))).toContain('not linked');
  });
  it('a new number replaces the old one: one person, one number', async () => {
    const a = phone(), b = phone();
    await link(P, a); await link(P, b);
    expect(texts(await say(a, 'hi'))).toContain('not linked');
    expect(texts(await say(b, 'hi'))).toContain('Hi ');
  });
  it('the same message id is answered once', async () => {
    const a = phone(); await link(S, a);
    const id = `wamid.${randomUUID()}`;
    sent.length = 0;
    await handleIncoming(deps, { id, from: a, text: 'hi', phoneNumberId: null }, send);
    await handleIncoming(deps, { id, from: a, text: 'hi', phoneNumberId: null }, send);
    expect(sent).toHaveLength(1);
  });
});

describe('asking as operations@ and sales@', () => {
  let pPhone: string, sPhone: string;
  beforeAll(async () => { pPhone = phone(); sPhone = phone(); await link(P, pPhone); await link(S, sPhone); });

  it('status of a shipment answers in a sentence and offers the shipment link', async () => {
    const outs = await say(pPhone, `/status MRS-${run}`);
    expect(outs[0]).toMatchObject({ kind: 'buttons' });
    expect(outs[0]!.text).toContain(`MRS-${run} ·`);
    expect(outs[0]!.text).toContain('No problems.');
    const open = (outs[0] as Extract<Out, { kind: 'buttons' }>).buttons.find((b) => b.title === 'Open shipment')!;
    const link2 = await say(pPhone, undefined, open.id);
    expect(link2[0]).toMatchObject({ kind: 'link', url: expect.stringMatching(/^https:\/\/marsa\.example\/shipments\//) });
  });
  it('hi gives the menu; Status lists open shipments; choosing one gives its summary with Open shipment', async () => {
    const menu = await say(pPhone, 'hi');
    expect(menu[0]).toMatchObject({ kind: 'list' });
    expect((menu[0] as Extract<Out, { kind: 'list' }>).rows.map((r) => r.id)).toEqual(['status', 'jobs', 'review']);
    const list = (await say(pPhone, undefined, 'status'))[0] as Extract<Out, { kind: 'list' }>;
    expect(list.kind).toBe('list');
    const row = list.rows.find((r) => r.title === `MRS-${run}`)!;
    expect(row).toBeTruthy();
    expect((await say(pPhone, '1'))[0]).toMatchObject({ kind: 'list' });
    const card = (await say(pPhone, undefined, row.id))[0] as Extract<Out, { kind: 'buttons' }>;
    expect(card.text).toContain(`MRS-${run} ·`);
    expect(card.buttons.map((b) => b.title)).toContain('Open shipment');
  });
  it('sales does not review document values; operations may', async () => {
    expect(texts(await say(sPhone, 'review'))).toContain('not part of your work');
    expect(texts(await say(pPhone, 'review'))).toMatch(/Nothing to confirm|with something to confirm/);
  });
  it('jobs lists the queue of the person, not the company', async () => {
    const j = await S.post('/jobs', { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' });
    expect(j.status).toBeLessThan(300);
    expect(texts(await say(sPhone, 'jobs'))).toContain(j.body.reference);
    expect(texts(await say(pPhone, 'jobs'))).not.toContain(j.body.reference);
    expect(texts(await say(sPhone, j.body.reference))).toContain('Argus');
    expect(texts(await say(pPhone, j.body.reference))).toContain('found nothing');
  });
  it('unlink from chat disconnects the number', async () => {
    const a = phone(); await link(O, a);
    expect(texts(await say(a, 'unlink'))).toContain('Unlinked');
    expect(texts(await say(a, 'hi'))).toContain('not linked');
  });
});

describe('the webhook', () => {
  it('verifies with the verify token and refuses unsigned posts', async () => {
    expect((await fetch(`${api.base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`)).status).toBe(200);
    expect((await fetch(`${api.base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`)).status).toBe(403);
    const r = await fetch(`${api.base}/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"entry":[]}' });
    expect(r.status).toBe(401);
  });
});
