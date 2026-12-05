import 'reflect-metadata';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import type { Server } from 'node:http';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { handleInbound } from '@spot/intake/service';
import type { ImageEnquiryResult, InboundMail } from '@spot/intake';
import type { MailItem } from '@spot/mail';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { partnerReplyHook } from '../../worker/src/intake.ts';
import { createApp } from '../src/app.module.ts';
import { fakeMailEnabled } from '../src/modules/rfqs/fake-mail.ts';

type Who = { cookie: string; csrf: string; id: string };
let server: Server, base = '', tenant = '';
let owner: Who, sara: Who, omar: Who;
let commonBox = '', saraBox = '';
const PW = 'correct-horse-battery';

// the spy store: every call is written down. Nothing of a customer's may ever reach it.
const puts: string[] = [];
const store = { put: async (key: string) => { puts.push(key); }, get: async () => { throw new Error('no'); }, ensureReady: async () => undefined, delete: async () => undefined } as never;
let infected = false;
const scans: number[] = [];
const scanner = { id: 'spy', scan: async (b: Uint8Array) => { scans.push(b.length); return infected ? { clean: false, result: 'clean' as const, signature: 'Eicar' } : { clean: true, result: 'clean' as const }; } };

const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const mailbox = new Map<string, Uint8Array | 'gone' | 'down'>();   // provider id -> what the mailbox holds under photo.jpg
const fetches: string[] = [];
const fetchOriginal = async (_db: unknown, _mb: string, providerId: string): Promise<MailItem | null> => {
  fetches.push(providerId);
  const m = mailbox.get(providerId);
  if (m === 'down') throw new Error('imap down');
  if (!m || m === 'gone') return null;
  return { attachments: [{ filename: 'photo.jpg', mime: 'image/jpeg', size: m.length, inline: false, bytes: async () => m }] } as unknown as MailItem;
};

const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const bytes = new Uint8Array(await r.arrayBuffer());
  const json = (r.headers.get('content-type') ?? '').includes('json') ? JSON.parse(Buffer.from(bytes).toString() || 'null') : null;
  return { status: r.status, json, bytes, headers: r.headers };
}
async function signIn(email: string): Promise<Who> {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}

