import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '@marsa/access';
import { claimLinkToken, issueLinkToken, LINK_TOKEN_TTL_MS, reachableChannel, tenantForAddress, addressHash } from '@marsa/channels';
import { createPool, withTenant, type Db } from '@marsa/db';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables, seedTenant } from '../../../tools/scripts/seed.ts';

// TELEGRAM T5: a valid token links once; it fails a second time, after expiry, and for an account another company has.

let db: Db;
const now = new Date('2026-11-16T10:00:00Z');
const later = (ms: number) => new Date(now.getTime() + ms);
const tgId = () => String(Math.floor(1e9 + Math.random() * 8e9));

async function company(name: string) {
  const tenantId = randomUUID();
  await seedTenant(db, tenantId, `${name} ${tenantId.slice(0, 6)}`);
  const userId = await withTenant(db, tenantId, (tx) => createUser(tx, {
    email: `owner.${randomUUID().slice(0, 8)}@test.local`, displayName: `${name} Owner`, role: 'owner', password: 'correct horse battery',
  }, 'system:test'));
  return { tenantId, userId, name: `${name} Owner` };
}
const issue = (c: { tenantId: string; userId: string }, at = now) => withTenant(db, c.tenantId, (tx) => issueLinkToken(tx, { userId: c.userId, kind: 'telegram', now: at }));

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
});
afterAll(async () => db.end());

describe('linking a Telegram account', () => {
  it('a valid token links once: the account is verified, opted in, registered, and the name comes back', async () => {
    const a = await company('Alpha');
    const { token, expiresAt } = await issue(a);
    expect(token).toHaveLength(43);
    expect(expiresAt.getTime() - now.getTime()).toBe(LINK_TOKEN_TTL_MS);
    const address = tgId();
    const r = await claimLinkToken(db, { token, kind: 'telegram', address, now: later(60_000) });
    expect(r).toEqual({ status: 'linked', tenantId: a.tenantId, userId: a.userId, displayName: a.name });
    const entries = await withTenant(db, a.tenantId, async (tx) => (await tx.query(`SELECT actor, data FROM audit_entry WHERE action = 'person_channel.linked'`)).rows);
    expect(entries).toEqual([{ actor: 'telegram:link', data: { kind: 'telegram', user_id: a.userId } }]);
    expect(JSON.stringify(entries)).not.toContain(address);
    expect(await withTenant(db, a.tenantId, (tx) => reachableChannel(tx, 'telegram', address))).toMatchObject({ user_id: a.userId, kind: 'telegram', address });
    expect(await tenantForAddress(db, 'telegram', address)).toBe(a.tenantId);
  });

  it('only the hash of the token is stored', async () => {
    const a = await company('Hash');
    const { token } = await issue(a);
    const rows = (await db.query(`SELECT token_hash FROM channel_link_token WHERE tenant_id = $1`, [a.tenantId])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('fails a second time, and the second account is not linked', async () => {
    const a = await company('Once');
    const { token } = await issue(a);
    expect((await claimLinkToken(db, { token, kind: 'telegram', address: tgId(), now })).status).toBe('linked');
    const second = tgId();
    expect(await claimLinkToken(db, { token, kind: 'telegram', address: second, now })).toEqual({ status: 'invalid' });
    expect(await tenantForAddress(db, 'telegram', second)).toBeNull();
  });

  it('two taps at once: exactly one links', async () => {
    const a = await company('Race');
    const { token } = await issue(a);
    const results = await Promise.all([tgId(), tgId()].map((address) => claimLinkToken(db, { token, kind: 'telegram', address, now })));
    expect(results.map((r) => r.status).sort()).toEqual(['invalid', 'linked']);
  });

  it('fails after the 15 minutes', async () => {
    const a = await company('Expiry');
    const { token } = await issue(a);
    const address = tgId();
    expect(await claimLinkToken(db, { token, kind: 'telegram', address, now: later(LINK_TOKEN_TTL_MS) })).toEqual({ status: 'invalid' });
    expect(await tenantForAddress(db, 'telegram', address)).toBeNull();
    // Still inside the window it would have worked.
    expect((await claimLinkToken(db, { token, kind: 'telegram', address, now: later(LINK_TOKEN_TTL_MS - 1) })).status).toBe('linked');
  });

  it('fails for an account another company has linked, and the token stays unused', async () => {
    const a = await company('First'), b = await company('Second');
    const address = tgId();
    expect((await claimLinkToken(db, { token: (await issue(a)).token, kind: 'telegram', address, now })).status).toBe('linked');
    const t = await issue(b);
    expect(await claimLinkToken(db, { token: t.token, kind: 'telegram', address, now })).toEqual({ status: 'address_registered' });
    expect(await tenantForAddress(db, 'telegram', address)).toBe(a.tenantId);
    expect(await withTenant(db, b.tenantId, (tx) => reachableChannel(tx, 'telegram', address))).toBeNull();
    const row = (await db.query(`SELECT used_at FROM channel_link_token WHERE tenant_id = $1`, [b.tenantId])).rows[0];
    expect(row.used_at).toBeNull();
    // The same token still links a different account of this person.
    expect((await claimLinkToken(db, { token: t.token, kind: 'telegram', address: tgId(), now })).status).toBe('linked');
  });

  it('an unknown, malformed or wrong-length token is invalid, with no hint which', async () => {
    for (const token of ['', 'short', 'x'.repeat(43), 'x'.repeat(44), 'not valid!'.padEnd(43, 'a'), "'; DROP TABLE person_channel; --"]) {
      expect(await claimLinkToken(db, { token, kind: 'telegram', address: tgId(), now }), token).toEqual({ status: 'invalid' });
    }
  });

  it('the registry holds a hash, not the Telegram id', async () => {
    const a = await company('Reg');
    const address = tgId();
    await claimLinkToken(db, { token: (await issue(a)).token, kind: 'telegram', address, now });
    const rows = (await db.query(`SELECT address_hash FROM channel_registry WHERE kind = 'telegram' AND tenant_id = $1`, [a.tenantId])).rows;
    expect(rows).toEqual([{ address_hash: addressHash('telegram', address) }]);
  });
});
