import { test as base, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { ORIGIN, authFile, type Lang, type Who } from './support';
import { apiGet, apiSend } from './intake-support';

/**
 * `test` with a choice of person: `test.use({ who: 'admin' })` at the top of a spec signs the whole file in as that person (the sessions are made once, in auth.setup.ts, per language).
 * A spec that does not say is the coordinator Sara, the person who holds the seeded RFQs.
 */
export const test = base.extend<{ who: Who }>({
  who: ['sara', { option: true }],
  storageState: async ({ who }, use, info) => { await use(authFile(who, info.project.name === 'ar' ? 'ar' : 'en')); },
});
export { expect } from '@playwright/test';

/** A second (or third) person in the same test: a fresh browser holding the session saved in auth.setup.ts (no sign-in, so nothing is rate limited). Close the context when done. */
export async function asPerson(browser: Browser, who: Who, info: TestInfo): Promise<{ ctx: BrowserContext; page: Page; lang: Lang }> {
  const lang: Lang = info.project.name === 'ar' ? 'ar' : 'en';
  const ctx = await browser.newContext({ storageState: authFile(who, lang), baseURL: ORIGIN, locale: lang === 'ar' ? 'ar-QA' : 'en-GB', viewport: { width: 1360, height: 900 } });
  return { ctx, page: await ctx.newPage(), lang };
}

/** One call as another person, through the real API (their own session and CSRF token). */
export async function asPersonApi<T = unknown>(browser: Browser, who: Who, info: TestInfo, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const { ctx, page } = await asPerson(browser, who, info);
  try { return method === 'GET' ? await apiGet<T>(page, path) : await apiSend<T>(page, method, path, body); } finally { await ctx.close(); }
}
/** The Owner's policy and the Admin's system settings are two different calls by two different people. */
export const policy = (browser: Browser, info: TestInfo, body: Record<string, unknown>) => asPersonApi(browser, 'owner', info, 'PATCH', '/settings/policy', body);
export const system = (browser: Browser, info: TestInfo, body: Record<string, unknown>) => asPersonApi(browser, 'admin', info, 'PATCH', '/settings/system', body);
