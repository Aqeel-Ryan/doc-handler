'use client';
import { translate, uiText } from './tr';
import { readinessLines } from './readiness-text';

/** The CSRF token comes from GET /me (once), not from a cookie. It is dropped on sign-in and sign-out so the next call asks again. */
let csrf: string | null = null;
let operatorCsrf: string | null = null;   // the operator console has its own session and its own token (GET /operator/me)
export const forgetCsrf = (): void => { csrf = null; operatorCsrf = null; };
const isOperator = (path: string): boolean => path === '/operator' || path.startsWith('/operator/');

/** Calls that need no token: sign-in, the second step, accepting an invite (the API exempts them). */
export function needsCsrf(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD') return false;
  const p = path.split('?')[0]!;
  return !(p === '/auth/sign-in' || p === '/auth/mfa' || /^\/invites\/[^/]+\/accept$/.test(p) || /^\/operator\/auth\/(sign-in|mfa|setup\/start|setup\/confirm)$/.test(p));
}

async function token(refresh = false, operator = false): Promise<string | null> {
  if (operator) {
    if (operatorCsrf && !refresh) return operatorCsrf;
    const r = await fetch('/api/proxy/operator/me', { cache: 'no-store' });
    operatorCsrf = r.ok ? (((await r.json().catch(() => null)) as { csrf?: string } | null)?.csrf ?? null) : null;
    return operatorCsrf;
  }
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
    if (needsCsrf(method, path)) { const t = await token(refresh, isOperator(path)); if (t) headers.set('x-csrf-token', t); }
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
  const b = (await r.json().catch(() => null)) as { error?: { code?: string; message?: string; params?: Record<string, string | number> } } | null;
  const m = b?.error?.message;
  // "Not ready": the server's sentences name places and lanes in a way no table can hold; in Arabic each missing item is put into words by its field (lib/readiness-text.ts)
  const missing = (b?.error?.params as { missing?: Array<{ field: string; text: string }> } | undefined)?.missing;
  if (m && pageLang() === 'ar' && b?.error?.code === 'not_ready' && Array.isArray(missing) && missing.length) return readinessLines(missing, 'ar').join(' ');
  if (m) return translate(m, pageLang(), b?.error?.params);
  return translate(uiText('Something went wrong ({status}).'), pageLang(), { status: r.status });
}

/** The same, with the error's code and params (a screen that needs to ACT on a refusal: a link beside it, a button). `text` is in the reader's language. */
export async function errorInfo(r: Response): Promise<{ status: number; code: string | null; text: string; params: Record<string, unknown> }> {
  const b = (await r.clone().json().catch(() => null)) as { error?: { code?: string; params?: Record<string, unknown> } } | null;
  return { status: r.status, code: b?.error?.code ?? null, text: await errorText(r), params: b?.error?.params ?? {} };
}
