import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany } from '@marsa/access';
import type { ChannelAdapter, Out, SendAuthority } from '@marsa/channels';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import type { Deps } from '@marsa/module-consistency';
import { alertDraft, alertTask, getPref, markDelivery, NOTICE_KINDS, noticeText, pendingDeliveries, queueDigests, queueNotices, setPref } from '@marsa/module-workflow';
import { migrate } from '../../../packages/db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { noticesEverywhere } from '../src/notices.ts';

/**
 * Alert delivery, INTERNAL ONLY (D-52): off until a person turns it on, only the kinds and channels they chose, once per alert, to their OWN linked Telegram chat or own verified email (the address
 * is read from their account, never from an alert), a daily digest at their hour, retries that stop, and nothing at all to anyone else.
 */
loadEnv();
const BASE = 'https://app.marsa.test';
let db: Db, T: string, owner: string, ana: string, ben: string;
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const NOW = new Date('2026-11-20T09:30:00Z');
const alert = (user: string, kind: string, data: Record<string, unknown> = {}, o: { shipment?: string | null; job?: string | null; at?: Date } = {}) => tx(async (t) => (await t.query(
  `INSERT INTO user_alert (tenant_id, user_id, kind, data, shipment_id, job_id, created_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, COALESCE($6::timestamptz, now())) RETURNING id`, [user, kind, JSON.stringify(data), o.shipment ?? null, o.job ?? null, o.at ?? null])).rows[0].id as string);
const link = (user: string, address = String(Math.floor(Math.random() * 1e9) + 1e9)) => tx((t) => t.query(`INSERT INTO person_channel (tenant_id, user_id, kind, address, verified_at, opted_in_at, created_by) VALUES (app_current_tenant(), $1, 'telegram', $2, now(), now(), 'test')`, [user, address]));
const deliveries = (user?: string) => tx(async (t) => (await t.query(`SELECT user_id, channel, kind, status, subject, body, buttons, error, attempts FROM notice_delivery WHERE ($1::uuid IS NULL OR user_id = $1) ORDER BY created_at, channel, kind, body`, [user ?? null])).rows);
// The language of notices is the user's own language (D-64), so the helper sets it there.
const pref = (user: string, p: Parameters<typeof setPref>[3]) => tx(async (t) => { if (p.lang) await t.query(`UPDATE app_user SET language = $2 WHERE id = $1`, [user, p.lang]); return setPref(t, 'user:test', user, p); });

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  const reg = await registerCompany(db, { companyName: 'Notice Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@notice.test`, password: 'a-long-password-1' });
  T = reg.tenantId; owner = reg.userId;
  const mk = (name: string, role: 'staff' | 'operations', department?: 'accounts') => tx((t) => createUser(t, { email: `${name}.${randomUUID().slice(0, 6)}@notice.test`, displayName: name, role, password: 'a-long-password-1', verified: true, department } as never, 'test'));
  ana = await mk('Ana', 'staff', 'accounts'); ben = await mk('Ben', 'operations');
  await tx((t) => t.query(`UPDATE app_user SET timezone = 'Asia/Qatar' WHERE id = ANY($1)`, [[owner, ana, ben]]));
});
afterAll(async () => db.end());

describe('preferences are the person\'s own, off by default, and can only name what can be reached', () => {
  it('everything is off until the person turns it on', async () => {
    expect(await tx((t) => getPref(t, ana))).toMatchObject({ telegram: false, email: false, kinds: [], digest: false, lang: 'en', telegramLinked: false, emailVerified: true });
    await alert(ana, 'rule_alert', { text: 'Nothing is chosen yet' });
    expect(await tx((t) => queueNotices(t, BASE))).toBe(0);            // nothing opted in: nothing queued
  });
  it('Telegram needs a linked chat, email a verified address, kinds must be known, the hour 0 to 23', async () => {
    await expect(pref(ana, { telegram: true })).rejects.toMatchObject({ message: expect.stringMatching(/Link your Telegram chat/) });
    await expect(pref(ana, { kinds: ['password_reset' as never] })).rejects.toMatchObject({ message: expect.stringMatching(/cannot be sent/) });
    await expect(pref(ana, { digestHour: 24 })).rejects.toMatchObject({ message: expect.stringMatching(/0 to 23/) });
    await tx((t) => t.query(`UPDATE app_user SET email_verified_at = NULL WHERE id = $1`, [ben]));
    await expect(pref(ben, { email: true })).rejects.toMatchObject({ message: expect.stringMatching(/Confirm your email/) });
    await tx((t) => t.query(`UPDATE app_user SET email_verified_at = now() WHERE id = $1`, [ben]));
    expect(NOTICE_KINDS).toEqual(['rule_alert', 'report_ready', 'task_assigned', 'customs_hold', 'arrival_moved', 'sanctions_hit', 'draft_ready']);
  });
});

