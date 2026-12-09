import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { columnUsage, fileUsage, retireKey, rotateRing, SEALED_COLUMNS } from '../src/key-rotation.ts';
import { keyIdOf, open, seal, type KeyPurpose } from '../src/keyring.ts';
import { fileKeyIdOf, openFile, sealedObjectStore, sealFile, type RawObjectStore } from '../src/sealed-files.ts';
import { MemoryObjectStore } from '../../storage/src/index.ts';

/**
 * TEST A ROTATION (round 5.2, the owner's order: "Key rotation covers every sealed store, including learning secrets. Test a rotation."). Two companies are seeded with a record in EVERY sealed column
 * (SEALED_COLUMNS: two-step sign-in secrets, mailbox tokens and passwords, the learning secret, WhatsApp text, numbers, profile names and the lines' secrets) and with stored files in every shape (a plain
 * file from before 5.2, a WhatsApp file sealed with the WA ring, a file sealed with the old FILE key), some records from before key ids or not bound to their row. Then each ring gets a new active key,
 * the rotation runs, and every item must open with ONLY the new keys loaded, the old keys must be unused, retiring them must succeed, and a re-run must change nothing.
 * The env objects are passed explicitly (nothing here reads or changes process.env); the run is limited to the two companies (other test files share the database).
 */
const key = () => randomBytes(32).toString('base64');
const RINGS: KeyPurpose[] = ['MFA', 'MAIL', 'LEARN', 'WA', 'FILE'];
const SINGLE: Record<KeyPurpose, string> = { MFA: 'MFA_KEY', MAIL: 'MAIL_TOKEN_KEY', LEARN: 'LEARNING_KEY', WA: 'WA_TOKEN_KEY', FILE: 'FILE_KEY' };
const MANY: Record<KeyPurpose, string> = { MFA: 'MFA_KEYS', MAIL: 'MAIL_TOKEN_KEYS', LEARN: 'LEARNING_KEYS', WA: 'WA_TOKEN_KEYS', FILE: 'FILE_KEYS' };
const ACTIVE: Record<KeyPurpose, string> = { MFA: 'MFA_KEY_ACTIVE', MAIL: 'MAIL_TOKEN_KEY_ACTIVE', LEARN: 'LEARNING_KEY_ACTIVE', WA: 'WA_TOKEN_KEY_ACTIVE', FILE: 'FILE_KEY_ACTIVE' };
const OLD = Object.fromEntries(RINGS.map((r) => [r, key()])) as Record<KeyPurpose, string>;
const NEW = Object.fromEntries(RINGS.map((r) => [r, key()])) as Record<KeyPurpose, string>;
const NEW_ID = `r${randomUUID().slice(0, 8)}`;
/** Before: the original single keys ("default"). During: both loaded, the new one active. After: ONLY the new keys. */
const before = Object.fromEntries(RINGS.map((r) => [SINGLE[r], OLD[r]])) as NodeJS.ProcessEnv;
const during = { ...before, ...Object.fromEntries(RINGS.flatMap((r) => [[MANY[r], `${NEW_ID}=${NEW[r]}`], [ACTIVE[r], NEW_ID]])) } as NodeJS.ProcessEnv;
const after = Object.fromEntries(RINGS.map((r) => [MANY[r], `${NEW_ID}=${NEW[r]}`])) as NodeJS.ProcessEnv;

let tenants: string[] = [];
const raw = new MemoryObjectStore();
const store = sealedObjectStore(raw, during);
/** Every seeded item, to check one by one at the end. */
const items: Array<{ purpose: Exclude<KeyPurpose, 'FILE'>; tenant: string; table: string; column: string; idColumn: string; id: string; plain: string }> = [];
const files: Array<{ key: string; plain: Buffer }> = [];

/** A record sealed the way the product sealed it before the rotation: bound (v3) normally, unbound (v2) for a few, to show those are bound by the rotation too. */
const sealOld = (purpose: KeyPurpose, text: string, bind: string, unbound = false) => seal(purpose, text, before, unbound ? undefined : bind);

