'use client';
import { translate, uiText } from './tr';

/**
 * The CSRF token from the page's cookies. The API names the cookie __Host-marsa_csrf in production
 * and marsa_csrf in development (apps/api/src/common/auth.guard.ts CSRF_COOKIE); either is read.
 */
export function csrfToken(cookies: string, names: string[] = ['__Host-marsa_csrf', 'marsa_csrf']): string | null {
  for (const name of names) {
    const raw = cookies.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
    if (raw) return decodeURIComponent(raw);
  }
  return null;
}

/**
 * Browser → API through the Next proxy. Every non-GET call carries the CSRF token from its cookie.
 * Every request from the browser goes through here (test/csrf.unit.test.ts fails on any other fetch).
 */
export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    // The platform operator has its own session and its own CSRF cookie (apps/api/src/modules/operator).
    const token = csrfToken(document.cookie, path.startsWith('/operator') ? ['__Host-marsa_operator_csrf', 'marsa_operator_csrf'] : undefined);
    if (token) headers.set('x-csrf-token', token);
  }
  return fetch(`/api/proxy${path}`, { ...init, headers });
}

/** Error text from an API response body, in plain words. */
export async function errorText(r: Response): Promise<string> {
  const b = await r.json().catch(() => null);
  const m = b?.message;
  // The API sends the template a message was composed from (b.code) and its pieces: show it in the reader's language; the English message is the fallback.
  if (typeof b?.code === 'string') return translate(b.code, typeof document !== 'undefined' && document.documentElement.lang === 'ar' ? 'ar' : 'en', b.params);
  return Array.isArray(m) ? m.join('; ') : m ?? translate(uiText('Something went wrong ({status}).'), typeof document !== 'undefined' && document.documentElement.lang === 'ar' ? 'ar' : 'en', { status: r.status });
}
