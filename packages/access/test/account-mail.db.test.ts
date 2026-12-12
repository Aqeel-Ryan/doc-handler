import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { FakeSystemMailer, linkMail, accessEndMail } from '@spot/kernel';
import {
  acceptInvite, AuthError, beginSignIn, CLOSED_TEXT, completeMfaSignIn, confirmMfaSetup, createInvite, deliverAccessReminderEmails, FORGOT_FLOOR_MS, inviteInfo, operatorActions, operatorAddCompany, operatorSendAdminLink,
  purgeAccountTokens, requestPasswordReset, resetMfaForUser, resetPassword, RESET_ASKS_PER_ADDRESS_PER_HOUR, sendInviteMail, sessionUser, startMfaSetup, upsertOperator, userHasMfa, type OperatorDb,
} from '../src/index.ts';
import { closeDbs, operatorDb as makeOperatorDb, ownerDb } from '../../../tools/dev/testkit.ts';
import { auditCount, connect, newCompany, newUser, outcome, PASSWORD, totp, uniqueEmail, wrong } from './helpers.ts';

/** ROUND 7.2 (decision 75): the system sender's mails, one-time sign-up links, "Forgot password", the reminders by email, and the operator's fresh Admin link. A fake mailer stands for the mail server. */
let db: Db;
const ORIGIN = 'https://spot.example.test';
const now = () => new Date();
const MIN = 60_000, DAY = 86_400_000;
beforeAll(() => { db = connect(); });
afterAll(async () => { await db.end(); await closeDbs(); });
const linkOf = (m: FakeSystemMailer, to: string) => m.linkTo(to)!;
const tokenOf = (link: string) => link.split('/').pop()!;
const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

describe('the mail the system sender writes', () => {
  it('a sign-up mail is ONE plain sentence and the link, in English and in Arabic, with no company, name or role in it', () => {
    for (const lang of ['en', 'ar'] as const) {
      for (const kind of ['invite', 'reset'] as const) {
        const m = linkMail(kind, lang, `${ORIGIN}/x/tok`);
        const lines = m.text.trim().split('\n').filter(Boolean);
        expect(lines).toHaveLength(2);                 // the sentence, the link
        expect(lines[1]).toBe(`${ORIGIN}/x/tok`);
        expect(m.text).not.toMatch(/<|html/i);
      }
    }
    expect(linkMail('invite', 'en', 'L').text).toContain('Open this link to set up your MARSA Spot account. It works once and expires in 7 days.');
    expect(accessEndMail('en', '2026-12-31', 7).text.trim()).toBe('Your MARSA Spot access ends in 7 days, on 2026-12-31.');
    expect(accessEndMail('en', '2026-12-31', 1).text.trim()).toBe('Your MARSA Spot access ends tomorrow, on 2026-12-31.');
    expect(accessEndMail('ar', '2026-12-31', 7).text).toMatch(/[؀-ۿ].*2026-12-31/);
  });
});

