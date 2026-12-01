import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, describe } from 'vitest';
import { withTenant } from '@marsa/db';
import { googleConfig, googleConnector, imapConnector, mailNet, microsoftConfig, microsoftConnector, systemDns } from '@marsa/mail';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { FakeImap, makeCert } from '../../../packages/mail/test/fake-imap.ts';
import { connectorContract, type ContractHarness } from './connector-contract.ts';
import { newTenant, newUser, setupDb, testDeps } from './helpers.ts';

/** The one connector contract, run for every connector that exists: IMAP (Zoho and others), Google and Outlook. */

const stops: Array<() => Promise<unknown>> = [];
// Test files can share a process: leave the environment exactly as it was found.
const envBefore = { ...process.env };
afterAll(async () => {
  for (const s of stops.reverse()) await s();
  mailNet.dns = systemDns;
  for (const k of Object.keys(process.env)) if (!(k in envBefore)) delete process.env[k];
  Object.assign(process.env, envBefore);
});
process.env.MAIL_TOKEN_KEY ||= randomBytes(32).toString('base64');

async function base(name: string) {
  const db = await setupDb();
  stops.push(() => db.end());
  const deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  const run = randomUUID().slice(0, 8);
  const tenantId = await newTenant(db, `Contract ${name}`);
  return { db, deps, run, tenantId };
}
async function shipment(db: Awaited<ReturnType<typeof setupDb>>, tenantId: string, reference: string) {
  return withTenant(db, tenantId, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [reference])).rows[0].id as string);
}

describe('IMAP connector', () => {
  connectorContract(async (): Promise<ContractHarness> => {
    const b = await base('imap');
    const cert = await makeCert();
    process.env.MAIL_EXTRA_CA = cert.cert;
    mailNet.dns = { ...systemDns, lookup: async (h) => (h === 'localhost' ? [{ address: '127.0.0.1', family: 4 }] : systemDns.lookup(h)) };
    let imap = await new FakeImap(cert).start();
    stops.push(() => imap.stop());
    const connector = imapConnector(b.deps);
    let flags = '';
    return {
      name: 'imap', db: b.db, deps: b.deps, connector: connector as never,
      async setup() {
        const user = await newUser(b.db, b.tenantId, 'operations', { email: `c.${b.run}@zoho-contract.example` });
        imap.username = user.email;
        const reference = `CT-I-${b.run.toUpperCase()}`;
        const shipmentId = await shipment(b.db, b.tenantId, reference);
        const mb = await connector.connect({
          tenantId: b.tenantId, userId: user.id, actor: `user:${user.id}`, address: user.email, preset: 'zoho_org', password: imap.password,
          settings: { imap_host: 'localhost', imap_port: imap.port, imap_security: 'tls', smtp_host: 'localhost', smtp_port: 465, smtp_security: 'tls', username: user.email },
        });
        flags = imap.flagsSnapshot();
        return { tenantId: b.tenantId, userId: user.id, userEmail: user.email, mailboxId: mb.id, reference, shipmentId };
      },
      async addMail(raw, at) { imap.add(raw, { at }); flags = imap.flagsSnapshot(); },
      mailboxWrites() {
        const writes = imap.verbs().filter((v) => !['CAPABILITY', 'NOOP', 'LOGIN', 'LIST', 'EXAMINE', 'STATUS', 'UID SEARCH', 'UID FETCH', 'LOGOUT', 'STARTTLS'].includes(v));
        return writes.length + (imap.flagsSnapshot() === flags ? 0 : 1);
      },
      async failNextRead() { await imap.stop(); },
      async recover() {
        const old = imap;
        imap = await new FakeImap(cert).start(old.port);
        Object.assign(imap, { username: old.username, password: old.password, folders: old.folders, commands: old.commands });
      },
    };
  });
});

describe('Google connector', () => {
  connectorContract(async (): Promise<ContractHarness> => {
    const b = await base('google');
    const fake = await new FakeGoogle().start();
    stops.push(() => fake.stop());
    Object.assign(process.env, fake.env());
    const connector = googleConnector(b.deps, googleConfig());
    return {
      name: 'google', db: b.db, deps: b.deps, connector: connector as never,
      async setup() {
        const user = await newUser(b.db, b.tenantId, 'operations', { email: `g.${b.run}@example.test` });
        fake.address = user.email;
        const reference = `CT-G-${b.run.toUpperCase()}`;
        const shipmentId = await shipment(b.db, b.tenantId, reference);
        const mb = await connector.connect({
          tenantId: b.tenantId, userId: user.id, actor: `user:${user.id}`, purpose: 'read',
          tokens: { access_token: fake.accessToken, refresh_token: 'rt-1', expires_at: Date.now() + 3_600_000, scope: fake.grantedScope },
        });
        return { tenantId: b.tenantId, userId: user.id, userEmail: user.email, mailboxId: mb.id, reference, shipmentId };
      },
      async addMail(raw, at) { fake.add(raw, { at: at?.getTime() }); },
      mailboxWrites() { return fake.forbiddenWrites().length; },
      async failNextRead() { fake.failNext = 1; },
      async recover() {},
    };
  });
});

describe('Outlook connector', () => {
  connectorContract(async (): Promise<ContractHarness> => {
    const b = await base('microsoft');
    const fake = await new FakeGraph().start();
    stops.push(() => fake.stop());
    Object.assign(process.env, fake.env());
    const connector = microsoftConnector(b.deps, microsoftConfig());
    return {
      name: 'microsoft', db: b.db, deps: b.deps, connector: connector as never,
      async setup() {
        const user = await newUser(b.db, b.tenantId, 'operations', { email: `o.${b.run}@example.test` });
        fake.address = user.email;
        const reference = `CT-M-${b.run.toUpperCase()}`;
        const shipmentId = await shipment(b.db, b.tenantId, reference);
        const mb = await connector.connect({
          tenantId: b.tenantId, userId: user.id, actor: `user:${user.id}`,
          tokens: { access_token: fake.accessToken, refresh_token: 'ms-rt-1', expires_at: Date.now() + 3_600_000, scope: fake.grantedScope },
        });
        return { tenantId: b.tenantId, userId: user.id, userEmail: user.email, mailboxId: mb.id, reference, shipmentId };
      },
      async addMail(raw, at) { fake.add(raw, { at: at?.getTime() }); },
      mailboxWrites() { return fake.forbiddenWrites().length; },
      // The Outlook client tries a 503 again (GRAPH_RETRIES), so one failed answer is no longer a failed read: the server keeps failing until recover().
      async failNextRead() { fake.failNext = 1000; },
      async recover() { fake.failNext = 0; },
    };
  });
});
