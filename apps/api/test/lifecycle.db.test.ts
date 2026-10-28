import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { purgeDeletedDue } from '@marsa/module-consistency';
import type { Role } from '@marsa/access';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Archive, delete (any person, with a reason), the in-app alerts for seniors, restore rights, "Recently
 * deleted" and the removal after 30 days.
 */
let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let deps: ReturnType<typeof testDeps>;
const who = {} as Record<string, { id: string; client: Client }>;
let n = 0;
const ref = () => `LC-${Date.now()}-${++n}`;

async function person(key: string, role: Role, scope?: 'all' | 'assigned') {
  const u = await newUser(db, T, role, { scope });
  who[key] = { id: u.id, client: await new Client(api.base).signIn(u.email) };
}
/** A shipment created by `by`, with one document so counts and hashes are recorded. */
async function shipment(by: string, doc = true) {
  const r = ref();
  const id = (await who[by]!.client.post('/shipments', { reference: r })).body.id as string;
  if (doc) {
    await withTenant(db, T, async (tx) => {
      const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`lc:${r}`])).rows[0].id;
      const d = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, status) VALUES (app_current_tenant(), $1, 'packing_list', 'applied') RETURNING id`, [id])).rows[0].id;
      await tx.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
        VALUES (app_current_tenant(), $1, 1, encode(sha256($2::bytea), 'hex'), $3, 'pl.pdf', 'application/pdf', 1, $4, 'skipped_dev')`, [d, r, `k-${r}`, env]);
    });
  }
  return { id, ref: r };
}
const del = (by: string, s: { id: string; ref: string }, reason = 'Created by mistake while testing') => who[by]!.client.post(`/shipments/${s.id}/delete`, { reason, reference: s.ref });
const alerts = async (key: string, filter: 'all' | 'unread' = 'all') => (await who[key]!.client.get(`/alerts?filter=${filter}`)).body as Array<{ id: string; shipment_id: string; read_at: string | null; created_at: string; data: { reference: string; reason: string; by_name: string }; can_restore: boolean }>;
const alertFor = async (key: string, s: { id: string }, filter: 'all' | 'unread' = 'all') => (await alerts(key, filter)).find((x) => x.shipment_id === s.id);
const audits = (action: string, entityId: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT actor, data FROM audit_entry WHERE action = $1 AND entity_id = $2 ORDER BY at`, [action, entityId])).rows);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Lifecycle');
  deps = testDeps(db);
  api = await startApi(deps);
  await person('owner', 'owner'); await person('owner2', 'owner');
  await person('manager', 'manager'); await person('manager2', 'manager');
  await person('documentation', 'documentation'); await person('sales', 'sales_manager'); await person('sales2', 'sales_manager');
  await person('finance', 'finance'); await person('viewer', 'viewer');
});
afterAll(async () => { await api.close(); await db.end(); });

describe('archive and restore: Owner, Manager, Documentation', () => {
  it.each([['owner', 200], ['manager', 200], ['documentation', 200], ['sales', 403], ['finance', 403], ['viewer', 403]] as const)('%s archives: %i', async (role, status) => {
    const s = await shipment('owner', false);
    const r = await who[role]!.client.post(`/shipments/${s.id}/archive`, { archived: true });
    expect(r.status).toBe(status);
    if (status === 200) {
      expect((await who[role]!.client.post(`/shipments/${s.id}/archive`, { archived: false })).status).toBe(200);
      const a = await audits('shipment.archived', s.id);
      expect(a).toHaveLength(1);
      expect(a[0]!.data).toMatchObject({ reference: s.ref, documents: 0 });
    }
  });
  it('the audit entry carries the document count and file hashes', async () => {
    const s = await shipment('owner');
    await who.owner!.client.post(`/shipments/${s.id}/archive`, { archived: true });
    const [a] = await audits('shipment.archived', s.id);
    expect(a!.data.documents).toBe(1);
    expect(a!.data.file_hashes).toHaveLength(1);
    expect(a!.data.file_hashes[0]).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('delete: any role, with a written reason and the typed reference', () => {
  it.each(['owner', 'manager', 'documentation', 'sales', 'finance', 'viewer'] as const)('%s can delete a shipment they can see', async (role) => {
    const s = await shipment(role === 'finance' || role === 'viewer' ? 'owner' : role, true);
    const r = await del(role, s);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ reference: s.ref, recoverable_days: 30 });
    // gone from every view
    expect((await who.owner!.client.get(`/shipments/${s.id}`)).status).toBe(404);
    const list = (await who.owner!.client.get('/shipments')).body as Array<{ id: string }>;
    expect(list.some((x) => x.id === s.id)).toBe(false);
    const archived = (await who.owner!.client.get('/shipments?archived=1')).body as Array<{ id: string }>;
    expect(archived.some((x) => x.id === s.id)).toBe(false);
  });

  it('a reason of fewer than 10 characters, or the wrong reference, is refused and nothing changes', async () => {
    const s = await shipment('owner');
    expect((await who.owner!.client.post(`/shipments/${s.id}/delete`, { reason: 'too short', reference: s.ref })).status).toBe(400);
    expect((await who.owner!.client.post(`/shipments/${s.id}/delete`, { reason: 'long enough reason', reference: 'WRONG' })).status).toBe(400);
    expect((await who.owner!.client.post(`/shipments/${s.id}/delete`, { reason: 'long enough reason' })).status).toBe(400);
    expect((await who.owner!.client.get(`/shipments/${s.id}`)).status).toBe(200);
  });

  it('a shipment outside the person\'s view is 404, not 403', async () => {
    const s = await shipment('owner');
    expect((await del('sales2', s)).status).toBe(404);
    expect((await who.owner!.client.get(`/shipments/${s.id}`)).status).toBe(200);
  });

  it('a second delete of the same shipment is 404 and an archived or deleted shipment cannot be archived', async () => {
    const s = await shipment('owner');
    expect((await del('owner', s)).status).toBe(200);
    expect((await del('owner', s)).status).toBe(404);
    expect((await who.owner!.client.post(`/shipments/${s.id}/archive`, { archived: true })).status).toBe(404);
  });

  it('is audited: who, when, reason, reference, document count and file hashes', async () => {
    const s = await shipment('documentation');
    await del('documentation', s, 'Duplicate of another shipment, entered twice');
    const [a] = await audits('shipment.deleted', s.id);
    expect(a!.actor).toBe(`user:${who.documentation!.id}`);
    expect(a!.data).toMatchObject({ reference: s.ref, reason: 'Duplicate of another shipment, entered twice', by_role: 'documentation', documents: 1 });
    expect(a!.data.file_hashes).toHaveLength(1);
  });
});

describe('seniors are alerted in the app, by hierarchy', () => {
  const told = async (s: { id: string }) => {
    const out: string[] = [];
    for (const k of Object.keys(who)) if (await alertFor(k, s)) out.push(k);
    return out.sort();
  };
  it('an Owner deleting: the other Owner only', async () => {
    const s = await shipment('owner'); await del('owner', s);
    expect(await told(s)).toEqual(['owner2']);
  });
  it('a Manager deleting: the Owners (not the other Manager)', async () => {
    const s = await shipment('manager'); await del('manager', s);
    expect(await told(s)).toEqual(['owner', 'owner2']);
  });
  it.each(['documentation', 'sales', 'finance', 'viewer'] as const)('%s deleting: the Owners and the Managers', async (role) => {
    const s = await shipment(role === 'finance' || role === 'viewer' ? 'owner' : role); await del(role, s);
    expect(await told(s)).toEqual(['manager', 'manager2', 'owner', 'owner2']);
  });
  it('the notice names who, which shipment, the reason and the date; and can be restored or marked read', async () => {
    const s = await shipment('documentation'); await del('documentation', s, 'Wrong customer, will be re-created');
    const nt = (await alertFor('manager', s))!;
    expect(nt.data).toMatchObject({ reference: s.ref, reason: 'Wrong customer, will be re-created', by_name: 'documentation user' });
    expect(nt.can_restore).toBe(true);
    expect((await who.manager!.client.post(`/alerts/${nt.id}/read`)).status).toBe(200);
    expect(await alertFor('manager', s, 'unread')).toBeUndefined(); // gone from Unread
    expect((await alertFor('manager', s))!.read_at).not.toBeNull(); // still in All, marked read
    expect(await alertFor('owner', s)).toBeDefined(); // each person's notice stays until that person dismisses it
    // somebody else's notice cannot be dismissed
    const other = (await alertFor('owner', s))!;
    expect((await who.manager!.client.post(`/alerts/${other.id}/read`)).status).toBe(404);
  });
  it('is audited with the people who were told', async () => {
    const s = await shipment('owner'); await del('finance', s);
    const [a] = await audits('shipment.deletion_alerted', s.id);
    expect(a!.data.notified_users.sort()).toEqual([who.manager!.id, who.manager2!.id, who.owner!.id, who.owner2!.id].sort());
  });
});

describe('the alerts list: newest first, unread count, read state per person', () => {
  it('lists newest first with who, what, when and the reason; Unread and All filters; counts; mark one and mark all', async () => {
    const a = await shipment('documentation'); await del('documentation', a, 'First reason for deleting');
    const b = await shipment('documentation'); await del('documentation', b, 'Second reason for deleting');
    const all = await alerts('owner2');
    const ia = all.findIndex((x) => x.shipment_id === a.id), ib = all.findIndex((x) => x.shipment_id === b.id);
    expect(ib).toBeLessThan(ia); // newest first
    expect(all[ib]!.data).toMatchObject({ reference: b.ref, reason: 'Second reason for deleting', by_name: 'documentation user' });
    expect(new Date(all[ib]!.created_at).getTime()).toBeGreaterThanOrEqual(new Date(all[ia]!.created_at).getTime());
    const count = async (k: string) => (await who[k]!.client.get('/alerts/count')).body.unread as number;
    const before = await count('owner2');
    expect(before).toBe((await alerts('owner2', 'unread')).length);
    expect((await who.owner2!.client.post(`/alerts/${all[ib]!.id}/read`)).status).toBe(200);
    expect(await count('owner2')).toBe(before - 1);
    expect((await alerts('owner2', 'unread')).some((x) => x.id === all[ib]!.id)).toBe(false);
    expect((await alerts('owner2', 'all')).some((x) => x.id === all[ib]!.id)).toBe(true);
    expect(await count('owner')).toBeGreaterThan(0); // another person's read state is their own
    expect((await who.owner2!.client.post('/alerts/read-all')).status).toBe(200);
    expect(await count('owner2')).toBe(0);
    expect((await alerts('owner2', 'unread'))).toEqual([]);
    expect(await count('owner')).toBeGreaterThan(0);
  });
  it('a person with nothing to be alerted of has an empty list and a zero count', async () => {
    expect((await who.viewer!.client.get('/alerts/count')).body.unread).toBe(0);
    expect((await who.viewer!.client.get('/alerts?filter=all')).body).toEqual([]);
  });
});

describe('restore rights and Recently deleted', () => {
  it('the person who deleted it can restore it, a peer of the same level cannot', async () => {
    const s = await shipment('owner'); await del('viewer', s);
    expect((await who.finance!.client.post(`/shipments/${s.id}/restore-deleted`)).status).toBe(403);
    expect((await who.viewer!.client.post(`/shipments/${s.id}/restore-deleted`)).status).toBe(200);
    expect((await who.owner!.client.get(`/shipments/${s.id}`)).status).toBe(200);
  });
  it('a Manager restores what a lower role deleted; a Manager cannot restore a Manager\'s or an Owner\'s deletion; an Owner restores any', async () => {
    const a = await shipment('owner'); await del('finance', a);
    expect((await who.documentation!.client.post(`/shipments/${a.id}/restore-deleted`)).status).toBe(403);
    expect((await who.manager!.client.post(`/shipments/${a.id}/restore-deleted`)).status).toBe(200);
    const b = await shipment('manager'); await del('manager', b);
    expect((await who.manager2!.client.post(`/shipments/${b.id}/restore-deleted`)).status).toBe(403);
    expect((await who.owner!.client.post(`/shipments/${b.id}/restore-deleted`)).status).toBe(200);
    const c = await shipment('owner'); await del('owner', c);
    expect((await who.manager!.client.post(`/shipments/${c.id}/restore-deleted`)).status).toBe(403);
    expect((await who.owner2!.client.post(`/shipments/${c.id}/restore-deleted`)).status).toBe(200);
  });
  it('restoring brings back an archived shipment as archived and an active one as active; clears the notices; is audited', async () => {
    const s = await shipment('owner');
    await who.owner!.client.post(`/shipments/${s.id}/archive`, { archived: true });
    await del('finance', s);
    expect((await who.manager!.client.post(`/shipments/${s.id}/restore-deleted`)).status).toBe(200);
    const archived = (await who.owner!.client.get('/shipments?archived=1')).body as Array<{ id: string }>;
    expect(archived.some((x) => x.id === s.id)).toBe(true);
    expect(await alertFor('owner', s, 'unread')).toBeUndefined(); // restoring clears it from everyone's Unread
    const [a] = await audits('shipment.restored_after_delete', s.id);
    expect(a!.data).toMatchObject({ reference: s.ref, documents: 1 });
    expect(a!.actor).toBe(`user:${who.manager!.id}`);
  });
  it('a shipment that is not deleted, or is outside the person\'s view, is 404 to restore', async () => {
    const s = await shipment('owner');
    expect((await who.owner!.client.post(`/shipments/${s.id}/restore-deleted`)).status).toBe(404);
    await del('owner', s);
    expect((await who.sales2!.client.post(`/shipments/${s.id}/restore-deleted`)).status).toBe(404);
  });
  it('Recently deleted: Owners and Managers see all; others see only what they deleted', async () => {
    const mine = await shipment('documentation'); await del('documentation', mine);
    const theirs = await shipment('owner'); await del('viewer', theirs);
    const ids = async (k: string) => ((await who[k]!.client.get('/shipments-deleted')).body as Array<{ id: string }>).map((x) => x.id);
    for (const k of ['owner', 'manager']) { const l = await ids(k); expect(l).toContain(mine.id); expect(l).toContain(theirs.id); }
    const docs = await ids('documentation');
    expect(docs).toContain(mine.id);
    expect(docs).not.toContain(theirs.id);
    const row = ((await who.owner!.client.get('/shipments-deleted')).body as Array<{ id: string; reason: string; can_restore: boolean; deleted_by_name: string }>).find((x) => x.id === mine.id)!;
    expect(row).toMatchObject({ reason: 'Created by mistake while testing', can_restore: true, deleted_by_name: 'documentation user' });
  });
});

describe('after 30 days the existing purge removes it', () => {
  it('not before: a shipment deleted 29 days ago stays; at 31 days it is removed, the summary record keeps who, when and why', async () => {
    const s = await shipment('owner');
    await del('documentation', s, 'Test shipment, no longer needed here');
    const age = (days: number) => withTenant(db, T, (tx) => tx.query(`UPDATE shipment SET deleted_at = now() - make_interval(days => $2) WHERE id = $1`, [s.id, days]));
    await age(29);
    expect((await purgeDeletedDue(deps, T)).filter((r) => r.reference === s.ref)).toHaveLength(0);
    await age(31);
    const r = (await purgeDeletedDue(deps, T)).filter((x) => x.reference === s.ref);
    expect(r).toEqual([{ ok: true, reference: s.ref }]);
    await withTenant(db, T, async (tx) => {
      expect((await tx.query(`SELECT 1 FROM shipment WHERE id = $1`, [s.id])).rowCount).toBe(0);
      expect((await tx.query(`SELECT 1 FROM document WHERE shipment_id = $1`, [s.id])).rowCount).toBe(0);
      const rec = (await tx.query(`SELECT reference, documents, deleted_by, deletion_reason FROM purge_record WHERE shipment_id = $1`, [s.id])).rows[0];
      expect(rec).toMatchObject({ reference: s.ref, documents: 1, deletion_reason: 'Test shipment, no longer needed here' });
      expect(rec.deleted_by).toBe(`user:${who.documentation!.id}`);
    });
    const [a] = await audits('shipment.purged', s.id);
    expect(a!.data).toMatchObject({ reference: s.ref, documents: 1, reason: 'Test shipment, no longer needed here' });
    expect(a!.data.file_hashes).toHaveLength(1);
    expect((await who.owner!.client.post(`/shipments/${s.id}/restore-deleted`)).status).toBe(404);
    // its notices stay readable but can no longer be restored
    const nt = await alertFor('owner', s);
    expect(nt?.can_restore).toBe(false);
  });
  it('the purge of archived shipments (retention) still does not touch a shipment that is merely deleted a short time ago', async () => {
    const s = await shipment('owner', false); await del('owner', s);
    expect((await purgeDeletedDue(deps, T)).filter((r) => r.reference === s.ref)).toHaveLength(0);
    expect((await who.owner!.client.post(`/shipments/${s.id}/restore-deleted`)).status).toBe(200);
  });
});