describe('invitation links: one use, seven days, exactly the address they went to', () => {
  it('the mail holds the link and nothing of the company; the invitation is for the address, valid 7 days', async () => {
    const { tenantId } = await newCompany(db, 'Secret Freight Name');
    const mailer = new FakeSystemMailer();
    const to = uniqueEmail('invitee');
    const inv = await withTenant(db, tenantId, (tx) => createInvite(tx, to, 'coordinator', 'system:test', now()));
    await sendInviteMail(mailer, ORIGIN, to, inv.token);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.to).toBe(to);
    expect(mailer.sent[0]!.text).not.toMatch(/Secret Freight|coordinator|RFQ|customer/i);
    expect(mailer.sent[0]!.text.trim().split('\n').filter(Boolean)).toHaveLength(2);
    expect(Math.round((inv.expiresAt.getTime() - Date.now()) / DAY)).toBe(7);
  });
  it('a used link is refused, an expired link is refused, a replaced link is refused', async () => {
    const { tenantId } = await newCompany(db);
    const a = uniqueEmail('a');
    const first = await withTenant(db, tenantId, (tx) => createInvite(tx, a, 'coordinator', 'system:test'));
    await acceptInvite(db, first.token, 'Alice', PASSWORD);
    expect(await outcome(acceptInvite(db, first.token, 'Alice', PASSWORD))).toBe('used');
    // expired: eight days later
    const b = uniqueEmail('b');
    const old = await withTenant(db, tenantId, (tx) => createInvite(tx, b, 'coordinator', 'system:test'));
    expect(await outcome(inviteInfo(db, old.token, new Date(Date.now() + 8 * DAY)))).toBe('expired');
    expect(await outcome(acceptInvite(db, old.token, 'Bob', PASSWORD, { now: new Date(Date.now() + 8 * DAY) }))).toBe('expired');
    // a fresh invitation for the same address replaces the earlier one
    const c = uniqueEmail('c');
    const one = await withTenant(db, tenantId, (tx) => createInvite(tx, c, 'coordinator', 'system:test'));
    const two = await withTenant(db, tenantId, (tx) => createInvite(tx, c, 'coordinator', 'system:test'));
    expect(await outcome(acceptInvite(db, one.token, 'Cy', PASSWORD))).toBe('not_found');
    expect(await outcome(acceptInvite(db, two.token, 'Cy', PASSWORD))).toBe('ok');
  });
  it('a link registers exactly the address it was sent to: nothing the person types can change it', async () => {
    const { tenantId } = await newCompany(db);
    const a = uniqueEmail('a'), b = uniqueEmail('b');
    const ia = await withTenant(db, tenantId, (tx) => createInvite(tx, a, 'coordinator', 'system:test'));
    await withTenant(db, tenantId, (tx) => createInvite(tx, b, 'manager', 'system:test'));
    expect(acceptInvite.length).toBeLessThanOrEqual(5);   // (db, token, displayName, password, meta): there is no address parameter
    const info = await inviteInfo(db, ia.token);
    expect(info.email).toBe(a);
    await acceptInvite(db, ia.token, 'Alice', PASSWORD);
    const mine = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT email, role FROM app_user WHERE email IN ($1, $2)`, [a, b])).rows);
    expect(mine).toEqual([{ email: a, role: 'coordinator' }]);   // the other address was not registered by A's link
    expect((await beginSignIn(db, a, PASSWORD)).kind).toBe('signed_in');
  });
});

describe('"Forgot password": the same answer for every address, one-time link, 30 minutes', () => {
  it('a registered and an unregistered address get the identical result and take about the same time; only the registered one gets one mail', async () => {
    const { owner } = await newCompany(db);
    const mailer = new FakeSystemMailer();
    const run = async (email: string) => { const t = Date.now(); const r = await requestPasswordReset(db, email, { mailer, origin: ORIGIN, ip: ip() }); await r.delivery; return { ms: Date.now() - t, keys: Object.keys(r).sort() }; };
    const real = await run(owner.email);
    const unknown = await run(`nobody.${randomUUID().slice(0, 8)}@example.test`);
    expect(real.keys).toEqual(unknown.keys);
    expect(real.ms).toBeGreaterThanOrEqual(FORGOT_FLOOR_MS - 20);
    expect(unknown.ms).toBeGreaterThanOrEqual(FORGOT_FLOOR_MS - 20);
    expect(Math.abs(real.ms - unknown.ms)).toBeLessThan(250);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.to).toBe(owner.email);
    const lines = mailer.sent[0]!.text.trim().split('\n').filter(Boolean);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(new RegExp(`^${ORIGIN}/reset-password/[A-Za-z0-9_-]{40,}$`));
    expect(mailer.sent[0]!.text).not.toMatch(/Test Freight|RFQ|customer|Owner/);
    // the token is kept only as a hash
    const row = (await db.query(`SELECT token_hash FROM password_reset WHERE user_id = $1`, [owner.id])).rows[0];
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(mailer.sent[0]!.text).not.toContain(row.token_hash);
  });
  it('a deactivated person gets no mail, and answers the same as an unknown address', async () => {
    const { tenantId } = await newCompany(db);
    const u = await newUser(db, tenantId, 'coordinator');
    await withTenant(db, tenantId, (tx) => tx.query(`UPDATE app_user SET status = 'deactivated' WHERE id = $1`, [u.id]));
    const mailer = new FakeSystemMailer();
    const r = await requestPasswordReset(db, u.email, { mailer, origin: ORIGIN, ip: ip(), floorMs: 0 });
    await r.delivery;
    expect(mailer.sent).toHaveLength(0);
  });
  it('asked many times for one address (registered or not) it stops sending, silently and the same way', async () => {
    const { owner } = await newCompany(db);
    const mailer = new FakeSystemMailer();
    const ghost = `ghost.${randomUUID().slice(0, 8)}@example.test`;
    for (let i = 0; i < RESET_ASKS_PER_ADDRESS_PER_HOUR + 3; i++) {
      await (await requestPasswordReset(db, owner.email, { mailer, origin: ORIGIN, ip: ip(), floorMs: 0 })).delivery;
      await (await requestPasswordReset(db, ghost, { mailer, origin: ORIGIN, ip: ip(), floorMs: 0 })).delivery;   // never throws, never a different shape
    }
    expect(mailer.sent.filter((m) => m.to === owner.email)).toHaveLength(RESET_ASKS_PER_ADDRESS_PER_HOUR);
    expect(mailer.sent.filter((m) => m.to === ghost)).toHaveLength(0);
  });
  it('a refused mail server does not change the answer', async () => {
    const { owner } = await newCompany(db);
    const mailer = new FakeSystemMailer(); mailer.failNext = true;
    const r = await requestPasswordReset(db, owner.email, { mailer, origin: ORIGIN, ip: ip(), floorMs: 0 });
    await expect(r.delivery).resolves.toBeUndefined();
  });
  it('the language of the mail is the person\'s own', async () => {
    const { tenantId } = await newCompany(db);
    const u = await newUser(db, tenantId, 'coordinator');
    await withTenant(db, tenantId, (tx) => tx.query(`UPDATE app_user SET language = 'ar' WHERE id = $1`, [u.id]));
    const mailer = new FakeSystemMailer();
    await (await requestPasswordReset(db, u.email, { mailer, origin: ORIGIN, ip: ip(), floorMs: 0 })).delivery;
    expect(mailer.sent[0]!.text).toMatch(/[؀-ۿ]/);
  });
});

describe('the reset link', () => {
  async function ask(email: string) {
    const mailer = new FakeSystemMailer();
    await (await requestPasswordReset(db, email, { mailer, origin: ORIGIN, ip: ip(), floorMs: 0 })).delivery;
    return tokenOf(linkOf(mailer, email));
  }
  it('sets the new password once; the link then refuses (used); the old password stops working; every session ends', async () => {
    const { tenantId } = await newCompany(db);
    const u = await newUser(db, tenantId, 'coordinator');
    const s = await beginSignIn(db, u.email, PASSWORD, { ip: ip() });
    expect(s.kind).toBe('signed_in');
    const token = await ask(u.email);
    await resetPassword(db, token, 'a brand new password 77');
    expect(await outcome(resetPassword(db, token, 'another password 99'))).toBe('used');
    if (s.kind === 'signed_in') expect(await sessionUser(db, s.session.sessionToken)).toBeNull();
    const src = ip();
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { ip: src }))).toBe('invalid');
    expect((await beginSignIn(db, u.email, 'a brand new password 77', { ip: src })).kind).toBe('signed_in');
    expect(await auditCount(db, tenantId, u.id, 'auth.password_reset')).toBe(1);
    expect(await auditCount(db, tenantId, u.id, 'auth.password_reset_requested')).toBe(1);
  });
  it('an expired link is refused (31 minutes), and an unknown one too', async () => {
    const { tenantId } = await newCompany(db);
    const u = await newUser(db, tenantId, 'coordinator');
    const token = await ask(u.email);
    expect(await outcome(resetPassword(db, token, 'a brand new password 77', { now: new Date(Date.now() + 31 * MIN) }))).toBe('expired');
    expect(await outcome(resetPassword(db, 'x'.repeat(43), 'a brand new password 77'))).toBe('not_found');
    expect(await outcome(resetPassword(db, token, 'a brand new password 77', { now: new Date(Date.now() + 29 * MIN) }))).toBe('ok');   // still good at 29 minutes
  });
  it('a newer request cancels the older link; a too-short password does not spend the link', async () => {
    const { tenantId } = await newCompany(db);
    const u = await newUser(db, tenantId, 'coordinator');
    const older = await ask(u.email);
    const newer = await ask(u.email);
    expect(await outcome(resetPassword(db, older, 'a brand new password 77'))).toBe('not_found');
    expect(await outcome(resetPassword(db, newer, 'short'))).toBe('weak_password');
    expect(await outcome(resetPassword(db, newer, 'a brand new password 77'))).toBe('ok');
  });
  it('a link is bound to the person it was made for: it changes that person\'s password and nobody else\'s', async () => {
    const { tenantId } = await newCompany(db);
    const a = await newUser(db, tenantId, 'coordinator'), b = await newUser(db, tenantId, 'coordinator');
    const token = await ask(a.email);
    await resetPassword(db, token, 'a brand new password 77');
    expect((await beginSignIn(db, b.email, PASSWORD, { ip: ip() })).kind).toBe('signed_in');   // B is untouched
    expect(await outcome(beginSignIn(db, a.email, PASSWORD, { ip: ip() }))).toBe('invalid');
  });
  it('a reset NEVER removes two-step sign-in: the person is still asked for the code', async () => {
    const { tenantId } = await newCompany(db);
    const u = await newUser(db, tenantId, 'coordinator');
    const t0 = new Date();
    const { secret } = await startMfaSetup(db, tenantId, u.id, u.email, PASSWORD);
    await confirmMfaSetup(db, tenantId, u.id, totp(secret, t0), t0);
    const before = (await db.query(`SELECT count(*)::int AS n FROM user_recovery_code WHERE user_id = $1`, [u.id])).rows[0].n;
    const token = await ask(u.email);
    await resetPassword(db, token, 'a brand new password 77');
    expect(await userHasMfa(db, tenantId, u.id)).toBe(true);
    expect((await db.query(`SELECT count(*)::int AS n FROM user_recovery_code WHERE user_id = $1`, [u.id])).rows[0].n).toBe(before);
    const step = await beginSignIn(db, u.email, 'a brand new password 77', { ip: ip() });
    expect(step.kind).toBe('mfa');   // the password alone opens nothing
    if (step.kind === 'mfa') expect((await completeMfaSignIn(db, step.challenge, totp(secret, new Date(Date.now() + 31_000)), { now: new Date(Date.now() + 31_000) })).userId).toBe(u.id);
  });
  it('the sign-in wait still holds after a reset: asking for a link clears nothing', async () => {
    const { tenantId } = await newCompany(db);
    const u = await newUser(db, tenantId, 'coordinator');
    const src = ip();
    for (let i = 0; i < 6; i++) await outcome(beginSignIn(db, u.email, wrong, { ip: src }));   // the wait begins after three free tries
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { ip: src }))).toBe('locked');
    const token = await ask(u.email);
    await resetPassword(db, token, 'a brand new password 77');
    expect(await outcome(beginSignIn(db, u.email, 'a brand new password 77', { ip: src }))).toBe('locked');   // the same source still waits
  });
  it('a closed company\'s person gets the same plain sentence as at sign-in and no mail; an ended company\'s person may still reset', async () => {
    const closed = await newCompany(db), ended = await newCompany(db);
    const day = (d: number) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10);
    for (const [t, endDay] of [[closed.tenantId, day(-100)], [ended.tenantId, day(-5)]] as const) {
      await withTenant(ownerDb(), t, (tx) => tx.query(`INSERT INTO company_access (tenant_id, access_start, access_end) VALUES (app_current_tenant(), $1, $2)`, [day(-300), endDay]));
    }
    const mailer = new FakeSystemMailer();
    await (await requestPasswordReset(db, closed.owner.email, { mailer, origin: ORIGIN, ip: ip(), floorMs: 0 })).delivery;
    expect(mailer.sent).toHaveLength(0);
    // a link made before the company closed is refused with the sign-in sentence
    const token = await (async () => { const t = new FakeSystemMailer(); await (await requestPasswordReset(db, ended.owner.email, { mailer: t, origin: ORIGIN, ip: ip(), floorMs: 0 })).delivery; return tokenOf(linkOf(t, ended.owner.email)); })();
    await resetPassword(db, token, 'a brand new password 77');   // ended (read only): allowed
    const forged = (await db.query(`INSERT INTO password_reset (token_hash, user_id, tenant_id, expires_at) VALUES (encode(sha256('closed-token'::bytea), 'hex'), $1, $2, now() + interval '10 minutes') RETURNING id`, [closed.owner.id, closed.tenantId])).rows[0];
    expect(forged.id).toBeTruthy();
    await expect(resetPassword(db, 'closed-token', 'a brand new password 77')).rejects.toMatchObject({ code: 'forbidden', message: CLOSED_TEXT });
  });
});

describe('the access-end reminder by email', () => {
  it('goes once to each active Owner and Admin, one sentence with the date; a second pass sends nothing; a failed send is tried again', async () => {
    const { tenantId, owner, admin } = await newCompany(db);
    const end = new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10);
    await withTenant(ownerDb(), tenantId, async (tx) => {
      await tx.query(`INSERT INTO company_access (tenant_id, access_start, access_end) VALUES (app_current_tenant(), $1, $2)`, [new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10), end]);
      await tx.query(`INSERT INTO company_access_reminder (tenant_id, access_end, days_before) VALUES (app_current_tenant(), $1, 7)`, [end]);
    });
    const failing = new FakeSystemMailer(); failing.failNext = true;
    const mailer = new FakeSystemMailer();
    // every send fails once: the mark is taken off again
    const broken = { send: async () => { throw new Error('refused'); } };
    expect(await deliverAccessReminderEmails(db, broken)).toBe(0);
    const marked = async () => withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT email_sent_at FROM company_access_reminder`)).rows[0].email_sent_at);
    expect(await marked()).toBeNull();
    expect(await deliverAccessReminderEmails(db, mailer)).toBeGreaterThanOrEqual(1);
    const mine = mailer.sent.filter((m) => [owner.email, admin.email].includes(m.to));
    expect(mine.map((m) => m.to).sort()).toEqual([owner.email, admin.email].sort());
    for (const m of mine) expect(m.text.trim()).toBe(`Your MARSA Spot access ends in 7 days, on ${end}.`);
    const n = mailer.sent.length;
    await deliverAccessReminderEmails(db, mailer);
    expect(mailer.sent.length).toBe(n);   // never twice
    expect(await marked()).not.toBeNull();
  });
});