describe('what is queued', () => {
  it('only the kinds and channels the person chose, once per alert and channel, nothing made before they chose, nothing older than two days', async () => {
    await link(ana);
    await tx((t) => t.query(`UPDATE app_user SET email_verified_at = now() WHERE id = $1`, [ana]));
    await alert(ana, 'rule_alert', { text: 'Early one' }, { at: new Date(Date.now() - 3600_000) });   // before the settings: never sent
    await pref(ana, { telegram: true, email: true, kinds: ['rule_alert', 'customs_hold', 'sanctions_hit'] });
    const a1 = await alert(ana, 'rule_alert', { text: 'J-26-00001 (sales) has had no change for more than 5 days.', href: '/jobs/abc' });
    await alert(ana, 'customs_hold', { label: 'Customs hold', reference: 'SHP-1' }, { shipment: null });
    await alert(ana, 'milestone', { label: 'Arrived', reference: 'SHP-2' });          // not a kind she chose
    await alert(ana, 'report_ready', { report: 'jobs' });                              // not chosen
    await alert(ben, 'rule_alert', { text: 'Ben never opted in' });                    // another person, nothing chosen
    expect(await tx((t) => queueNotices(t, BASE))).toBe(4);                            // two alerts x two channels
    expect(await tx((t) => queueNotices(t, BASE))).toBe(0);                            // once
    const d = await deliveries(ana);
    expect(d.map((x) => [x.channel, x.kind, x.status]).sort()).toEqual([['email', 'customs_hold', 'pending'], ['email', 'rule_alert', 'pending'], ['telegram', 'customs_hold', 'pending'], ['telegram', 'rule_alert', 'pending']]);
    expect(d.find((x) => x.channel === 'email' && x.kind === 'rule_alert')!.body).toBe(`J-26-00001 (sales) has had no change for more than 5 days.\nOpen: ${BASE}/jobs/abc`);
    expect(await deliveries(ben)).toEqual([]);
    expect(a1).toBeTruthy();
  });
  it('the message language is the person\'s choice, in Arabic too; a task and a draft say what is asked of them', async () => {
    await pref(ben, { telegram: false, email: true, kinds: ['task_assigned', 'sanctions_hit', 'arrival_moved', 'draft_ready'], lang: 'ar' });
    await tx(async (t) => { await alertTask(t, ben, 'Check the carrier invoice GSL-1', '/invoices/abc'); });
    await alert(ben, 'sanctions_hit', { reference: 'SHP-9', hits: 2 });
    await alert(ben, 'arrival_moved', { reference: 'SHP-9', delta_hours: -6 });
    expect(await tx((t) => queueNotices(t, BASE))).toBe(3);
    const d = await deliveries(ben);
    expect(d.map((x) => x.body.split('\n')[0]).sort()).toEqual(['احتمال تطابق مع قوائم العقوبات في SHP-9: 2 للمراجعة.', 'تغيّر موعد وصول SHP-9 بمقدار 6 ساعة أبكر.', 'مهمة جديدة لك: Check the carrier invoice GSL-1'].sort());
    expect(d.find((x) => x.kind === 'task_assigned')!.body).toContain(`افتح: ${BASE}/invoices/abc`);
    expect(d.every((x) => x.channel === 'email' && /^MARSA: /.test(x.subject))).toBe(true);
  });
  it('a draft alert offers "Read and approve" on Telegram only for the two customer drafts the automation writes; the email only says it is waiting', async () => {
    await link(ben);
    await pref(ben, { telegram: true, kinds: ['draft_ready', 'task_assigned', 'sanctions_hit', 'arrival_moved'] });
    const job = await tx(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, assignee_user_id) VALUES (app_current_tenant(), 'J-N-1', 'sales', 's', 'test', 'Argus', $1) RETURNING id`, [ben])).rows[0].id as string);
    const msgId = randomUUID(), other = randomUUID();
    await tx(async (t) => { await alertDraft(t, { id: job, reference: 'J-N-1', assignee_user_id: ben }, { id: msgId, kind: 'status_update' }); await alertDraft(t, { id: job, reference: 'J-N-1', assignee_user_id: ben }, { id: other, kind: 'rfq' }); await alertDraft(t, { id: job, reference: 'J-N-1', assignee_user_id: null }, { id: randomUUID(), kind: 'status_update' }); });
    expect(await tx((t) => queueNotices(t, BASE))).toBe(4);   // two drafts x (email + telegram); the one with no owner makes no alert
    const d = (await deliveries(ben)).filter((x) => x.kind === 'draft_ready');
    const tg = d.filter((x) => x.channel === 'telegram'), em = d.filter((x) => x.channel === 'email');
    expect(tg.map((x) => JSON.stringify(x.buttons)).sort()).toEqual([JSON.stringify([{ id: `d1:${msgId}`, title: 'اقرأ ووافق' }]), 'null'].sort());   // one has the button (the status update), the other (an RFQ) none
    expect(em.every((x) => x.buttons === null)).toBe(true);
    expect(noticeText({ id: 'x', kind: 'draft_ready', data: { reference: 'J-N-1', kind: 'payment_reminder', job_message_id: msgId }, shipment_id: null, job_id: job }, 'en', BASE).buttons).toEqual([{ id: `d1:${msgId}`, title: 'Read and approve' }]);
  });
  it('more than 20 an hour on one channel: the rest are skipped with a reason (they stay in the app)', async () => {
    const cara = await tx((t) => createUser(t, { email: `cara.${randomUUID().slice(0, 6)}@notice.test`, displayName: 'Cara', role: 'operations', password: 'a-long-password-1', verified: true } as never, 'test'));
    await pref(cara, { email: true, kinds: ['rule_alert'] });
    for (let i = 0; i < 25; i++) await alert(cara, 'rule_alert', { text: `Item ${i}` });
    await tx((t) => queueNotices(t, BASE));
    const d = await deliveries(cara);
    expect(d.filter((x) => x.status === 'pending')).toHaveLength(20);
    expect(d.filter((x) => x.status === 'skipped')).toHaveLength(5);
    expect(d.find((x) => x.status === 'skipped')!.error).toMatch(/More than 20 an hour/);
  });
});

describe('who it can go to: only the person\'s own account', () => {
  it('the address comes from the account, never from the alert; no linked chat, no verified email, or a deactivated person is skipped', async () => {
    const dan = await tx((t) => createUser(t, { email: `dan.${randomUUID().slice(0, 6)}@notice.test`, displayName: 'Dan', role: 'operations', password: 'a-long-password-1', verified: true } as never, 'test'));
    await pref(dan, { email: true, kinds: ['rule_alert'] });
    await alert(dan, 'rule_alert', { text: 'Hello', email: 'attacker@evil.example', to: 'attacker@evil.example', telegram: '999' });
    await tx((t) => queueNotices(t, BASE));
    const own = await tx(async (t) => (await t.query(`SELECT email FROM app_user WHERE id = $1`, [dan])).rows[0].email as string);
    const p = (await tx((t) => pendingDeliveries(t, T))).filter((x) => x.userId === dan);
    expect(p).toHaveLength(1);
    expect(p[0]!.to).toBe(own);
    expect(JSON.stringify(p)).not.toContain('attacker');
    // the chat is unlinked after the message was queued: skipped, not sent anywhere else
    await tx((t) => t.query(`UPDATE app_user SET status = 'deactivated' WHERE id = $1`, [dan]).catch(() => t.query(`UPDATE app_user SET status = 'inactive' WHERE id = $1`, [dan])));
    await tx((t) => markDelivery(t, p[0]!.id, 'failed', 'x'));                       // back to pending (attempt 1)
    expect((await tx((t) => pendingDeliveries(t, T))).filter((x) => x.userId === dan)).toEqual([]);
    expect((await deliveries(dan))[0]).toMatchObject({ status: 'skipped', error: 'No verified email address.' });
  });
});

describe('the daily digest', () => {
  it('once a local day, from the hour the person chose, only what there is; the Owner and Accounts also hear of late invoices', async () => {
    const eve = await tx((t) => createUser(t, { email: `eve.${randomUUID().slice(0, 6)}@notice.test`, displayName: 'Eve', role: 'operations', password: 'a-long-password-1', verified: true } as never, 'test'));
    await tx((t) => t.query(`UPDATE app_user SET timezone = 'Asia/Qatar' WHERE id = $1`, [eve]));
    await pref(eve, { email: true, digest: true, digestHour: 8, lang: 'en' });
    // 09:30 UTC is 12:30 in Doha: past 08:00. Nothing to say yet: nothing is sent, but the day is marked.
    expect(await queueDigests(db, T, NOW, BASE)).toBe(0);
    expect(await queueDigests(db, T, new Date(NOW.getTime() + 3600_000), BASE)).toBe(0);
    await tx((t) => t.query(`UPDATE notice_pref SET digest_last_on = NULL WHERE user_id = $1`, [eve]));
    await tx((t) => t.query(`INSERT INTO user_task (tenant_id, user_id, title, created_by) VALUES (app_current_tenant(), $1, 'Chase the carrier for the revised B/L', 'test')`, [eve]));
    await alert(eve, 'milestone', { label: 'Arrived', reference: 'SHP-5' });
    expect(await queueDigests(db, T, NOW, BASE)).toBe(1);
    expect(await queueDigests(db, T, new Date(NOW.getTime() + 600_000), BASE)).toBe(0);    // not twice the same day
    const d = (await deliveries(eve)).filter((x) => x.kind === 'digest');
    expect(d).toHaveLength(1);
    expect(d[0]!.body).toContain('Open tasks (1):\n- Chase the carrier for the revised B/L');
    expect(d[0]!.body).toContain('Unread alerts: 1');
    expect(d[0]!.body).toContain(`${BASE}/today`);
    // tomorrow, with the hour not yet reached in Doha (04:00 UTC = 07:00): not yet
    await tx((t) => t.query(`INSERT INTO user_task (tenant_id, user_id, title, created_by) VALUES (app_current_tenant(), $1, 'Another', 'test')`, [eve]));
    expect(await queueDigests(db, T, new Date('2026-11-21T04:00:00Z'), BASE)).toBe(0);
    expect(await queueDigests(db, T, new Date('2026-11-21T05:30:00Z'), BASE)).toBe(1);     // 08:30 in Doha
  });
  it('it is in Arabic when the person chose Arabic, and is never made for someone who turned it off or chose no channel', async () => {
    const fay = await tx((t) => createUser(t, { email: `fay.${randomUUID().slice(0, 6)}@notice.test`, displayName: 'Fay', role: 'operations', password: 'a-long-password-1', verified: true } as never, 'test'));
    await tx((t) => t.query(`INSERT INTO user_task (tenant_id, user_id, title, created_by) VALUES (app_current_tenant(), $1, 'متابعة شهادة المنشأ', 'test')`, [fay]));
    await pref(fay, { email: true, digest: true, digestHour: 0, lang: 'ar' });
    expect(await queueDigests(db, T, NOW, BASE)).toBeGreaterThanOrEqual(1);
    expect((await deliveries(fay))[0]!.body).toContain('مهام مفتوحة (1):\n- متابعة شهادة المنشأ');
    const gus = await tx((t) => createUser(t, { email: `gus.${randomUUID().slice(0, 6)}@notice.test`, displayName: 'Gus', role: 'operations', password: 'a-long-password-1', verified: true } as never, 'test'));
    await pref(gus, { digest: true, digestHour: 0 });                     // a digest but no channel: nothing
    await queueDigests(db, T, NOW, BASE);
    expect(await deliveries(gus)).toEqual([]);
  });
});

describe('the worker sends to the person\'s own channels, and failures stop', () => {
  const deps = () => ({ db } as unknown as Deps);
  const fakeTelegram = (fail = false) => { const sent: Array<{ to: string; out: Out; authority: SendAuthority }> = []; const a: ChannelAdapter = { kind: 'telegram', verify: () => ({ ok: true }), parse: () => [], send: async (to, out, authority) => { if (fail) return { ok: false, error: 'telegram down' }; sent.push({ to, out, authority }); return { ok: true, providerMessageId: `tg-${randomUUID()}` }; } }; return { a, sent }; };
  it('sends each pending message to the right place and records it; an email goes to the account address', async () => {
    const ana_addr = await tx(async (t) => (await t.query(`SELECT address FROM person_channel WHERE user_id = $1 AND kind = 'telegram'`, [ana])).rows[0].address as string);
    const ana_mail = await tx(async (t) => (await t.query(`SELECT email FROM app_user WHERE id = $1`, [ana])).rows[0].email as string);
    const tg = fakeTelegram(); const mails: Array<{ to: string; subject: string; text: string }> = [];
    const out = await noticesEverywhere(deps(), { telegram: tg.a, mailer: { id: 'fake', send: async (m) => { mails.push(m); } }, base: BASE }, NOW, () => undefined, [T]);
    expect(out.join(' ')).toMatch(/sent/);
    expect(tg.sent.every((s) => s.authority.audience === 'person')).toBe(true);        // only ever a person's own chat
    expect(tg.sent.filter((s) => s.to === ana_addr).length).toBeGreaterThanOrEqual(2);
    expect(tg.sent.find((s) => s.out.kind === 'buttons' && (s.out as { buttons: Array<{ id: string }> }).buttons[0]!.id.startsWith('d1:'))).toBeTruthy();
    expect(mails.some((m) => m.to === ana_mail && /5 days/.test(m.text))).toBe(true);
    expect(mails.every((m) => !/attacker/.test(m.to))).toBe(true);
    expect((await deliveries()).filter((x) => x.status === 'pending')).toEqual([]);
    expect(await tx(async (t) => Number((await t.query(`SELECT count(*) AS n FROM channel_message WHERE direction = 'out' AND status = 'sent'`)).rows[0].n))).toBeGreaterThanOrEqual(3);
  });
  it('a channel that is not set up skips (with a reason); a failing one is tried three times and then left failed, and never blocks the others', async () => {
    const hal = await tx((t) => createUser(t, { email: `hal.${randomUUID().slice(0, 6)}@notice.test`, displayName: 'Hal', role: 'operations', password: 'a-long-password-1', verified: true } as never, 'test'));
    await link(hal);
    await pref(hal, { telegram: true, email: true, kinds: ['rule_alert'] });
    await alert(hal, 'rule_alert', { text: 'Hal item' }, {});
    await tx((t) => queueNotices(t, BASE));
    const sent: string[] = [];
    await noticesEverywhere(deps(), { telegram: fakeTelegram(true).a, mailer: { id: 'f', send: async (m) => { sent.push(m.to); } }, base: BASE }, NOW, () => undefined, [T]);
    let d = await deliveries(hal);
    expect(d.find((x) => x.channel === 'email')).toMatchObject({ status: 'sent' });
    expect(d.find((x) => x.channel === 'telegram')).toMatchObject({ status: 'pending', attempts: 1, error: expect.stringMatching(/telegram down/) });
    for (let i = 0; i < 3; i++) await noticesEverywhere(deps(), { telegram: fakeTelegram(true).a, mailer: null, base: BASE }, NOW, () => undefined, [T]);
    d = await deliveries(hal);
    expect(d.find((x) => x.channel === 'telegram')).toMatchObject({ status: 'failed', attempts: 3 });
    // not set up at all: skipped with a reason
    const ivy = await tx((t) => createUser(t, { email: `ivy.${randomUUID().slice(0, 6)}@notice.test`, displayName: 'Ivy', role: 'operations', password: 'a-long-password-1', verified: true } as never, 'test'));
    await pref(ivy, { email: true, kinds: ['rule_alert'] });
    await alert(ivy, 'rule_alert', { text: 'Ivy item' }, {});
    await noticesEverywhere(deps(), { telegram: null, mailer: null, base: BASE }, NOW, () => undefined, [T]);
    expect((await deliveries(ivy))[0]).toMatchObject({ status: 'skipped', error: expect.stringMatching(/not set up/) });
  });
});
