import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';

export interface State {
  password: string; tenantId: string; teamId: string;
  users: Record<'owner' | 'kim' | 'lee' | 'sam' | 'demo', { id: string; email: string; name: string }>;
  ships: Record<'en' | 'ar', string>;
  sx: Record<'en' | 'ar', { shipment: string; job: string }>;
  qj: Record<'en' | 'ar', string>;
  aj: Record<'en' | 'ar', string>;
  ck: Record<'en' | 'ar', { job: string }>;
  tp: Record<'en' | 'ar', { job: string; reference: string; blocked: string; blockedReference: string }>;
  inv: Record<'en' | 'ar', string>;
  items: Record<'en' | 'ar', Record<string, string>>;
  subjects: Record<'en' | 'ar', Record<string, string>>;
  solo: Record<string, { email: string }>;
}
export const state = (): State => JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '.state.json'), 'utf8'));
export type Lang = 'en' | 'ar';
export const authFile = (who: string, lang: Lang) => path.resolve(path.dirname(fileURLToPath(import.meta.url)), `.auth/${who}-${lang}.json`);

/** Sets the language the app reads (the `lang` cookie), signs in through the real form, and lands on the Inbox. */
export async function signIn(page: Page, who: keyof State['users'], lang: Lang) {
  const s = state();
  await page.context().addCookies([{ name: 'lang', value: lang, url: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100' }]);
  await page.goto('/sign-in');
  await page.fill('input[name=email]', s.users[who].email);
  await page.fill('input[name=password]', s.password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
}

/** The page is in the right language and direction, and nothing runs off the side of the screen. */
export async function expectDirection(page: Page, lang: Lang) {
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(1);
}

/** The Inbox row for an item, found by its id. */
export const row = (page: Page, id: string) => page.locator(`[data-testid=inbox-item][data-item-id="${id}"]`);

/** Calls the API from inside the signed-in page (cookie and CSRF header), like the app does. */
export async function api(page: Page, method: string, p: string, body?: unknown) {
  if (page.url() === 'about:blank') await page.goto('/inbox'); // a fresh page has no cookies to read until it is on the site
  return page.evaluate(async ([m, url, b]) => {
    const csrf = document.cookie.split('; ').find((x) => x.startsWith('marsa_csrf='))?.slice(11) ?? '';
    const r = await fetch(`/api/proxy${url}`, { method: m as string, headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [method, p, body] as const);
}