describe('the operator\'s fresh sign-up link for a company\'s Admin', () => {
  let op: OperatorDb, operatorId = '';
  beforeAll(async () => { op = makeOperatorDb(); operatorId = (await upsertOperator(op, `op.${randomUUID().slice(0, 8)}@marsa.test`, 'a long operator password')).id; });
  const add = async (mailer: FakeSystemMailer | null) => {
    const adminEmail = uniqueEmail('admin');
    const r = await operatorAddCompany(op, db, operatorId, { name: 'Link Co', country: 'QA', adminEmail, accessStart: '2026-01-01', accessEnd: '2099-01-01' }, new Date(), { mailer, origin: ORIGIN });
    return { ...r, adminEmail };
  };
  it('adding a company emails the Admin the link at once and never returns it; without a sender it says so', async () => {
    const mailer = new FakeSystemMailer();
    const a = await add(mailer);
    expect(a.emailSent).toBe(true);
    expect(JSON.stringify(a)).not.toMatch(/invite|token|http/);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.to).toBe(a.adminEmail);
    expect(mailer.sent[0]!.text).not.toMatch(/Link Co/);
    const none = await add(null);
    expect(none.emailSent).toBe(false);
    // the link in the mail really registers that Admin
    await acceptInvite(db, tokenOf(linkOf(mailer, a.adminEmail)), 'The Admin', PASSWORD);
    expect((await beginSignIn(db, a.adminEmail, PASSWORD)).kind).toBe('signed_in');
  });
  it('the fresh link goes to the registered address only, cancels the earlier link, returns nothing, and is logged', async () => {
    const m1 = new FakeSystemMailer();
    const a = await add(m1);
    const first = tokenOf(linkOf(m1, a.adminEmail));
    const m2 = new FakeSystemMailer();
    const r = await operatorSendAdminLink(op, db, operatorId, a.companyId, { mailer: m2, origin: ORIGIN });
    expect(r).toBeUndefined();   // the operator is given nothing
    expect(m2.sent).toHaveLength(1);
    expect(m2.sent[0]!.to).toBe(a.adminEmail);
    expect(await outcome(acceptInvite(db, first, 'The Admin', PASSWORD))).toBe('not_found');   // the earlier link is cancelled
    expect(await outcome(acceptInvite(db, tokenOf(linkOf(m2, a.adminEmail)), 'The Admin', PASSWORD))).toBe('ok');
    expect((await operatorActions(op)).filter((x) => x.action === 'admin_link.sent' && x.companyName === 'Link Co').length).toBeGreaterThanOrEqual(2);
    // the Admin has signed up now: a further link is refused with the plain sentence
    expect(await outcome(operatorSendAdminLink(op, db, operatorId, a.companyId, { mailer: m2, origin: ORIGIN }))).toMatch(/other:The Admin has already signed up/);
  });
  it('refused without a sender; a refused mail server changes nothing (the earlier link still works)', async () => {
    const m1 = new FakeSystemMailer();
    const a = await add(m1);
    expect(await outcome(operatorSendAdminLink(op, db, operatorId, a.companyId, { mailer: null, origin: ORIGIN }))).toMatch(/other:The system email is not set up/);
    const down = new FakeSystemMailer(); down.failNext = true;
    expect(await outcome(operatorSendAdminLink(op, db, operatorId, a.companyId, { mailer: down, origin: ORIGIN }))).toMatch(/other:The email could not be sent/);
    expect(await outcome(acceptInvite(db, tokenOf(linkOf(m1, a.adminEmail)), 'The Admin', PASSWORD))).toBe('ok');
  });
});

