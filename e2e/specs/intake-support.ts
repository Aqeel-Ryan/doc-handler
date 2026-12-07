import { expect, type Page, type TestInfo } from '@playwright/test';
import { ORIGIN, PEOPLE, type Lang, type Who } from './support';

/** Helpers for the intake specs: the language of the running project, and calls to the real API through the page's own session (cookie from the page context, CSRF token from GET /me). */
export const langOf = (info: TestInfo): Lang => (info.project.name === 'ar' ? 'ar' : 'en');
export const unique = (label: string) => `${label} ${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

export async function csrf(page: Page): Promise<string> {
  const r = await page.request.get(`${ORIGIN}/api/proxy/me`);
  expect(r.ok()).toBeTruthy();
  return ((await r.json()) as { csrf: string }).csrf;
}

export async function apiGet<T>(page: Page, path: string): Promise<T> {
  // the RFQ list shows the newest 200 by default and the suites make hundreds: a spec that looks a seeded RFQ up by customer asks for the most the API gives (no position or total is assumed)
  if (/^\/rfqs\?/.test(path) && !/[?&]limit=/.test(path)) path += '&limit=1000';
  const r = await page.request.get(`${ORIGIN}/api/proxy${path}`);
  expect(r.ok(), `GET ${path} answered ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}

export async function apiSend<T>(page: Page, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const token = await csrf(page);
  const r = await page.request.fetch(`${ORIGIN}/api/proxy${path}`, { method, headers: { 'x-csrf-token': token, 'content-type': 'application/json' }, data: body === undefined ? undefined : JSON.stringify(body) });
  expect(r.ok(), `${method} ${path} answered ${r.status()}: ${await r.text()}`).toBeTruthy();
  return (await r.json().catch(() => ({}))) as T;
}

/** An RFQ made through the API, as the signed-in person (it is assigned to them). Places are given as written, not confirmed. */
export async function makeRfq(page: Page, over: { customer?: string; mode?: string; origin?: string; dest?: string; goods?: string } = {}): Promise<{ id: string; reference: string; customer: string }> {
  const customer = over.customer ?? unique('E2E Trading');
  const made = await apiSend<{ id: string; reference: string }>(page, 'POST', '/rfqs', {
    customer: { name: customer, email: `buyer-${Date.now().toString(36)}@e2e-customer.test`, contactName: 'Ahmed Buyer' },
    lane: { mode: over.mode ?? 'FCL', originText: over.origin ?? 'Shanghai', destText: over.dest ?? 'Hamad', equipment: { containerType: '40HC', count: 1 } },
    cargo: { goods: over.goods ?? 'Ceramic tiles', weightKg: 18000, incoterm: 'FOB' },
    source: 'form',
  });
  return { ...made, customer };
}

/** Sign in as another seeded person in a fresh browser context (sign-in is rate limited: use sparingly). */
export async function signInAs(browser: import('@playwright/test').Browser, lang: Lang, email: string, password: string, home = '/inbox') {
  const ctx = await browser.newContext({ baseURL: ORIGIN, locale: lang === 'ar' ? 'ar-QA' : 'en-GB', viewport: { width: 1360, height: 900 } });
  await ctx.addCookies([{ name: 'lang', value: lang, url: ORIGIN }]);
  const page = await ctx.newPage();
  await page.goto('/sign-in');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(`**${home}**`);
  return { ctx, page };
}
/** A seeded person in a fresh browser (for a spec that needs two people at once). */
export const signInWho = (browser: import('@playwright/test').Browser, lang: Lang, who: Who) => signInAs(browser, lang, PEOPLE[who].email, PEOPLE[who].password, PEOPLE[who].home);
export const COORDINATOR = { email: PEOPLE.sara.email, password: PEOPLE.sara.password };
export const OTHER_COORDINATOR = { email: PEOPLE.omar.email, password: PEOPLE.omar.password };
