/**
 * Acceptance through the API (V-CH5, V-WEB4, V-CHAT7, V-CORR5, and Accept on the web's choose route): the fixture
 * cases in fixtures/agent-cases/whatsapp, an in-process API on a loopback port, people signed in with their own
 * sessions. Files reach the unfiled list the way the chat puts them there (receiveFile, then "File it later").
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as access from '@marsa/access';
import * as agent from '@marsa/agent';
import { decideBatch, receiveFile, settleBatch, type IntakeWho } from '@marsa/agent';
import * as channels from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import * as consistency from '@marsa/module-consistency';
import { storedCrops } from '@marsa/platform';
import { Client, startApi } from './helpers.ts';
import { fixtureNumber, seedCase, setupDb, type Seeded } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { decodePng, fileBytes, MIME, pixelBox, sha256 } from '../../../fixtures/agent-cases/whatsapp/files.ts';

const kit = { access, channels, consistency, agent };
const PASSWORD = 'synthetic fixture password';
let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

const A = (s: Seeded) => s.companies[s.case.companies[0]!.key]!;
const rows = async (s: Seeded, sql: string, args: unknown[] = []) => withTenant(db, A(s).tenantId, async (tx) => (await tx.query(sql, args)).rows);

async function whoFor(s: Seeded, userId: string, scope: 'all' | 'assigned' = 'all'): Promise<IntakeWho> {
  const ch = await withTenant(db, A(s).tenantId, (tx) => channels.channelForUser(tx, userId, 'whatsapp'));
  return { tenantId: A(s).tenantId, ch: ch!, userId, scope };
}

/** One file forwarded with no caption, then "File it later on the web": it lands on the person's unfiled list. */
async function forwardForLater(s: Seeded, who: IntakeWho, name: string, bytes: Uint8Array, mimeType: string, at: Date) {
  const media = { fetch: async () => ({ bytes, mimeType }) };
  const r = await receiveFile(s.deps, who, { providerMessageId: `wamid.${randomUUID()}`, at, content: { type: 'file', mediaId: `m.${name}`, filename: name, mimeType, caption: null } }, { media, now: at });
  const key = r.batchKey!;
  await settleBatch(s.deps, who, key, { now: new Date(at.getTime() + 4000) });
  await decideBatch(s.deps, who, key, 'later', { now: new Date(at.getTime() + 5000) });
  return (await rows(s, `SELECT id, state FROM chat_intake WHERE batch_key = $1 ORDER BY received_at`, [key]))[0] as { id: string; state: string };
}
const png = (n: number) => fileBytes({ kind: 'png', width: 120, height: 160, boxes: [{ bbox: { x0: 0.1, y0: 0.1 * n, x1: 0.9, y1: 0.1 * n + 0.05 } }] });