describe('round 7.2 review fixes', () => {
  it('resetMfaForUser itself refuses an Owner or an Admin as the target (not only the route)', async () => {
    const { tenantId, owner, admin } = await newCompany(db);
    const second = await newUser(db, tenantId, 'admin');
    expect(await outcome(resetMfaForUser(db, tenantId, { userId: admin.id, role: 'admin' }, owner.id, PASSWORD, ''))).toBe('invalid');
    expect(await outcome(resetMfaForUser(db, tenantId, { userId: admin.id, role: 'admin' }, second.id, PASSWORD, ''))).toBe('invalid');
    const c = await newUser(db, tenantId, 'coordinator');
    expect(await outcome(resetMfaForUser(db, tenantId, { userId: admin.id, role: 'admin' }, c.id, PASSWORD, ''))).toBe('ok');
  });
  it('the sweep deletes used and expired reset links and old forgot-password counters, and keeps a live link', async () => {
    const { tenantId, owner } = await newCompany(db);
    const insert = (hash: string, expires: string, used: boolean) => db.query(`INSERT INTO password_reset (token_hash, user_id, tenant_id, created_at, expires_at, used_at) VALUES ($1, $2, $3, now() - interval '3 days', $4, ${used ? "now() - interval '3 days'" : 'NULL'})`, [hash.padEnd(64, '0'), owner.id, tenantId, expires]);
    await insert('aa', new Date(Date.now() - 2 * DAY).toISOString(), false);
    await insert('bb', new Date(Date.now() + DAY).toISOString(), true);
    await db.query(`INSERT INTO password_reset (token_hash, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, now() + interval '20 minutes')`, ['cc'.padEnd(64, '0'), owner.id, tenantId]);
    await db.query(`INSERT INTO rate_hit (key, window_start, n) VALUES ('forgot:addr:old', now() - interval '5 hours', 2)`);
    await purgeAccountTokens(db);
    const left = (await db.query(`SELECT token_hash FROM password_reset WHERE user_id = $1`, [owner.id])).rows.map((r) => r.token_hash.slice(0, 2));
    expect(left).toEqual(['cc']);
    expect((await db.query(`SELECT 1 FROM rate_hit WHERE key = 'forgot:addr:old'`)).rowCount).toBe(0);
  });
  it('several unsent reminder rows for one company: only the latest is emailed, the older ones are marked delivered', async () => {
    const { tenantId, owner } = await newCompany(db);
    const end = new Date(Date.now() + DAY).toISOString().slice(0, 10);
    await withTenant(ownerDb(), tenantId, async (tx) => {
      await tx.query(`INSERT INTO company_access (tenant_id, access_start, access_end) VALUES (app_current_tenant(), $1, $2)`, [new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10), end]);
      for (const d of [14, 7, 1]) await tx.query(`INSERT INTO company_access_reminder (tenant_id, access_end, days_before) VALUES (app_current_tenant(), $1, $2)`, [end, d]);
    });
    const mailer = new FakeSystemMailer();
    await deliverAccessReminderEmails(db, mailer);
    const mine = mailer.sent.filter((m) => m.to === owner.email);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.text).toContain('tomorrow');
    const unsent = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM company_access_reminder WHERE email_sent_at IS NULL`)).rows[0].n);
    expect(unsent).toBe(0);
  });
  it('the operator may ask for 20 fresh Admin links in ten minutes, the 21st is refused', async () => {
    const op = makeOperatorDb();
    const id = (await upsertOperator(op, `op.${randomUUID().slice(0, 8)}@marsa.test`, 'a long operator password')).id;
    let last = '';
    for (let i = 0; i < 21; i++) last = await outcome(operatorSendAdminLink(op, db, id, randomUUID(), { mailer: null, origin: ORIGIN }));
    expect(last).toMatch(/Too many links/);
  });
});
