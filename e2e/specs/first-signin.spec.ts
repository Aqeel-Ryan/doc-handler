import { fromBase32, hotp, totpStep } from '@spot/access';
import { expect, test, asPerson } from './roles';
import { apiSend, langOf } from './intake-support';

// The first sign-in of an Admin or an Owner forces the second factor (decision of 5 Dec 2026): until it is set up, only the account page works. The main stack waives it for the seeded logins
// (SPOT_TEST_SKIP_STAFF_MFA, refused in production); this spec uses the second stack that e2e/run.ts starts WITHOUT the waiver (same database, other ports: STRICT_WEB_ORIGIN). The invited people are
// new ones, so no seeded login is ever given a second factor.
const STRICT = process.env.STRICT_WEB_ORIGIN ?? '';
const tag = () => Date.now().toString(36).slice(-6);

for (const role of ['owner', 'admin'] as const) {
  test(`a new ${role} who accepts the invitation reaches only their account page until two-step sign-in is set up; then the app opens, and it cannot be turned off`, async ({ browser }, info) => {
    expect(STRICT, 'e2e/run.ts starts the strict stack and sets STRICT_WEB_ORIGIN').not.toBe('');
    const lang = langOf(info);
    const admin = await asPerson(browser, 'admin', info);
    const email = `first-${role}-${lang}-${tag()}@e2e.test`;
    const invite = await apiSend<{ token: string }>(admin.page, 'POST', '/team/invites', { email, role });
    await admin.ctx.close();

    const ctx = await browser.newContext({ baseURL: STRICT, locale: lang === 'ar' ? 'ar-QA' : 'en-GB', viewport: { width: 1360, height: 900 } });
    await ctx.addCookies([{ name: 'lang', value: lang, url: STRICT }]);
    const page = await ctx.newPage();
    await page.goto(`/invite/${invite.token}`);
    await page.locator('input[name="name"]').fill(`First ${role}`);
    await page.locator('input[name="password"]').fill('e2e-first-signin-password-1');
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL(/\/(inbox|rfqs|reports|team)/);

    // everything but the account is refused, in words the API sends
    const me = (await (await page.request.get('/api/proxy/me')).json()) as { user: { mfaSetupRequired: boolean }; mfa: { enabled: boolean; requiredForRole: boolean } };
    expect(me.user.mfaSetupRequired).toBe(true);
    expect(me.mfa).toMatchObject({ enabled: false, requiredForRole: true });
    for (const path of role === 'admin' ? ['/team', '/settings'] : ['/reports', '/settings']) {
      const r = await page.request.get(`/api/proxy${path}`);
      expect(r.status(), path).toBe(403);
      expect(((await r.json()) as { error: { code: string } }).error.code).toBe('mfa_setup_required');
    }
    await page.goto('/account');
    await expect(page.getByTestId('mfa-required-note')).toBeVisible();

    // the existing set-up flow: password, the key, the six-digit code from the app, the recovery codes
    await page.locator('input[name="password"]').fill('e2e-first-signin-password-1');
    await page.locator('form button[type="submit"]').last().click();
    const secret = (await page.getByTestId('mfa-secret').innerText()).trim();
    await page.locator('input[name="code"]').fill(hotp(fromBase32(secret), totpStep(new Date())));
    await page.locator('form button[type="submit"]').last().click();
    await expect(page.getByTestId('recovery-codes')).toBeVisible();
    expect((await page.getByTestId('recovery-codes').innerText()).trim().split('\n')).toHaveLength(10);

    // now the app opens
    await page.goto(role === 'admin' ? '/team' : '/reports');
    await expect(page.locator('main h1')).toBeVisible();
    expect((await page.request.get(`/api/proxy${role === 'admin' ? '/team' : '/reports'}`)).status()).toBe(200);
    await page.goto('/account');
    await expect(page.getByTestId('mfa-required-note')).toHaveCount(0);
    await expect(page.locator('main')).toContainText(lang === 'ar' ? /تطلب شركتكم|لا يمكن إيقافه/ : /requires two-step sign-in, so it cannot be turned off/);
    await ctx.close();
  });
}