describe('V-CH5 / V-WEB4 / V-CHAT7: the unfiled list and filing one file', () => {
  let s: Seeded;
  let api: Awaited<ReturnType<typeof startApi>>;
  let owner: Client, colleague: Client, assigned: Client;
  const ids: Record<string, string> = {};
  let assignedUser = '';

  beforeAll(async () => {
    s = await seedCase(db, kit, 'intake-no-caption');
    const T = A(s).tenantId;
    // An operations person who sees only the shipments they are on, with their own number.
    const email = `assigned.${T.slice(0, 8)}@wa-fixture.test`;
    assignedUser = await withTenant(db, T, (tx) => access.createUser(tx, { email, displayName: 'Assigned Sample', role: 'operations', password: PASSWORD, scope: 'assigned', verified: true }, 'system:test'));
    await withTenant(db, T, (tx) => channels.upsertPersonChannel(tx, { userId: assignedUser, kind: 'whatsapp', address: fixtureNumber(T, 'assigned'), verified: true, actor: 'system:test', now: s.now }));

    const t = (sec: number) => new Date(s.now.getTime() + sec * 1000);
    const ownerWho = await whoFor(s, A(s).users.owner!.id);
    ids.mine = (await forwardForLater(s, ownerWho, 'scan_0042.png', s.files['scan_0042.png']!.bytes, MIME.png, t(0))).id;
    ids.mine2 = (await forwardForLater(s, ownerWho, 'scan_0044.png', png(3), MIME.png, t(120))).id;
    const sheet = fileBytes({ kind: 'xlsx', tag: 'unfiled route sheet' });
    const media = { fetch: async () => ({ bytes: sheet, mimeType: MIME.xlsx }) };
    const r = await receiveFile(s.deps, ownerWho, { providerMessageId: `wamid.${randomUUID()}`, at: t(240), content: { type: 'file', mediaId: 'm.sheet', filename: 'MRS-4448_manifest.xlsx', mimeType: MIME.xlsx, caption: null } }, { media, now: t(240) });
    ids.sheet = (await rows(s, `SELECT id FROM chat_intake WHERE batch_key = $1`, [r.batchKey]))[0].id;
    ids.theirs = (await forwardForLater(s, await whoFor(s, A(s).users.colleague!.id), 'colleague_scan.png', png(5), MIME.png, t(360))).id;
    ids.assigned = (await forwardForLater(s, await whoFor(s, assignedUser, 'assigned'), 'assigned_scan.png', png(7), MIME.png, t(480))).id;

    api = await startApi(s.deps);
    owner = await new Client(api.base).signIn(A(s).users.owner!.email, PASSWORD);
    colleague = await new Client(api.base).signIn(A(s).users.colleague!.email, PASSWORD);
    assigned = await new Client(api.base).signIn(email, PASSWORD);
  });
  afterAll(async () => api?.close());

  const fileOn = (c: Client, intakeId: string, ref: string | null) => c.post(`/whatsapp/unfiled/${intakeId}/file`, { shipment_id: ref ? A(s).shipments[ref]!.id : randomUUID() });

  it('the list holds only the person\'s own forwards, names and types only', async () => {
    const r = await owner.get('/whatsapp/unfiled');
    expect(r.status).toBe(200);
    expect(r.body.files.map((f: { filename: string }) => f.filename).sort()).toEqual(['MRS-4448_manifest.xlsx', 'scan_0042.png', 'scan_0044.png']);
    expect(Object.keys(r.body.files[0]).sort()).toEqual(['caption', 'filename', 'id', 'mime_type', 'received_at', 'size_bytes']);
    expect(JSON.stringify(r.body)).not.toMatch(/tenants\/|[0-9a-f]{64}/); // no object key, no hash
    expect((await colleague.get('/whatsapp/unfiled')).body.files.map((f: { filename: string }) => f.filename)).toEqual(['colleague_scan.png']);
  });

  it('someone else\'s file is a 404 with the same body as a missing one, and is audited', async () => {
    const theirs = await fileOn(owner, ids.theirs!, 'MRS-4446');
    const missing = await owner.post(`/whatsapp/unfiled/${randomUUID()}/file`, { shipment_id: A(s).shipments['MRS-4446']!.id });
    expect(theirs.status).toBe(404);
    expect(theirs.body).toEqual(missing.body);
    expect((await rows(s, `SELECT state FROM chat_intake WHERE id = $1`, [ids.theirs]))[0].state).toBe('unfiled');
    expect((await rows(s, `SELECT data->>'code' AS code FROM audit_entry WHERE action = 'chat.intake_file_refused' AND entity_id = $1`, [ids.theirs])).map((x) => x.code)).toEqual(['not_yours']);
  });

  it('a shipment the person cannot see is a 404 with the same body as a missing shipment', async () => {
    const hidden = await fileOn(assigned, ids.assigned!, 'MRS-4446');
    const missing = await fileOn(assigned, ids.assigned!, null);
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
    expect((await rows(s, `SELECT state FROM chat_intake WHERE id = $1`, [ids.assigned]))[0].state).toBe('unfiled');
    expect((await rows(s, `SELECT data->>'code' AS code FROM audit_entry WHERE action = 'chat.intake_file_refused' AND entity_id = $1 ORDER BY at, id`, [ids.assigned])).map((x) => x.code))
      .toEqual(['shipment_not_visible', 'shipment_not_found']);
  });

  it('a spreadsheet is a 422 and stays on the list', async () => {
    const r = await fileOn(owner, ids.sheet!, 'MRS-4446');
    expect(r.status).toBe(422);
    expect((await rows(s, `SELECT state FROM chat_intake WHERE id = $1`, [ids.sheet]))[0].state).toBe('unfiled');
  });

  it('filing goes through the upload path with source whatsapp; filing it again is a 409', async () => {
    const r = await fileOn(owner, ids.mine!, 'MRS-4446');
    expect(r.status).toBe(200);
    const doc = await rows(s, `SELECT d.shipment_id, e.source, v.content_sha256 FROM document d JOIN document_version v ON v.document_id = d.id JOIN ingest_envelope e ON e.id = v.envelope_id WHERE d.id = $1`, [r.body.documentId]);
    expect(doc).toEqual([{ shipment_id: A(s).shipments['MRS-4446']!.id, source: 'whatsapp', content_sha256: s.files['scan_0042.png']!.sha256 }]);
    expect((await rows(s, `SELECT state, document_id FROM chat_intake WHERE id = $1`, [ids.mine]))[0]).toEqual({ state: 'filed', document_id: r.body.documentId });
    expect(s.deps.jobs).toContain('extract');
    expect((await rows(s, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'chat.intake_filed' AND entity_id = $1`, [ids.mine]))[0].n).toBe(1);
    const again = await fileOn(owner, ids.mine!, 'MRS-4446');
    expect(again.status).toBe(409);
    expect((await owner.get('/whatsapp/unfiled')).body.files.map((f: { filename: string }) => f.filename).sort()).toEqual(['MRS-4448_manifest.xlsx', 'scan_0044.png']);
  });

  it('chat\'s fileUnfiled refuses the same cases against Postgres, each audited chat.intake_file_refused (V-CHAT7)', async () => {
    const who = await whoFor(s, A(s).users.owner!.id);
    const now = new Date(s.now.getTime() + 600_000);
    expect(await agent.fileUnfiled(s.deps, who, ids.theirs!, A(s).shipments['MRS-4445']!.id, { now })).toMatchObject({ refused: 'not_yours', status: 404 });
    expect(await agent.fileUnfiled(s.deps, who, ids.mine!, A(s).shipments['MRS-4445']!.id, { now })).toMatchObject({ refused: 'already_filed', status: 409 });
    const filed = await agent.fileUnfiled(s.deps, who, ids.mine2!, A(s).shipments['MRS-4445']!.id, { now });
    expect(filed).toHaveProperty('documentId');
    const codes = (await rows(s, `SELECT entity_id, data->>'code' AS code FROM audit_entry WHERE action = 'chat.intake_file_refused' AND at >= $1`, [new Date(Date.now() - 60_000)]));
    expect(codes.map((c) => c.code)).toEqual(expect.arrayContaining(['not_yours', 'already_filed']));
  });
});

describe('Accept on the web\'s choose route', () => {
  it('needs finding.resolve; the owner\'s Accept replaces once; a second Accept is a 409', async () => {
    const s = await seedCase(db, kit, 'correction-one-change');
    s.deps.queue.handler = async (job) => { s.deps.jobs.push(job.type); await consistency.handleJob(s.deps, job); };
    const T = A(s).tenantId;
    const viewerEmail = `viewer.${T.slice(0, 8)}@wa-fixture.test`;
    await withTenant(db, T, (tx) => access.createUser(tx, { email: viewerEmail, displayName: 'Viewer Sample', role: 'viewer', password: PASSWORD, verified: true }, 'system:test'));
    const api = await startApi(s.deps);
    try {
      const proposalId = A(s).corrections['pl-v2']!.proposalId!;
      const cardId = s.card(`replace:${proposalId}`);
      const viewer = await new Client(api.base).signIn(viewerEmail, PASSWORD);
      expect((await viewer.post(`/decisions/cards/${cardId}/choose`, { option: 'accept', via: 'web' })).status).toBe(403);
      const owner = await new Client(api.base).signIn(A(s).users.owner!.email, PASSWORD);
      const r = await owner.post(`/decisions/cards/${cardId}/choose`, { option: 'accept', via: 'web' });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ status: 'chosen', effect: { effect: 'replaced', version: 2 } });
      expect((await owner.post(`/decisions/cards/${cardId}/choose`, { option: 'accept', via: 'web' })).status).toBe(409);
      const target = A(s).shipments['MRS-4448']!.docs.pl!.documentId;
      expect((await rows(s, `SELECT count(*)::int AS n FROM document_version WHERE document_id = $1`, [target]))[0].n).toBe(2);
      expect((await rows(s, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'document.replacement_replace'`))[0].n).toBeLessThanOrEqual(1);
      expect((await rows(s, `SELECT state FROM replacement_proposal WHERE id = $1`, [proposalId]))[0].state).toBe('replaced');
    } finally { await api.close(); }
  });
});

