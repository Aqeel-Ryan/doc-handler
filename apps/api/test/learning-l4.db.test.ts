// LEARNING L3/L4, round 3.5 (docs/records/LEARNING-L3-L4.md; docs/plans/LEARNING.md 3.7 to 3.10 and section 8): the real routes, services and database.
//   test 7   a number read from an image is never confirmed from history (1000 agreeing reviews, no text: still "needs you")
//   test 9   image rule 7 (a) at intake: a figure the mail's own text states with its unit is "confirmed by the mail's text"; the sentence is shown only to a person who may edit the RFQ; an edit puts it back
//   test 16  "From N earlier reviews" and "Stop recommending this" (revoke from the RFQ's step): audited; refused to the Admin and a Manager; never shown again
//   R7       the one proposed rule (assignment): shown to the Owner only, never applied, not offered when another person claimed one, when a rule exists, or when learning is paused
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { isBlank, recordReview, sealedObjectStore } from '@spot/kernel';
import { imageReadView, markImageRead } from '@spot/intake/service';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

let server: Server, base = '', A = '';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, admin: Who, sara: Who, omar: Who, mina: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && (t.startsWith('{') || t.startsWith('[')) ? JSON.parse(t) : null, text: t };
}
async function signIn(email: string): Promise<Who> {
  const si = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
type Q = (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>;
const sql = <T>(fn: (q: Q, tx: any) => Promise<T>) => withTenant(appDb(), A, (tx) => fn((s, p) => tx.query(s, p) as never, tx));

const PLACES = [['CNSHA', 'CN', 'Shanghai', '1-------'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------'], ['AEJEA', 'AE', 'Jebel Ali', '1-------'], ['INNSA', 'IN', 'Nhava Sheva', '1-------']] as const;
beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'l4-test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'L4 Freight', country: 'QA', ownerEmail: 'owner@l4.test', alsoCoordinator: false });
  A = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@l4.test'); admin = await signIn(c.adminEmail);
  for (const [email, name, role] of [['sara@l4.test', 'Sara Coordinator', 'coordinator'], ['omar@l4.test', 'Omar Coordinator', 'coordinator'], ['mina@l4.test', 'Mina Manager', 'manager']] as const) {
    const inv = await inviteVia(appDb(), A, email, role); await acceptInvite(appDb(), inv.token, name, PW);
    const w = await signIn(email); if (email.startsWith('sara')) sara = w; else if (email.startsWith('omar')) omar = w; else mina = w;
  }
});
afterAll(async () => {
  server?.close();
  setPdfRendererForTests(null);
  await sql(async (q) => { await q(`DELETE FROM lane_review`); await q(`DELETE FROM partner_route`); await q(`DELETE FROM rfq_lane`); await q(`DELETE FROM assignment_rule`); await q(`DELETE FROM company_port_alias`); }).catch((e) => console.error('CLEANUP-L4', e.message));   // bootCompany adds the starter port aliases: leaving them blocks the place tests' cleanup
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'l4-test'`).catch(() => undefined);
  await closeDbs();
});

let n = 0;
const uniq = () => `${Date.now().toString(36)}${++n}`;
const form = (o: { customer?: Record<string, unknown>; dest?: [string, string]; extra?: Record<string, unknown> } = {}) => {
  const u = uniq();
  const [destText, destLocode] = o.dest ?? ['Hamad', 'QAHMD'];
  return {
    customer: o.customer ?? { name: `L4 Trading ${u}`, email: `ahmed@l4-${u}.test`, contactName: 'Ahmed' },
    lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText, destLocode, equipment: { containerType: '40HC', count: 2 } },
    cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...(o.extra ?? {}),
  };
};
const newRfq = async (who: Who, body: Record<string, unknown>) => { const r = await call('POST', '/rfqs', who, body); expect(r.status, r.text).toBeLessThan(300); return r.json.id as string; };
const IMAGE = { fields: { goods: { evidence: '2 x 40HC tiles from Shanghai to Hamad', filename: 'photo.jpg' }, weight_kg: { evidence: 'G.W. 24000 kg', filename: 'photo.jpg' }, container_count: { evidence: '2 x 40HC', filename: 'photo.jpg' } } };
/** What the intake does for an image RFQ, with the mail's text in hand (the API's "Read an image" page has no mail text, so it never proves anything). */
const markAsIntake = (id: string, mailText: string) => sql((_q, tx) => markImageRead(tx, id, [
  { name: 'goods', value: '', evidence: IMAGE.fields.goods.evidence, attachmentId: null, filename: 'photo.jpg' },
  { name: 'weight_kg', value: '', evidence: IMAGE.fields.weight_kg.evidence, attachmentId: null, filename: 'photo.jpg' },
  { name: 'container_count', value: '', evidence: IMAGE.fields.container_count.evidence, attachmentId: null, filename: 'photo.jpg' },
], 'system:intake', { mailText }));
const fieldsOf = async (id: string, who: Who = sara) => { const r = await call('GET', `/rfqs/${id}`, who); expect(r.status, r.text).toBe(200); return r.json.imageRead.fields as Array<Record<string, any>>; };

describe('image rule 7 (a) and the groups of the image panel (tests 7 and 9)', () => {
  it('test 9: a figure the mail states with its unit is "proved" (the sentence shown to the person who works it); one the mail does not state, a word, and the same digits as a phone number are "need"', async () => {
    const id = await newRfq(sara, form({ extra: { imageRead: IMAGE } }));
    await markAsIntake(id, 'Hello,\nPlease see the attached photo. The gross weight is 24,000 kg in total.\nCall me on +974 2 40 00. Thanks');
    const f = await fieldsOf(id);
    expect(f.find((x) => x.name === 'weight_kg')).toMatchObject({ group: 'proved', proof: 'The gross weight is 24,000 kg in total.' });
    expect(f.find((x) => x.name === 'container_count')).toMatchObject({ group: 'need', proof: null });   // "2" stands only in a phone number
    expect(f.find((x) => x.name === 'goods')).toMatchObject({ group: 'need', proof: null });
    // only the sentence is kept with the field, not the mail
    const stored = await sql(async (q) => (await q(`SELECT image_read_fields FROM rfq WHERE id = $1`, [id])).rows[0]!.image_read_fields);
    expect(stored.weight_kg.proof).toEqual({ how: 'text', sentence: 'The gross weight is 24,000 kg in total.' });
    expect(JSON.stringify(stored)).not.toContain('Call me');
    // a person who may not edit the RFQ sees the group but never the sentence (like the evidence)
    const noEvidence = await sql((_q, tx) => imageReadView(tx, id, false));
    expect(noEvidence!.fields.find((x) => x.name === 'weight_kg')).toMatchObject({ group: 'proved', proof: null, evidence: '' });
    // the panel says what to look at first; it confirms nothing: partner requests still wait for the person's tick
    expect((await sql(async (q) => (await q(`SELECT image_confirmed_at FROM rfq WHERE id = $1`, [id])).rows[0]!.image_confirmed_at))).toBeNull();
    expect((await call('POST', `/rfqs/${id}/check-request`, sara, { start: true })).status).toBeGreaterThanOrEqual(400);
    // a person's edit of the figure puts it back with the rest
    expect((await call('POST', `/rfqs/${id}/confirm-image`, sara, { fields: { weight_kg: 23000 } })).status).toBe(200);
    expect((await fieldsOf(id)).find((x) => x.name === 'weight_kg')).toMatchObject({ group: 'need', proof: null });
  });

  it('test 7: a figure from an image is never confirmed from history: after 1000 agreeing reviews of it, with no text, it still needs the person; no entry is ever made of a figure', async () => {
    const seed = await newRfq(sara, form({ extra: { imageRead: IMAGE } }));
    await sql(async (_q, tx) => {
      for (let i = 0; i < 1000; i++) await recordReview(tx, { kind: 'image_figures', actor: `user:${sara.id}`, field: 'weight_kg', rfqId: seed, systemAnswer: 24000, personAnswer: 24000 });
    });
    expect(await sql(async (q) => Number((await q(`SELECT count(*) AS n FROM review_log WHERE kind = 'image_figures' AND field = 'weight_kg' AND agreed`)).rows[0]!.n))).toBeGreaterThanOrEqual(1000);
    const id = await newRfq(sara, form({ extra: { imageRead: IMAGE } }));
    await markAsIntake(id, 'Please see attached.');
    const f = await fieldsOf(id);
    for (const name of ['weight_kg', 'container_count', 'goods']) expect(f.find((x) => x.name === name), name).toMatchObject({ group: 'need', proof: null });
    expect(await sql(async (q) => (await q(`SELECT count(*)::int AS n FROM learned_entry WHERE kind = 'image_figures'`)).rows[0]!.n)).toBe(0);
    expect(((await call('GET', `/rfqs/${id}/suggestions`, sara)).json.items as Array<{ field: string }>).map((i) => i.field)).not.toContain('weight_kg');
  });
});

describe('test 16: "From N earlier reviews" and "Stop recommending this" on the RFQ\'s step', () => {
  it('a recommended value carries its count and its entry; Stop revokes it (audited), it is never shown again, and the Admin and a Manager are refused', async () => {
    const customer = { name: 'Stop Trading Co', email: 'ahmed@stop-trading.test', contactName: 'Ahmed' };
    const mk = () => newRfq(sara, form({ customer, extra: { imageRead: { fields: { goods: IMAGE.fields.goods } } } }));
    for (let i = 0; i < 3; i++) expect((await call('POST', `/rfqs/${await mk()}/confirm-image`, sara, { fields: { goods: 'Ceramic tiles' } })).status).toBe(200);
    const e = (await sql(async (q) => (await q(`SELECT id, streak FROM learned_entry WHERE kind = 'image_words' AND field = 'goods' AND value = '"Ceramic tiles"'::jsonb`)).rows[0]))!;
    let id = await mk(); while (isBlank(e.id as string, id)) id = await mk();
    const s = await call('GET', `/rfqs/${id}/suggestions`, sara);
    expect(s.json.items[0]).toMatchObject({ kind: 'image_words', target: 'image.goods', recommended: true, from: 3, entryId: e.id });
    expect((await call('POST', `/rfqs/${id}/suggestions/shown`, sara, { targets: ['image.goods'] })).status).toBe(200);
    // the Admin and a Manager cannot stop it
    expect((await call('POST', `/learning/entries/${e.id}/revoke`, admin, {})).status).toBe(403);
    expect((await call('POST', `/learning/entries/${e.id}/revoke`, mina, {})).status).toBe(403);
    // the coordinator who works the RFQ stops it
    expect((await call('POST', `/learning/entries/${e.id}/revoke`, sara, {})).status).toBe(200);
    expect(await sql(async (q) => (await q(`SELECT state, revoked_by FROM learned_entry WHERE id = $1`, [e.id])).rows[0])).toMatchObject({ state: 'revoked', revoked_by: sara.id });
    expect(await sql(async (q) => (await q(`SELECT status FROM entry_use WHERE entry_id = $1 AND rfq_id = $2`, [e.id, id])).rows[0])).toMatchObject({ status: 'undone' });
    expect(await sql(async (q) => (await q(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'learning.entry_revoked' AND entity_id = $1`, [e.id])).rows[0]!.n)).toBe(1);
    expect((await call('GET', `/rfqs/${id}/suggestions`, sara)).json.items).toEqual([]);
    // the step's button now applies nothing from it: the goods stay as read until the person answers
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true, image: { confirm: true } });
    expect(r.status, r.text).toBe(200);
    expect((await sql(async (q) => (await q(`SELECT goods FROM rfq WHERE id = $1`, [id])).rows[0]!.goods))).toBe('Tiles');
    // and later reviews do not bring it back
    for (let i = 0; i < 3; i++) expect((await call('POST', `/rfqs/${await mk()}/confirm-image`, sara, { fields: { goods: 'Ceramic tiles' } })).status).toBe(200);
    const next = await mk();
    expect((await call('GET', `/rfqs/${next}/suggestions`, sara)).json.items).toEqual([]);
  });
});