const LINE = 'Please quote 2 x 40HC tiles from Shanghai to Hamad FOB';
const field = (name: string, value: string | number) => ({ name, value, evidence: LINE, attachmentId: 'photo.jpg', filename: 'photo.jpg' }) as never;
const READ: ImageEnquiryResult = {
  kind: 'read', files: [{ id: 'photo.jpg', filename: 'photo.jpg', status: 'read', reason: null }], notes: [],
  read: {
    facts: { mode: 'FCL', originText: 'Shanghai', destText: 'Hamad', containerType: '40HC', containerSize: '40', containerCount: 2, goods: 'tiles', incoterm: 'FOB', customerName: 'Gulf Tiles LLC' },
    dangerousGoods: false, reefer: false, parties: [], evidenceText: LINE, readFromImage: true, confidence: 'unsure',
    fields: [field('origin', 'Shanghai'), field('destination', 'Hamad'), field('goods', 'tiles')],
  },
};
let seq = 0;
/** A customer's image-only mail, taken in the way the worker does it, with the spy store behind the partner-reply hook. */
async function arrive(box: string, content: Uint8Array | 'gone' | 'down' = JPG, extra: Partial<InboundMail> = {}) {
  const providerId = `att-${++seq}`;
  if (box === saraBox) await withTenant(appDb(), tenant, async (tx) => {   // a personal mailbox's pictures are read only for a contact we know
    const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), $1, $1) RETURNING id`, [`known ${seq}`])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Buyer', $2)`, [cust, `buyer${seq}@gulf-tiles.test`]);
  });
  mailbox.set(providerId, content);
  const mail: InboundMail = {
    mailboxId: box, providerId, messageId: `<att${seq}@test>`, inReplyTo: [], references: [], threadKey: null, from: { address: `buyer${seq}@gulf-tiles.test`, name: 'Gulf Tiles' }, replyTo: null,
    to: ['rfq@att.test'], cc: [], subject: `Shipment quote request ${seq}`, receivedAt: new Date(), text: 'See attached.', attachments: [{ filename: 'photo.jpg', mime: 'image/jpeg', bytes: JPG }], senderCheck: { verified: true }, ...extra,
  };
  const out = await handleInbound(appDb(), tenant, mail, { reader: null, readImages: async () => READ, onLinkedMail: partnerReplyHook({ reader: null, files: { store, scanner } }) });
  return { out, providerId, mail };
}
async function rfqFrom(box: string, content?: Uint8Array | 'gone' | 'down') {
  const { out } = await arrive(box, content);
  if (out.outcome !== 'rfq') throw new Error(JSON.stringify(out));
  await withTenant(appDb(), tenant, (tx) => tx.query(`UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [out.rfqId, sara.id]));
  return out.rfqId;
}
const view = (id: string, who: Who | undefined, file = 'photo.jpg') => call('GET', `/rfqs/${id}/image-attachment?file=${encodeURIComponent(file)}`, who);

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: fetchOriginal as never, scanner, files: { store, scanner } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Attachment Freight', country: 'QA', ownerEmail: 'owner@att.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@att.test');
  for (const [email, name] of [['sara@att.test', 'Sara Coordinator'], ['omar@att.test', 'Omar Coordinator']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
  }
  sara = await signIn('sara@att.test'); omar = await signIn('omar@att.test');
  await withTenant(appDb(), tenant, async (tx) => {
    const mb = async (userId: string, kind: string, addr: string) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'imap', $3) RETURNING id`, [userId, kind, addr])).rows[0].id as string;
    commonBox = await mb(owner.id, 'common', 'rfq@att.test');
    saraBox = await mb(sara.id, 'personal', 'sara@att.test');
  });
});
beforeEach(() => { infected = false; });
afterAll(async () => {
  server?.close();
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

const audits = async (id: string) => withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT actor FROM audit_entry WHERE action = 'rfq.attachment_viewed' AND entity_id = $1`, [id])).rows.map((r) => r.actor as string));

describe('the attachment beside the values read', () => {
  it('common mailbox: streamed to someone who sees the RFQ, with locked-down headers, scanned, and who looked is recorded', async () => {
    const id = await rfqFrom(commonBox);
    expect((await call('GET', `/rfqs/${id}`, sara)).json.imageRead.fromMailbox).toBe(true);
    const before = scans.length;
    const r = await view(id, sara);
    expect(r.status).toBe(200);
    expect(Buffer.from(r.bytes)).toEqual(Buffer.from(JPG));
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect(r.headers.get('content-disposition')).toMatch(/^inline; filename\*=UTF-8''photo\.jpg$/);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('content-security-policy')).toContain('sandbox');
    expect(scans.length).toBe(before + 1);
    expect((await view(id, omar)).status).toBe(404);   // another coordinator: the RFQ is not theirs
    expect((await view(id, owner)).status).toBe(404);
    expect((await audits(id)).sort()).toEqual([`user:${sara.id}`]);
  });

  it("a personal mailbox: only its owner; anyone else, an unseen RFQ, an unknown file or an unknown RFQ all answer the same 404 and the mailbox is not touched", async () => {
    const id = await rfqFrom(saraBox);
    expect((await view(id, sara)).status).toBe(200);
    const n = fetches.length;
    const refused = [await view(id, owner), await view(id, omar), await view(id, sara, 'other.jpg'), await view('00000000-0000-0000-0000-000000000000', sara)];
    for (const r of refused) { expect(r.status).toBe(404); expect(r.json.error.code).toBe('not_found'); }
    expect((await view(id, undefined)).status).toBe(401);
    const unseen = await rfqFrom(commonBox);
    expect((await view(unseen, omar)).status).toBe(404);   // the common mailbox does not open an RFQ the person cannot see
    expect(fetches.length).toBe(n);
    expect(await audits(id)).toEqual([`user:${sara.id}`]);
  });

  it('not reachable (gone or the mailbox failing): 404 mail_gone and nothing recorded', async () => {
    for (const content of ['gone', 'down'] as const) {
      const id = await rfqFrom(commonBox, content);
      const r = await view(id, sara);
      expect(r.status).toBe(404);
      expect(r.json.error.code).toBe('mail_gone');
      expect(await audits(id)).toEqual([]);
    }
  });

  it('not a picture or PDF by its bytes (HTML or SVG named .jpg), too large, or refused by the scan: never served', async () => {
    for (const text of ['<html><script>alert(1)</script></html>', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>']) {
      const r = await view(await rfqFrom(commonBox, new Uint8Array(Buffer.from(text))), sara);
      expect(r.status).toBe(415);
      expect(r.json.error.code).toBe('not_viewable');
    }
    const big = new Uint8Array(15 * 1024 * 1024 + 1); big.set(JPG);
    expect((await view(await rfqFrom(commonBox, big), sara)).status).toBe(413);
    const id = await rfqFrom(commonBox);
    infected = true;
    expect((await view(id, sara)).json.error.code).toBe('refused_malware');
    const pdf = await rfqFrom(commonBox, new Uint8Array(Buffer.from('%PDF-1.4\n%%EOF')));
    infected = false;
    expect((await view(pdf, sara)).headers.get('content-type')).toBe('application/pdf');
  });

  it('the fake mail fetch of the browser tests is never on in production', () => {
    expect(fakeMailEnabled({ E2E_FAKE_MAIL: '1', NODE_ENV: 'production' })).toBe(false);
    expect(fakeMailEnabled({})).toBe(false);
  });
});

describe('no customer file reaches the object store', () => {
  it('image mail in, a second mail on the same thread, view, confirm, and Read an image: zero puts', async () => {
    puts.length = 0;
    const { out, mail } = await arrive(commonBox);
    if (out.outcome !== 'rfq') throw new Error(JSON.stringify(out));
    const later = await arrive(commonBox, JPG, { from: mail.from, inReplyTo: [mail.messageId!], references: [mail.messageId!], subject: `Re: ${mail.subject}` });
    expect(later.out).toMatchObject({ outcome: 'handled', rfqId: out.rfqId });
    expect((await view(out.rfqId, owner)).status).toBe(200);
    expect((await call('POST', `/rfqs/${out.rfqId}/confirm-image`, owner, {})).status).toBe(200);
    expect((await call('POST', '/rfqs/read-image', owner, { files: [{ filename: 'upload.jpg', base64: Buffer.from(JPG).toString('base64') }] })).status).toBe(200);
    expect(puts).toEqual([]);
  });

  it('the code a customer image passes through does not import the storage package', () => {
    const root = resolve(import.meta.dirname, '../../..');
    const files = (p: string): string[] => (statSync(p).isDirectory() ? readdirSync(p).flatMap((f) => files(join(p, f))) : [p]);
    const path = ['packages/intake/src', 'packages/vision/src', 'packages/mail/src', 'apps/api/src/modules/rfqs', 'apps/api/src/modules/inbox', 'apps/web/components/features/rfqs'].flatMap((p) => files(join(root, p)));
    expect(path.length).toBeGreaterThan(20);
    expect(path.filter((f) => /['"](@spot\/storage|[./]*\/storage\/src)/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});
