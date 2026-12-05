// Helpers of the access walk (access-walk.db.test.ts): signing in, making rows of one company, and a fingerprint of a company's data.
import { randomUUID } from 'node:crypto';
import { acceptInvite, createCompany } from '@spot/access';
import { withTenant } from '@spot/db';
import type { MailItem } from '@spot/mail';
import { appDb } from '../../../tools/dev/testkit.ts';

export type Who = { cookie: string; csrf: string; id: string };
export type Res = { status: number; json: any };
export const PW = 'correct-horse-battery';
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const fakeMail: Record<string, MailItem> = {};
export const server = { base: '' };

export async function call(method: string, path: string, who?: Who, body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const r = await fetch(server.base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}), ...headers }, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let json: any = t;
  try { json = t ? JSON.parse(t) : null; } catch { /* a file */ }
  return { status: r.status, json };
}
export const must = async (p: Promise<Res>): Promise<any> => { const r = await p; if (r.status >= 300) throw new Error(`fixture call failed: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
export const q = async <T = any>(tenant: string, sql: string, p: unknown[] = []) => withTenant(appDb(), tenant, async (tx) => (await tx.query(sql, p)).rows as T[]);
export const ins = async (tenant: string, table: string, row: Record<string, unknown>): Promise<string> => {
  const keys = Object.keys(row);
  return (await q<{ id: string }>(tenant, `INSERT INTO ${table} (tenant_id, ${keys.join(', ')}) VALUES (app_current_tenant(), ${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, keys.map((k) => row[k])))[0]!.id;
};

export async function signIn(email: string): Promise<Who> {
  const si = await fetch(server.base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = (si.headers.get('set-cookie') ?? '').split(';')[0]!;
  const me = (await call('GET', '/me', { cookie, csrf: '', id: '' })).json;
  return { cookie, csrf: me.csrf, id: me.user.id };
}
/**
 * A company the way the product makes one: an Admin from createCompany, then the Admin's invites for the Owner, the coordinators and (when `manager` is named) a Manager whose coordinator is the first one named
 * (the Managers switch is turned on and the assignment made through the Admin's own routes). `owner: 'also'` marks the Owner as also a coordinator (the account the older walks use to make partners and customers);
 * the default is a plain Owner (policy and aggregate reports only). `who` is [owner, ...coordinators] for the callers that count that way.
 */
export interface Staffed { tenant: string; who: Who[]; admin: Who; manager?: Who }
export async function company(name: string, domain: string, people: string[], o: { owner?: 'also' | 'plain'; manager?: string } = {}): Promise<Staffed> {
  const c = await createCompany(appDb(), { name, country: 'QA', adminEmail: `admin@${domain}` }, 'system:test');
  await acceptInvite(appDb(), c.inviteToken, 'Ada Admin', PW);
  const admin = await signIn(`admin@${domain}`);
  const invite = async (email: string, role: 'owner' | 'coordinator' | 'manager', display: string, alsoCoordinator = false) => {
    const inv = await must(call('POST', '/team/invites', admin, { email, role, ...(alsoCoordinator ? { alsoCoordinator: true } : {}) }));
    await acceptInvite(appDb(), inv.token, display, PW);
    return signIn(email);
  };
  const owner = await invite(`owner@${domain}`, 'owner', 'Olivia Owner', (o.owner ?? 'also') === 'also');
  const who = [owner];
  for (const p of people) who.push(await invite(`${p}@${domain}`, 'coordinator', `${p} Coordinator`));
  await q(c.tenantId, `UPDATE company_setting SET aqeel_enabled = true`);
  let manager: Who | undefined;
  if (o.manager) {
    manager = await invite(`${o.manager}@${domain}`, 'manager', `${o.manager} Manager`);
    await must(call('PATCH', '/settings/system', admin, { managersEnabled: true }));
    await must(call('PUT', `/team/users/${who[1]!.id}/manager`, admin, { managerId: manager.id }));
  }
  return { tenant: c.tenantId, who, admin, manager };
}

let seq = 0;
export const rfq = async (tenant: string, assignee: string, more: Record<string, unknown> = {}) => {
  const id = await ins(tenant, 'rfq', { reference: `RFQ-2026-${9000 + ++seq}`, assignee_id: assignee, created_by_id: assignee, ...more });
  const laneIds: string[] = [];
  for (let i = 1; i <= 2; i++) laneIds.push(await ins(tenant, 'rfq_lane', { rfq_id: id, seq: i, mode: 'FCL', origin_text: i === 1 ? 'Shanghai' : 'Hamad', dest_text: i === 1 ? 'Hamad' : 'Doha' }));
  return { id, laneIds };
};
const mailItem = (mailboxId: string, ref: string): MailItem => ({ mailboxId, providerId: ref, messageId: `<${ref}@t>`, inReplyTo: null, references: [], threadKey: null, from: { address: 'zed@carriers.test', name: 'Zed' }, replyTo: null, to: [], cc: [], subject: ref, receivedAt: new Date(), text: 'Can you help me with something?', rawHeaders: {}, senderCheck: { verified: true, note: null }, attachments: [{ filename: 'scan.png', mime: 'image/png', size: PNG.length, bytes: async () => new Uint8Array(PNG) }] } as unknown as MailItem);
export const mailbox = (tenant: string, userId: string, kind: 'personal' | 'common') => ins(tenant, 'mailbox', { user_id: userId, kind, provider: 'imap', address: `box-${++seq}-${randomUUID().slice(0, 6)}@walk.test` });
export async function card(tenant: string, box: string): Promise<string> {
  const ref = `card-${++seq}-${randomUUID().slice(0, 6)}`;
  fakeMail[ref] = mailItem(box, ref);
  return ins(tenant, 'triage_item', { mailbox_id: box, provider_ref: ref, kind: 'unreadable', from_addr: 'zed@carriers.test', subject: ref, reason: 'It could not be read.' });
}
export async function noise(tenant: string, box: string): Promise<{ id: string; ref: string }> {
  const ref = `noise-${++seq}-${randomUUID().slice(0, 6)}`;
  fakeMail[ref] = mailItem(box, ref);
  const id = await ins(tenant, 'inbound_ledger', { mailbox_id: box, message_key: ref.padEnd(64, '0'), from_addr: 'zed@carriers.test', subject: ref, received_at: new Date(), provider_ref: ref, outcome: 'noise', reason: 'no shipping words', finished_at: new Date() });
  return { id, ref };
}

/** Everything of a company a refused call must leave as it was. */
const WATCHED = ['company_setting', 'company_domain', 'company_port_alias', 'app_user', 'mailbox', 'customer', 'customer_contact', 'freight_partner', 'partner_route', 'rate_sheet', 'rate_line', 'margin_rule', 'destination_tariff', 'email_template', 'assignment_rule',
  'rfq', 'rfq_lane', 'rfq_message', 'rfq_party', 'rfq_outcome', 'partner_reply', 'partner_reply_file', 'partner_quote', 'quote_option', 'customer_quote', 'lane_review', 'customer_answer', 'amendment_proposal', 'timeline_event',
  'triage_item', 'inbound_ledger', 'approval_request', 'alert', 'aqeel_card', 'aqeel_conversation', 'aqeel_message', 'aqeel_polish', 'sanction_hit', 'sanction_screening'];
export async function snapshot(tenant: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of WATCHED) out[t] = (await q<{ h: string }>(tenant, `SELECT md5(coalesce(string_agg(x::text, ',' ORDER BY x::text), '')) AS h FROM ${t} x`))[0]!.h;
  return out;
}