describe('V-CORR5: the reading-check picture', () => {
  it('the cards carry a stored crop of the field\'s box; a money field, a bank field and a field with no bbox get none; the sim serves it only to its own person', async () => {
    const s = await seedCase(db, kit, 'reading-check', { pictures: (store) => storedCrops(store) });
    const T = A(s).tenantId;
    const { cards } = await agent.waitingCards(db, T, A(s).users.owner!.id, s.now, 50, { pictures: storedCrops(s.deps.store) });
    const byAlias = new Map(cards.map((c) => [s.alias(c.subject_key), c]));
    const gross = byAlias.get('read:pl:cargo.gross_weight_kg')!;
    const image = (gross.evidence as { image?: { objectKey: string; mimeType: string } }).image;
    expect(image?.mimeType).toBe('image/png');
    expect(image!.objectKey.startsWith(`tenants/${T}/card-images/`)).toBe(true);
    for (const a of ['read:ci:commercial.total_amount', 'read:ci:finance.iban', 'read:pl:cargo.volume_cbm']) {
      expect(byAlias.get(a), a).toBeDefined();
      expect((byAlias.get(a)!.evidence as { image?: unknown }).image, a).toBeUndefined();
    }
    // FIX-CORR7 (rule 6): a money or bank reading check carries no value and no confirm option; it goes to the web.
    for (const a of ['read:ci:commercial.total_amount', 'read:ci:finance.iban']) {
      const c = byAlias.get(a)!;
      expect(c.question, a).toMatch(/needs a check on the web\.$/);
      expect(c.question.replace(/^MRS-\d+ · /, ''), a).not.toMatch(/\d/);
      expect(c.options.map((o) => o.label), a).toEqual(['Open document', 'Not now']);
    }

    // The crop holds the dark box (the field's region), with a light margin round it, and is far under 5 MB.
    const bytes = await s.deps.store.get(image!.objectKey);
    expect(bytes.length).toBeLessThan(5 * 1024 * 1024);
    const crop = decodePng(bytes);
    const dark = (x: number, y: number) => crop.pixel(x, y).reduce((a, b) => a + b, 0) < 150;
    expect(dark(Math.floor(crop.width / 2), Math.floor(crop.height / 2))).toBe(true);
    expect(dark(0, 0) && dark(crop.width - 1, crop.height - 1)).toBe(false);
    const page = s.case.companies[0]!.shipments[0]!.documents.find((d) => d.key === 'pl')!;
    const box = pixelBox(page.holds![0]!.bbox!, page.file!.spec.width, page.file!.spec.height);
    expect(crop.width).toBeGreaterThanOrEqual(box.x1 - box.x0);
    expect(crop.height).toBeGreaterThanOrEqual(box.y1 - box.y0);
    expect(sha256(bytes)).not.toBe(sha256(await s.deps.store.get(A(s).shipments['MRS-4448']!.docs.pl!.objectKey!)));

    // The simulator: the owner's conversation gets the picture card; only the owner can fetch its image.
    const api = await startApi(s.deps);
    try {
      const owner = await new Client(api.base).signIn(A(s).users.owner!.email, PASSWORD);
      let key: string | null = null;
      for (let i = 0; i < 5 && !key; i++) {
        const conv = (await owner.get('/sim/whatsapp/messages')).body.messages as Array<{ direction: string; body: { type: string; image?: { objectKey: string }; buttons?: Array<{ id: string; title: string }> } }>;
        const out = conv.filter((m) => m.direction === 'out' && m.body.type === 'card');
        key = out.find((m) => m.body.image)?.body.image?.objectKey ?? null;
        if (!key) {
          const right = out.at(-1)?.body.buttons?.find((b) => b.title === 'Reading is right' || b.title === 'Not now');
          if (!right) break;
          await owner.post('/sim/whatsapp/inbound', { type: 'button', id: right.id, title: right.title });
        }
      }
      expect(key).toBe(image!.objectKey);
      const got = await fetch(`${api.base}/sim/whatsapp/image?key=${encodeURIComponent(key!)}`, { headers: { cookie: [...owner.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') } });
      expect(got.status).toBe(200);
      expect(got.headers.get('content-type')).toBe('image/png');
      expect(got.headers.get('cache-control')).toBe('no-store');
      expect(sha256(new Uint8Array(await got.arrayBuffer()))).toBe(sha256(bytes));
      const colleague = await new Client(api.base).signIn(A(s).users.colleague!.email, PASSWORD);
      expect((await colleague.get(`/sim/whatsapp/image?key=${encodeURIComponent(key!)}`)).status).toBe(404);
      expect((await owner.get(`/sim/whatsapp/image?key=${encodeURIComponent(`tenants/${randomUUID()}/card-images/x.png`)}`)).status).toBe(404);
    } finally { await api.close(); }
  });
});