async function seedCompany(t: string, unbound: boolean) {
  await withTenant(appDb(), t, async (tx: Tx) => {
    const user = await makeUser(tx, 'coordinator');
    const put = (purpose: Exclude<KeyPurpose, 'FILE'>, table: string, column: string, idColumn: string, id: string, plain: string) => items.push({ purpose, tenant: t, table, column, idColumn, id, plain });
    const bindOf = (table: string, column: string) => SEALED_COLUMNS.find((c) => c.table === table && c.column === column)!.bind;
    const s = (p: KeyPurpose, table: string, column: string, id: string, plain: string) => sealOld(p, plain, bindOf(table, column)(id), unbound);
    // MFA
    const mfa = 'JBSWY3DPEHPK3PXP';
    await tx.query(`INSERT INTO user_mfa (user_id, tenant_id, secret_ciphertext) VALUES ($1, app_current_tenant(), $2)`, [user, s('MFA', 'user_mfa', 'secret_ciphertext', user, mfa)]);
    put('MFA', 'user_mfa', 'secret_ciphertext', 'user_id', user, mfa);
    // MAIL: a token and an IMAP password
    const mb = randomUUID(), tok = JSON.stringify({ access: 'a', refresh: 'r' }), pw = JSON.stringify({ password: 'imap-pw' });
    await tx.query(`INSERT INTO mailbox (id, tenant_id, user_id, provider, address, token_ciphertext, password_ciphertext) VALUES ($1, app_current_tenant(), $2, 'imap', $3, $4, $5)`,
      [mb, user, `box-${mb.slice(0, 6)}@rotation.test`, s('MAIL', 'mailbox', 'token_ciphertext', mb, tok), s('MAIL', 'mailbox', 'password_ciphertext', mb, pw)]);
    put('MAIL', 'mailbox', 'token_ciphertext', 'id', mb, tok); put('MAIL', 'mailbox', 'password_ciphertext', 'id', mb, pw);
    // LEARN: the company's learning secret
    const secret = randomBytes(32).toString('base64');
    await tx.query(`INSERT INTO learning_secret (tenant_id, sealed) VALUES (app_current_tenant(), $1)`, [s('LEARN', 'learning_secret', 'sealed', t, secret)]);
    put('LEARN', 'learning_secret', 'sealed', 'tenant_id', t, secret);
    // WA: both lines (token, app secret, webhook key), a customer number and profile name, a message, a staff link, a staff event, a staff press
    for (const purpose of ['customer', 'staff']) {
      const c = randomUUID();
      const v = { token: `tok-${purpose}`, app_secret: `app-${purpose}`, webhook_key: `hook-${purpose}` };
      await tx.query(`INSERT INTO whatsapp_connection (id, tenant_id, purpose, phone_number_id, token_sealed, app_secret_sealed, webhook_key_sealed, created_by) VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, 'system:test')`,
        [c, purpose, purpose === 'customer' ? '1234567' : '7654321', s('WA', 'whatsapp_connection', 'token_sealed', c, v.token), s('WA', 'whatsapp_connection', 'app_secret_sealed', c, v.app_secret), s('WA', 'whatsapp_connection', 'webhook_key_sealed', c, v.webhook_key)]);
      put('WA', 'whatsapp_connection', 'token_sealed', 'id', c, v.token); put('WA', 'whatsapp_connection', 'app_secret_sealed', 'id', c, v.app_secret); put('WA', 'whatsapp_connection', 'webhook_key_sealed', 'id', c, v.webhook_key);
      if (purpose === 'customer') {
        const p = randomUUID(), m = randomUUID();
        await tx.query(`INSERT INTO wa_party (id, tenant_id, connection_id, number_sealed, number_hmac, profile_name_sealed) VALUES ($1, app_current_tenant(), $2, $3, $4, $5)`,
          [p, c, s('WA', 'wa_party', 'number_sealed', p, '97455500001'), 'a'.repeat(64), s('WA', 'wa_party', 'profile_name_sealed', p, 'Profile Person')]);
        put('WA', 'wa_party', 'number_sealed', 'id', p, '97455500001'); put('WA', 'wa_party', 'profile_name_sealed', 'id', p, 'Profile Person');
        await tx.query(`INSERT INTO wa_message (id, tenant_id, party_id, direction, kind, body_sealed, status, at, expires_at) VALUES ($1, app_current_tenant(), $2, 'in', 'image', $3, 'received', now(), now() + interval '30 days')`,
          [m, p, s('WA', 'wa_message', 'body_sealed', m, 'our cargo, see the photo')]);
        put('WA', 'wa_message', 'body_sealed', 'id', m, 'our cargo, see the photo');
        // its photo, kept the round 4.3 way: sealed with the WA ring, bound to its wa_media row (the row holds the object key)
        const photo = randomBytes(300), media = randomUUID(), k = `whatsapp/${t}/${media}`;
        await tx.query(`INSERT INTO wa_media (id, tenant_id, message_id, meta_media_id, kind, status, object_key, sha256, scanned_by, expires_at) VALUES ($1, app_current_tenant(), $2, 'm-photo', 'image', 'stored', $3, $4, 'test: clean', now() + interval '30 days')`,
          [media, m, k, 'c'.repeat(64)]);
        await raw.put(k, new TextEncoder().encode(seal('WA', photo.toString('base64'), before, `wa_message.media:${media}`)), 'application/octet-stream');
        files.push({ key: k, plain: photo });
      } else {
        const i = randomUUID(), e = randomUUID(), pr = randomUUID();
        await tx.query(`INSERT INTO whatsapp_identity (id, tenant_id, user_id, connection_id, number_sealed, number_hmac, linked_at) VALUES ($1, app_current_tenant(), $2, $3, $4, $5, now())`,
          [i, user, c, s('WA', 'whatsapp_identity', 'number_sealed', i, '97455500002'), 'b'.repeat(64)]);
        put('WA', 'whatsapp_identity', 'number_sealed', 'id', i, '97455500002');
        await tx.query(`INSERT INTO wa_staff_event (id, tenant_id, connection_id, wamid, number_sealed, kind, body_sealed, at) VALUES ($1, app_current_tenant(), $2, $3, $4, 'text', $5, now())`,
          [e, c, `wamid.${e}`, s('WA', 'wa_staff_event', 'number_sealed', e, '97455500003'), s('WA', 'wa_staff_event', 'body_sealed', e, 'status of RFQ-1?')]);
        put('WA', 'wa_staff_event', 'number_sealed', 'id', e, '97455500003'); put('WA', 'wa_staff_event', 'body_sealed', 'id', e, 'status of RFQ-1?');
        await tx.query(`INSERT INTO wa_staff_press (id, tenant_id, user_id, kind, tool, body_sealed, created_at, expires_at) VALUES ($1, app_current_tenant(), $2, 'prepare', 'draft_reply', $3, now(), now() + interval '30 minutes')`,
          [pr, user, s('WA', 'wa_staff_press', 'body_sealed', pr, 'a note for the draft')]);
        put('WA', 'wa_staff_press', 'body_sealed', 'id', pr, 'a note for the draft');
      }
    }
  });
  // stored files in the other shapes: a plain partner-reply file from before round 5.2 (with an older version too), and a quotation PDF sealed with the old FILE key
  const reply = `partner-replies/${t}/${randomUUID()}/${randomUUID()}-rates.xlsx`, replyBytes = randomBytes(500);
  await raw.put(reply, new Uint8Array(randomBytes(10)), 'application/octet-stream');   // an older version of the same object
  await raw.put(reply, new Uint8Array(replyBytes), 'application/octet-stream');
  files.push({ key: reply, plain: replyBytes });
  const quote = `quotes/${t}/${randomUUID()}/v1.pdf`, pdf = Buffer.from('%PDF-1.4\n% a quotation\n%%EOF');
  await raw.put(quote, sealFile(quote, pdf, before), 'application/octet-stream');
  files.push({ key: quote, plain: pdf });
  // (a hand-over PDF is held by its message_file row: one with no row is tested on its own below, [files:no-row])
  for (const [k, b] of [[`footers/${t}/${randomUUID()}/${randomUUID()}.png`, randomBytes(80)], [`company-documents/${t}/partner-protection/${randomUUID()}.pdf`, randomBytes(70)]] as const) {
    await raw.put(k, new Uint8Array(b), 'application/octet-stream');
    files.push({ key: k, plain: b });
  }
}

