/**
 * EV1, must have 3: a status snapshot. Only the spec points no verify run covers; the rest is referenced:
 *   "status MRS-4448" / "MRS-4448", counts only, every number in the record, Confirm values to the web: wa-chat.db (V-CHAT3)
 *   the snapshot after forwarded documents are read, once: wa-push-accept.db (V-CHAT5)
 *   the type question (2 likeliest + Other, finding.resolve, on the timeline): wa-typecard.db (V-CHAT4)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as access from '@marsa/access';
import * as channels from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import { fixtureNumber, setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { post, push, rows, start, WEB } from './wa-harness.ts';
import { webhook } from '../../../fixtures/agent-cases/whatsapp/webhooks.ts';
import { handleInbound } from '../src/index.ts';
import { parseWebhook } from '@marsa/channels';

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

describe('Must have 3: a status snapshot', () => {
  it('"Who gets it": only the person who forwarded the documents', async () => {
    const r = await start(db, 'intake');
    const colleague = r.s.companies.a!.users.colleague!;
    const f = r.s.files['MRS-4448_invoice.png']!;
    const body = webhook('document', { waId: colleague.addresses.whatsapp!.slice(1), profileName: colleague.displayName, wamid: 'wamid.colleague.1', timestamp: String(Math.floor(r.s.now.getTime() / 1000)),
      caption: 'MRS-4448', filename: f.filename, mimeType: f.mimeType, sha256: f.sha256, mediaId: f.mediaId });
    for (const m of parseWebhook(body)) await handleInbound(r.s.deps, r.phone, m, r.opts);
    await post(r, 'text', { text: 'Hi' }); // the owner's chat is open too
    await push(r, 5000, 'a', 'colleague');
    await rows(r, `UPDATE document SET status = 'applied' WHERE shipment_id = $1`, [r.s.companies.a!.shipments['MRS-4448']!.id]);
    await push(r, 20_000, 'a', 'colleague');
    await push(r, 20_000, 'a', 'owner');
    const snaps = r.phone.sent.filter((x) => x.msg.type === 'card' && x.msg.buttons.some((b) => b.id.startsWith('snap:')));
    expect(snaps.map((x) => x.to)).toEqual([colleague.addresses.whatsapp]);
  });

  it('a shipment the person may not see reads exactly like one that does not exist', async () => {
    const r = await start(db, 'snapshot');
    const T = r.T;
    const u = await withTenant(db, T, (tx) => access.createUser(tx, { email: `assigned.${T.slice(0, 8)}@wa-fixture.test`, displayName: 'Assigned Sample', role: 'documentation', password: 'synthetic fixture password', scope: 'assigned' }, 'system:test'));
    const number = fixtureNumber(T, 'assigned');
    await withTenant(db, T, (tx) => channels.upsertPersonChannel(tx, { userId: u, kind: 'whatsapp', address: number, verified: true, actor: 'system:test', now: r.s.now }));
    await post(r, 'text', { text: 'status MRS-4448' }, {}, number);
    await post(r, 'text', { text: 'status MRS-4999' }, {}, number);
    expect(r.phone.texts()).toEqual(['MRS-4448: no shipment with this reference.', 'MRS-4999: no shipment with this reference.']);
  });

  it('Open shipment answers with a link to the shipment on the web', async () => {
    const r = await start(db, 'snapshot');
    await post(r, 'text', { text: 'MRS-4448' });
    const snap = r.phone.sent[0]!;
    const open = (snap.msg as { buttons: { id: string; title: string }[] }).buttons.find((b) => b.title === 'Open shipment')!;
    await post(r, 'button-reply', { buttonId: open.id, buttonTitle: open.title, contextId: snap.providerMessageId });
    expect(r.phone.sent.at(-1)!.msg).toEqual({ type: 'link', text: 'MRS-4448 · The shipment on the web.', label: 'Open shipment', url: `${WEB}/shipments/${r.s.companies.a!.shipments['MRS-4448']!.id}` });
  });
});