describe('the one proposed rule (R7): assignment, shown to the Owner, never applied', () => {
  /** An unassigned RFQ of this lane, claimed by `who` (through the web). */
  const claimed = async (who: Who, dest: [string, string]) => {
    const id = await newRfq(omar, form({ dest }));
    await sql(async (q) => { await q(`UPDATE rfq SET assignee_id = NULL, assigned_how = NULL WHERE id = $1`, [id]); });
    const r = await call('POST', `/rfqs/${id}/claim`, who, {});
    expect(r.status, r.text).toBe(200);
    return id;
  };
  const proposals = async (who: Who = owner) => { const r = await call('GET', '/settings/assignment-rules', who); return { status: r.status, list: (r.json?.proposals ?? []) as Array<Record<string, any>> }; };

  it('five claims of FCL CN -> AE by one person make a proposal for the Owner; four do not; nothing is applied; a coordinator and the Admin do not see it', async () => {
    for (let i = 0; i < 4; i++) await claimed(sara, ['Jebel Ali', 'AEJEA']);
    expect((await proposals()).list.filter((p) => p.destCountry === 'AE')).toEqual([]);
    await claimed(sara, ['Jebel Ali', 'AEJEA']);
    expect((await proposals()).list.filter((p) => p.destCountry === 'AE')).toEqual([{ mode: 'FCL', originCountry: 'CN', destCountry: 'AE', assigneeId: sara.id, assigneeName: 'Sara Coordinator', claims: 5 }]);
    // never applied: no rule exists, and the next unassigned RFQ of that kind stays unassigned
    expect(await sql(async (q) => (await q(`SELECT count(*)::int AS n FROM assignment_rule`)).rows[0]!.n)).toBe(0);
    for (const who of [sara, admin, mina]) expect((await proposals(who)).status).toBe(403);
    // learning paused: no proposal
    expect((await call('PUT', '/learning/pause', owner, { paused: true })).status).toBe(200);
    expect((await proposals()).list).toEqual([]);
    expect((await call('PUT', '/learning/pause', owner, { paused: false })).status).toBe(200);
    // the Owner accepts it the ordinary way: saving the rules (audited); then it is not proposed again
    expect((await call('PUT', '/settings/assignment-rules', owner, [{ mode: 'FCL', originCountry: 'CN', destCountry: 'AE', assigneeId: sara.id, enabled: false }])).status).toBe(200);
    expect((await proposals()).list.filter((p) => p.destCountry === 'AE')).toEqual([]);
  });

  it('not proposed when another person claimed one of that kind, or when the claims were passed on', async () => {
    for (let i = 0; i < 5; i++) await claimed(sara, ['Nhava Sheva', 'INNSA']);
    expect((await proposals()).list.filter((p) => p.destCountry === 'IN')).toHaveLength(1);
    await claimed(omar, ['Nhava Sheva', 'INNSA']);
    expect((await proposals()).list.filter((p) => p.destCountry === 'IN')).toEqual([]);
    // CN -> QA: five claims, but one was passed on afterwards: four count
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await claimed(omar, ['Hamad', 'QAHMD']));
    expect((await proposals()).list.filter((p) => p.destCountry === 'QA')).toHaveLength(1);
    expect((await call('POST', `/rfqs/${ids[0]}/pass-on`, omar, { toUserId: sara.id })).status).toBeLessThan(300);
    expect((await proposals()).list.filter((p) => p.destCountry === 'QA')).toEqual([]);
  });
});