beforeAll(async () => {
  tenants = [await makeCompany(), await makeCompany()];
  await seedCompany(tenants[0]!, false);
  await seedCompany(tenants[1]!, true);   // the second company's records are unbound (v2): the rotation binds them
});
afterAll(closeDbs);

const read = (it: (typeof items)[number]) => withTenant(ownerDb(), it.tenant, async (tx) => (await tx.query(`SELECT ${it.column} AS v FROM ${it.table} WHERE ${it.idColumn} = $1`, [it.id])).rows[0].v as string);
const bindOf = (it: (typeof items)[number]) => SEALED_COLUMNS.find((c) => c.table === it.table && c.column === it.column)!.bind(it.id);

describe('a full key rotation of every sealed store', () => {
  it('[rotate:covered] the seed holds a record in every sealed column of the registry, and files of every kind', () => {
    const seeded = new Set(items.map((i) => `${i.table}.${i.column}`));
    expect(SEALED_COLUMNS.map((c) => `${c.table}.${c.column}`).filter((c) => !seeded.has(c))).toEqual([]);
    expect(new Set(files.map((f) => f.key.split('/')[0]))).toEqual(new Set(['whatsapp', 'partner-replies', 'quotes', 'footers', 'company-documents']));
  });

  it('[rotate:before] before the run: everything names the old key ("default"); the old key still opens everything while the new one is active', async () => {
    for (const r of ['MFA', 'MAIL', 'LEARN', 'WA'] as const) {
      const u = await columnUsage(ownerDb(), r, { env: during, verify: true, tenants });
      expect(Object.keys(u.byKey), r).toEqual(['default']);
      expect(u.unreadable, r).toBe(0);
    }
    const f = await fileUsage(store, { env: during, verify: true, tenants, db: ownerDb() });
    expect(f).toMatchObject({ byKey: { default: 2 }, plain: 6, waLegacy: 2, waLegacyUnreadable: 0, noRow: 0, unreadable: 0 });
    // the product's reads work during the rotation: the sealed store opens every shape
    for (const x of files) expect(Buffer.from(await store.get(x.key)).equals(x.plain), x.key).toBe(true);
    // and retiring the old key now is refused: it is still in use
    const no = await retireKey(ownerDb(), 'MFA', 'default', { env: during, tenants });
    expect(no.retired).toBe(false);
    expect(no.why).toMatch(/still sealed with "default"|run the rotation first/);
  });

  it('[rotate:run] each ring is sealed again under the new key: complete, audited per company, recorded in key_rotation, the old key unused; WA is NOT complete (and its old key not retired) while WhatsApp files from before 5.2 are still sealed with it', async () => {
    for (const r of RINGS) {
      const rep = await rotateRing(ownerDb(), r, { env: during, store, actor: 'system:test', tenants });
      expect(rep.active).toBe(NEW_ID);
      expect(rep.usage.byKey).toEqual({ [NEW_ID]: rep.usage.byKey[NEW_ID] });
      if (r === 'WA') {
        // every WA column is under the new key, but the two WhatsApp photos in the bucket still need the old WA key: not complete, and retiring it is refused (they would never open again)
        expect(rep.counts.resealed).toBe(items.filter((i) => i.purpose === 'WA').length);
        expect(rep.complete).toBe(false);
        expect(rep.usage.waLegacy).toBe(2);
        expect(rep.unusedKeys).toEqual([]);
        const no = await retireKey(ownerDb(), 'WA', 'default', { env: during, store, tenants });
        expect(no.retired).toBe(false);
        expect(no.why).toMatch(/WhatsApp file\(s\) in the bucket are still sealed with the WA ring.*files:seal/);
        continue;
      }
      expect(rep.complete, `${r}: ${JSON.stringify(rep.leftOver)}`).toBe(true);
      expect(rep.unusedKeys).toEqual(['default']);
      if (r === 'FILE') expect(rep.counts).toMatchObject({ plainSealed: 6, waMoved: 2, resealed: 2, unreadable: 0, changedMeanwhile: 0, noRow: [] });
      else expect(rep.counts.resealed).toBe(items.filter((i) => i.purpose === r).length);
    }
    // once the files are moved, WA completes
    const wa = await rotateRing(ownerDb(), 'WA', { env: during, store, actor: 'system:test', tenants });
    expect([wa.complete, wa.usage.waLegacy, wa.counts.resealed]).toEqual([true, 0, 0]);
    expect(wa.unusedKeys).toEqual(['default']);
    const rows = (await ownerDb().query(`SELECT purpose, status, runs, finished_at IS NOT NULL AS finished FROM key_rotation WHERE to_key = $1 ORDER BY purpose`, [NEW_ID])).rows;
    expect(rows).toEqual(['FILE', 'LEARN', 'MAIL', 'MFA', 'WA'].map((purpose) => ({ purpose, status: 'complete', runs: purpose === 'WA' ? 2 : 1, finished: true })));
    for (const t of tenants) {
      const acts = await withTenant(ownerDb(), t, async (tx) => (await tx.query(`SELECT action, data FROM audit_entry WHERE action LIKE 'keys.%' ORDER BY id`)).rows);
      expect(acts.map((a) => `${a.action}:${a.data.purpose}`).sort()).toEqual(['keys.files_sealed:FILE', 'keys.resealed:LEARN', 'keys.resealed:MAIL', 'keys.resealed:MFA', 'keys.resealed:WA']);
      expect(JSON.stringify(acts)).not.toMatch(/97455|JBSWY|imap-pw|tok-|our cargo/);   // ids and counts only, never a value
    }
  });

  it('[rotate:opens-new] every sealed item opens with ONLY the new keys loaded, bound to its row; every file opens under the new FILE key and no older version is left', async () => {
    for (const it of items) {
      const v = await read(it);
      expect(v.startsWith(`v3.${NEW_ID}.`), `${it.table}.${it.column}`).toBe(true);
      expect(open(it.purpose, v, after, bindOf(it)).plaintext, `${it.table}.${it.column}`).toBe(it.plain);
      expect(() => open(it.purpose, v, before, bindOf(it)), 'the old key alone no longer opens it').toThrow();
    }
    const product = sealedObjectStore(raw, after);
    for (const f of files) {
      const b = await raw.get(f.key);
      expect(fileKeyIdOf(b), f.key).toBe(NEW_ID);
      expect(Buffer.from(openFile(f.key, b, after).bytes).equals(f.plain), f.key).toBe(true);
      expect(Buffer.from(await product.get(f.key)).equals(f.plain), f.key).toBe(true);
      expect(raw.versionsOf(f.key).length, `${f.key}: the plain or old-key copies are gone`).toBe(1);
    }
    for (const r of ['MFA', 'MAIL', 'LEARN', 'WA'] as const) {
      const u = await columnUsage(ownerDb(), r, { env: after, verify: true, tenants });
      expect(u, r).toMatchObject({ byKey: { [NEW_ID]: items.filter((i) => i.purpose === r).length }, unbound: 0, unreadable: 0 });
    }
    expect(await fileUsage(raw, { env: after, verify: true, tenants, db: ownerDb() })).toMatchObject({ byKey: { [NEW_ID]: files.length }, plain: 0, waLegacy: 0, waLegacyUnreadable: 0, noRow: 0, unreadable: 0 });
  });

  it('[rotate:retire] the old key of every ring is retired only now (MAIL_TOKEN_KEY stays while it keys the "Not for us" marks); retiring the active key or an unknown one is refused; retiring twice is harmless', async () => {
    for (const r of RINGS) {
      expect((await retireKey(ownerDb(), r, NEW_ID, { env: during, store, tenants })).retired, `${r}: the active key`).toBe(false);
      expect((await retireKey(ownerDb(), r, 'nope', { env: during, store, tenants })).retired).toBe(false);
      if (r === 'MAIL') {
        // MAIL_TOKEN_KEY also keys the "Not for us" marks: it is never retired while it is that root
        const no = await retireKey(ownerDb(), r, 'default', { env: during, store, tenants });
        expect(no.retired).toBe(false);
        expect(no.why).toMatch(/Not for us/);
        // loaded under another id (MAIL_TOKEN_KEYS) and no longer MAIL_TOKEN_KEY, it retires like any other
        const moved = { ...during, MAIL_TOKEN_KEY: '', MAIL_TOKEN_KEYS: `old1=${OLD.MAIL},${NEW_ID}=${NEW.MAIL}` } as NodeJS.ProcessEnv;
        expect((await retireKey(ownerDb(), r, 'old1', { env: moved, store, tenants })).retired).toBe(true);
        continue;
      }
      expect((await retireKey(ownerDb(), r, 'default', { env: during, store, tenants })).retired, r).toBe(true);
      expect((await retireKey(ownerDb(), r, 'default', { env: during, store, tenants })).retired, r).toBe(true);
    }
    const rows = (await ownerDb().query(`SELECT purpose, retired_keys FROM key_rotation WHERE to_key = $1 ORDER BY purpose`, [NEW_ID])).rows;
    expect(Object.fromEntries(rows.map((x) => [x.purpose, x.retired_keys]))).toEqual({ FILE: ['default'], LEARN: ['default'], MAIL: ['old1'], MFA: ['default'], WA: ['default'] });
  });

  it('[rotate:idempotent] a second run changes nothing (and is counted)', async () => {
    for (const r of RINGS) {
      const snap = await Promise.all(items.filter((i) => i.purpose === r).map(read));
      const rep = await rotateRing(ownerDb(), r, { env: during, store, tenants });
      expect(rep.complete).toBe(true);
      expect([rep.counts.resealed, rep.counts.plainSealed, rep.counts.waMoved, rep.counts.unreadable]).toEqual([0, 0, 0, 0]);
      expect(await Promise.all(items.filter((i) => i.purpose === r).map(read))).toEqual(snap);
    }
    expect((await ownerDb().query(`SELECT purpose, runs FROM key_rotation WHERE to_key = $1 ORDER BY purpose`, [NEW_ID])).rows.map((x) => x.runs)).toEqual([2, 2, 2, 2, 3]);
  });
});

