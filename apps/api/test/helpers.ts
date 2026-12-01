import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createUser, type Department, type Role } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { seedReferenceData } from '@marsa/kernel';
import { handleJob, InlineQueue, loadRules, RULES_DIR, type Deps } from '@marsa/module-consistency';
import { MemoryObjectStore, NoopScanner, PdfTextLayerOcr } from '@marsa/platform';
import { migrate } from '../../../packages/db/src/migrate.ts';
import { seedReferenceTables, seedTenant } from '../../../tools/scripts/seed.ts';
import { createApp } from '../src/app.module.ts';

export const PASSWORD = 'correct horse battery';

export async function setupDb(): Promise<Db> {
  await migrate();
  await seedReferenceTables();
  return createPool();
}

export async function newTenant(db: Db, name = 'API Test'): Promise<string> {
  const id = randomUUID();
  await seedTenant(db, id, `${name} ${id.slice(0, 6)}`);
  return id;
}

export async function newUser(db: Db, tenantId: string, role: Role, opts: { scope?: 'all' | 'assigned'; verified?: boolean; email?: string; department?: Department } = {}) {
  const email = opts.email ?? `${role}.${randomUUID().slice(0, 8)}@test.local`;
  const id = await withTenant(db, tenantId, (tx) => createUser(tx, { email, displayName: `${role} user`, role, password: PASSWORD, scope: opts.scope, verified: opts.verified ?? true, department: opts.department }, 'system:test'));
  if (opts.verified === false) await withTenant(db, tenantId, (tx) => tx.query(`UPDATE app_user SET verification_required = false WHERE id = $1`, [id]));
  return { id, email };
}

export function testDeps(db: Db, now?: () => Date): Deps & { queue: InlineQueue; store: MemoryObjectStore } {
  const queue = new InlineQueue();
  const deps = {
    db, store: new MemoryObjectStore(), scanner: new NoopScanner(), ocr: new PdfTextLayerOcr(),
    llm: { id: 'none', structure: async () => { throw new Error('no LLM in tests'); }, classify: async () => { throw new Error('no LLM in tests'); } },
    ref: seedReferenceData(), rules: loadRules(RULES_DIR), queue, now: now ?? (() => new Date()), maxPagesWithoutConfirmation: 30,
  } as Deps & { queue: InlineQueue; store: MemoryObjectStore };
  queue.handler = (job) => handleJob(deps, job);
  return deps;
}

/** A running API on a random loopback port, and a tiny cookie-keeping client per person. */
export async function startApi(deps: Deps) {
  const app = await createApp(deps);
  if (!process.env.API_TEST_LOG) app.useLogger(false);
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  return { app, base: `http://127.0.0.1:${port}`, close: () => app.close() };
}

export class Client {
  cookies = new Map<string, string>();
  constructor(readonly base: string) {}

  get csrf() { return this.cookies.get('marsa_csrf') ?? ''; }

  async req(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = { ...extra };
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
    if (method !== 'GET' && this.csrf && !('x-csrf-token' in extra)) headers['x-csrf-token'] = this.csrf;
    let payload: FormData | string | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(`${this.base}${path}`, { method, headers, body: payload });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair!.indexOf('=');
      const name = pair!.slice(0, i);
      const value = decodeURIComponent(pair!.slice(i + 1));
      if (!value || /expires=Thu, 01 Jan 1970/i.test(c)) this.cookies.delete(name); else this.cookies.set(name, value);
    }
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  }

  /** A GET whose body is not JSON (a PDF): the raw response. */
  getRaw(path: string) { return fetch(`${this.base}${path}`, { headers: { cookie: [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') } }); }
  get(path: string) { return this.req('GET', path); }
  post(path: string, body?: unknown, extra?: Record<string, string>) { return this.req('POST', path, body ?? {}, extra); }
  patch(path: string, body?: unknown) { return this.req('PATCH', path, body ?? {}); }

  async signIn(email: string, password = PASSWORD) {
    const r = await this.post('/auth/sign-in', { email, password });
    if (r.status !== 200) throw new Error(`sign-in failed: ${r.status} ${JSON.stringify(r.body)}`);
    return this;
  }
}
