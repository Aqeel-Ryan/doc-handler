'use client';
import { translate, uiText } from './tr';

/** The CSRF token comes from GET /me (once), not from a cookie. It is dropped on sign-in and sign-out so the next call asks again. */
let csrf: string | null = null;
export const forgetCsrf = (): void => { csrf = null; };

/** Calls that need no token: sign-in, the second step, accepting an invite (the API exempts them). */
export function needsCsrf(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD') return false;
  const p = path.split('?')[0]!;
  return !(p === '/auth/sign-in' || p === '/auth/mfa' || /^\/invites\/[^/]+\/accept$/.test(p));
}

async function token(refresh = false): Promise<string | null> {
  if (csrf && !refresh) return csrf;
  const r = await fetch('/api/proxy/me', { cache: 'no-store' });
  csrf = r.ok ? (((await r.json().catch(() => null)) as { csrf?: string } | null)?.csrf ?? null) : null;
  return csrf;
}

/**
 * Browser -> API through the Next proxy. Every non-GET call carries the CSRF token (test/csrf.unit.test.ts fails on any other fetch).
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const send = async (refresh: boolean) => {
    const headers = new Headers(init.headers);
    if (needsCsrf(method, path)) { const t = await token(refresh); if (t) headers.set('x-csrf-token', t); }
    return fetch(`/api/proxy${path}`, { ...init, headers });
  };
  const r = await send(false);
  // A token that went stale (the session changed): ask again, once.
  if (r.status === 403 && needsCsrf(method, path)) return send(true);
  return r;
}

/** A JSON body: `apiFetch('/x', json('POST', { a: 1 }))`. */
export const json = (method: string, body?: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

const pageLang = () => (typeof document !== 'undefined' && document.documentElement.lang === 'ar' ? 'ar' : 'en');

/** Error text from an API response (`{ error: { code, message, params } }`), in the reader's language; the English message is the fallback. */
export async function errorText(r: Response): Promise<string> {
  const b = (await r.json().catch(() => null)) as { error?: { message?: string; params?: Record<string, string | number> } } | null;
  const m = b?.error?.message;
  if (m) return translate(m, pageLang(), b?.error?.params);
  return translate(uiText('Something went wrong ({status}).'), pageLang(), { status: r.status });
}

/** The same, with the error's code and params (a screen that needs to ACT on a refusal: a link beside it, a button). `text` is in the reader's language. */
export async function errorInfo(r: Response): Promise<{ status: number; code: string | null; text: string; params: Record<string, unknown> }> {
  const b = (await r.clone().json().catch(() => null)) as { error?: { code?: string; params?: Record<string, unknown> } } | null;
  return { status: r.status, code: b?.error?.code ?? null, text: await errorText(r), params: b?.error?.params ?? {} };
}