/** A raw store that passes everything to `base` (a test then replaces one method). */
const through = (base: MemoryObjectStore): RawObjectStore => ({
  ensureReady: () => base.ensureReady(), get: (k, v) => base.get(k, v), put: (k, b, c) => base.put(k, b, c), purge: (k) => base.purge(k), list: (p) => base.list(p),
  purgeOlderThan: (k, v) => base.purgeOlderThan(k, v), getVersioned: (k) => base.getVersioned(k), versionIds: (k) => base.versionIds(k), deleteVersion: (k, v) => base.deleteVersion(k, v),
});

describe('the one-time sealing of stored files is resumable and never deletes the only good copy', () => {
  it('[files:resume] a run that stops half way (the store fails) is not complete, and the next run finishes it; nothing is lost or sealed twice', async () => {
    const t = await makeCompany();
    const base = new MemoryObjectStore();
    const kept = Array.from({ length: 6 }, (_, i) => ({ key: `partner-replies/${t}/${randomUUID()}/${i}-f.pdf`, plain: randomBytes(100 + i) }));
    for (const f of kept) await base.put(f.key, new Uint8Array(f.plain), 'application/pdf');
    let puts = 0;
    const failing: RawObjectStore = { ...through(base), put: async (k, b, c) => { if (++puts > 3) throw new Error('the store stopped answering'); return base.put(k, b, c); } };
    const env = { FILE_KEY: key() } as NodeJS.ProcessEnv;
    await expect(rotateRing(ownerDb(), 'FILE', { env, store: failing, tenants: [t] })).rejects.toThrow(/stopped answering/);
    const mid = await fileUsage(base, { env, tenants: [t] });
    expect([mid.byKey.default, mid.plain]).toEqual([3, 3]);
    for (const f of kept) expect(Buffer.from(await sealedObjectStore(base, env).get(f.key)).equals(f.plain)).toBe(true);   // the product reads both halves meanwhile
    const rep = await rotateRing(ownerDb(), 'FILE', { env, store: base, tenants: [t] });
    expect(rep.complete).toBe(true);
    expect(rep.counts).toMatchObject({ plainSealed: 3, already: 3 });
    for (const f of kept) { expect(fileKeyIdOf(await base.get(f.key))).toBe('default'); expect(base.versionsOf(f.key).length).toBe(1); }
  });

  it('[files:outside] an object whose key names no company is never touched, and is listed', async () => {
    const t = await makeCompany();
    const base = new MemoryObjectStore();
    await base.put('e2e/old/rates-photo.jpg', new Uint8Array([1, 2, 3]), 'image/jpeg');
    await base.put(`quotes/${t}/${randomUUID()}/v1.pdf`, new Uint8Array([4, 5, 6]), 'application/pdf');
    const rep = await rotateRing(ownerDb(), 'FILE', { env: { FILE_KEY: key() } as NodeJS.ProcessEnv, store: base, tenants: [t] });
    expect(rep.counts.outsideCompany).toEqual(['e2e/old/rates-photo.jpg']);
    expect(Array.from(await base.get('e2e/old/rates-photo.jpg'))).toEqual([1, 2, 3]);
    expect(keyIdOf('not a record')).toBeNull();
  });

  it('[files:latest-corrupt] an object already under the active key whose LATEST copy does not open, with a good older version: counted unreadable, nothing deleted', async () => {
    const t = await makeCompany();
    const base = new MemoryObjectStore();
    const env = { FILE_KEY: key() } as NodeJS.ProcessEnv;
    const k = `quotes/${t}/${randomUUID()}/v1.pdf`, pdf = randomBytes(120);
    await base.put(k, sealFile(k, pdf, env), 'x');   // the good copy (a stop between the write and the clean-up left it as an older version)
    const bad = sealFile(k, pdf, env); bad[bad.length - 1] = bad[bad.length - 1]! ^ 1;
    await base.put(k, bad, 'x');                     // the latest is damaged
    const rep = await rotateRing(ownerDb(), 'FILE', { env, store: base, tenants: [t] });
    expect(rep.counts).toMatchObject({ unreadable: 1, already: 0, olderVersionsRemoved: 0 });
    expect(rep.complete).toBe(false);
    expect(base.versionsOf(k)).toHaveLength(2);
    expect(Buffer.from(openFile(k, base.versionsOf(k)[0]!, env).bytes).equals(pdf)).toBe(true);   // the good copy is still there
  });

  it('[files:race] the product writes the object while the job works on it: the job copy is removed again, the product copy stays latest, nothing older is deleted', async () => {
    const t = await makeCompany();
    const base = new MemoryObjectStore();
    const env = { FILE_KEY: key() } as NodeJS.ProcessEnv;
    const product = sealedObjectStore(base, env);
    const k1 = `footers/${t}/${randomUUID()}/a.png`, k2 = `footers/${t}/${randomUUID()}/b.png`, old = randomBytes(40), fresh = randomBytes(41);
    await base.put(k1, new Uint8Array(old), 'x'); await base.put(k2, new Uint8Array(old), 'x');
    // k1: the product writes between the job's read and its write (the version check before the write sees it); k2: between the version check and the write (the check after the write sees it)
    let checks = 0;
    const racing: RawObjectStore = { ...through(base),
      versionIds: async (k) => { if (k === k1 && checks++ === 0) await product.put(k1, fresh, 'image/png'); return base.versionIds(k); },
      put: async (k, b, c) => { if (k === k2 && !Buffer.from(b).equals(Buffer.from(fresh))) await product.put(k2, fresh, 'image/png'); return base.put(k, b, c); } };
    const rep = await rotateRing(ownerDb(), 'FILE', { env, store: racing, tenants: [t] });
    expect(rep.counts).toMatchObject({ changedMeanwhile: 2, plainSealed: 0, olderVersionsRemoved: 0 });
    for (const k of [k1, k2]) {
      expect(Buffer.from(await product.get(k)).equals(fresh), k).toBe(true);   // the product's write wins
      expect(base.versionsOf(k), k).toHaveLength(2);                           // the old plain copy and the product's: the job's own copy was removed, nothing else
    }
    // the next run (no race) seals nothing new (both are sealed by the product) and removes the plain older copies
    const again = await rotateRing(ownerDb(), 'FILE', { env, store: base, tenants: [t] });
    expect(again.complete).toBe(true);
    expect(again.counts).toMatchObject({ already: 2, olderVersionsRemoved: 2 });
  });

  it('[files:no-version-id] a store whose put gives no version id: the job never deletes a version by guess and removes nothing older; the object is flagged', async () => {
    const t = await makeCompany();
    const base = new MemoryObjectStore();
    const env = { FILE_KEY: key() } as NodeJS.ProcessEnv;
    const k = `footers/${t}/${randomUUID()}/a.png`, plain = randomBytes(40);
    await base.put(k, new Uint8Array(plain), 'x');
    const deleted: string[] = [];
    const blind: RawObjectStore = { ...through(base), put: async (kk, b, c) => { await base.put(kk, b, c); return { versionId: null }; }, deleteVersion: async (kk, v) => { deleted.push(v); } };
    const rep = await rotateRing(ownerDb(), 'FILE', { env, store: blind, tenants: [t] });
    expect(deleted).toEqual([]);
    expect(rep.counts).toMatchObject({ changedMeanwhile: 1, plainSealed: 0, olderVersionsRemoved: 0 });
    expect(base.versionsOf(k)).toHaveLength(2);   // the plain copy was not removed
  });

  it('[files:write-before-purge] the product writes between the read-back and the clean-up: nothing of the product is deleted, nothing older is removed, the object is flagged and the next run finishes it', async () => {
    const t = await makeCompany();
    const base = new MemoryObjectStore();
    const env = { FILE_KEY: key() } as NodeJS.ProcessEnv;
    const product = sealedObjectStore(base, env);
    const k = `footers/${t}/${randomUUID()}/a.png`, fresh = randomBytes(41);
    await base.put(k, new Uint8Array(randomBytes(40)), 'x');
    const racing: RawObjectStore = { ...through(base), purgeOlderThan: async (kk, v) => { await product.put(kk, fresh, 'image/png'); return base.purgeOlderThan(kk, v); } };
    const rep = await rotateRing(ownerDb(), 'FILE', { env, store: racing, tenants: [t] });
    expect(rep.counts).toMatchObject({ changedMeanwhile: 1, olderVersionsRemoved: 0 });
    expect(base.versionsOf(k)).toHaveLength(3);   // plain, the job's sealed copy, the product's: none deleted
    expect(Buffer.from(await product.get(k)).equals(fresh)).toBe(true);
    const again = await rotateRing(ownerDb(), 'FILE', { env, store: base, tenants: [t] });
    expect(again.counts).toMatchObject({ already: 1, olderVersionsRemoved: 2 });
    expect(base.versionsOf(k)).toHaveLength(1);
    expect(again.complete).toBe(true);
  });

  it('[files:no-row] a WhatsApp file whose wa_media row is gone and a hand-over PDF with no message_file row are not touched, are listed, and the run is not complete', async () => {
    const t = await makeCompany();
    const base = new MemoryObjectStore();
    const env = { FILE_KEY: key(), WA_TOKEN_KEY: key() } as NodeJS.ProcessEnv;
    const row = randomUUID(), wa = `whatsapp/${t}/${row}`, ho = `handover/${t}/${randomUUID()}/accounts-abc-1.pdf`;
    const waBytes = new TextEncoder().encode(seal('WA', randomBytes(30).toString('base64'), env, `wa_message.media:${row}`));
    await base.put(wa, waBytes, 'x'); await base.put(ho, new Uint8Array([7, 7, 7]), 'x');
    const rep = await rotateRing(ownerDb(), 'FILE', { env, store: base, tenants: [t] });
    expect(rep.counts.noRow.sort()).toEqual([ho, wa].sort());
    expect(rep.complete).toBe(false);
    expect(Buffer.from(await base.get(wa)).equals(Buffer.from(waBytes))).toBe(true);
    expect(Array.from(await base.get(ho))).toEqual([7, 7, 7]);
  });

  it('[rotate:wa-unreadable] a WhatsApp file sealed with a WA key that is not loaded is never sealed as plain, and the WA ring refuses to retire while it is there', async () => {
    const t = await makeCompany();
    const base = new MemoryObjectStore();
    const lost = key(), env = { FILE_KEY: key(), WA_TOKEN_KEY: key() } as NodeJS.ProcessEnv;
    const { m, media } = await withTenant(appDb(), t, async (tx) => {
      const c = randomUUID(), p = randomUUID(), m = randomUUID(), media = randomUUID();
      await tx.query(`INSERT INTO whatsapp_connection (id, tenant_id, purpose, phone_number_id, created_by) VALUES ($1, app_current_tenant(), 'customer', '1234567', 'system:test')`, [c]);
      await tx.query(`INSERT INTO wa_party (id, tenant_id, connection_id, number_hmac) VALUES ($1, app_current_tenant(), $2, $3)`, [p, c, 'd'.repeat(64)]);
      await tx.query(`INSERT INTO wa_message (id, tenant_id, party_id, direction, kind, status, at, expires_at) VALUES ($1, app_current_tenant(), $2, 'in', 'image', 'received', now(), now() + interval '30 days')`, [m, p]);
      return { m, media };
    });
    const k = `whatsapp/${t}/${media}`;
    await withTenant(appDb(), t, (tx) => tx.query(`INSERT INTO wa_media (id, tenant_id, message_id, meta_media_id, kind, status, object_key, sha256, scanned_by, expires_at) VALUES ($1, app_current_tenant(), $2, 'm', 'image', 'stored', $3, $4, 'test: clean', now() + interval '30 days')`, [media, m, k, 'e'.repeat(64)]));
    const sealedWa = new TextEncoder().encode(seal('WA', randomBytes(30).toString('base64'), { WA_TOKEN_KEY: lost } as NodeJS.ProcessEnv, `wa_message.media:${media}`));
    await base.put(k, sealedWa, 'x');
    const rep = await rotateRing(ownerDb(), 'FILE', { env, store: base, tenants: [t] });
    expect(rep.counts).toMatchObject({ unreadable: 1, plainSealed: 0 });
    expect(rep.usage.waLegacyUnreadable).toBe(1);
    expect(Buffer.from(await base.get(k)).equals(Buffer.from(sealedWa))).toBe(true);   // untouched
    const two = { ...env, WA_TOKEN_KEYS: `w2=${key()}`, WA_TOKEN_KEY_ACTIVE: 'w2' } as NodeJS.ProcessEnv;
    const no = await retireKey(ownerDb(), 'WA', 'default', { env: two, store: base, tenants: [t] });
    expect(no.retired).toBe(false);
    expect(no.why).toMatch(/1 of them do not open/);
    await expect(sealedObjectStore(base, env).get(k)).rejects.toThrow(/no loaded WA key opens/);
  });
});
