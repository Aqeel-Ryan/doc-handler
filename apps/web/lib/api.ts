import 'server-only';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { translate } from './tr';
import type { Lang } from './i18n';
import type { Me } from './types';

const API = () => process.env.API_URL ?? 'http://127.0.0.1:4110';

/** Server-side API call as the signed-in person: their session cookie is forwarded, nothing else. Only ever reads. */
async function call(path: string): Promise<Response> {
  const h = await headers();
  return fetch(`${API()}${path}`, { headers: { cookie: h.get('cookie') ?? '', 'user-agent': h.get('user-agent') ?? '' }, cache: 'no-store' });
}

/** A signed-in read. 401 sends the person to sign in; a thing they may not see (404) is the plain not-found page. */
export async function api<T>(path: string): Promise<T> {
  const res = await call(path);
  if (res.status === 401) redirect('/sign-in');
  if (res.status === 404 || res.status === 400) notFound();
  // an Admin or Owner who has not set up two-step sign-in reaches only their account: send them there
  if (res.status === 403 && (await res.clone().json().catch(() => null))?.error?.code === 'mfa_setup_required') redirect('/account');
  if (!res.ok) throw new Error(`API ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

/** The operator console's read (round 7.1): the operator's own cookie is forwarded (the same call), and 401 sends them to THEIR sign-in page. Only ever reads. */
export async function operatorApi<T>(path: string): Promise<T> {
  const res = await call(path);
  if (res.status === 401) redirect('/operator/sign-in');
  if (res.status === 503) throw new Error('The operator console is not set up on this server.');
  if (!res.ok) throw new Error(`API ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

/** A signed-in read that may be refused or empty: null for anything but a good answer (the page then shows what it can). 401 still sends the person to sign in. */
export async function apiMaybe<T>(path: string): Promise<T | null> {
  const res = await call(path).catch(() => null);
  if (!res) return null;
  if (res.status === 401) redirect('/sign-in');
  if (!res.ok) return null;
  return (await res.json().catch(() => null)) as T | null;
}

/** A read before sign-in (the invite page). */
export async function publicApi<T>(path: string): Promise<{ status: number; body: T | null }> {
  const res = await call(path).catch(() => null);
  if (!res) return { status: 503, body: null };
  return { status: res.status, body: (await res.json().catch(() => null)) as T | null };
}

/** Who is signed in. Redirects to sign-in when the session is gone. */
export async function me(): Promise<Me> {
  return api<Me>('/me');
}

export async function lang(): Promise<Lang> {
  return (await cookies()).get('lang')?.value === 'ar' ? 'ar' : 'en';
}

/** For server components: `const tr = await getTr(); placeholder={tr('Search')}`. (Client components use `useTr()` from components/T.) */
export async function getTr() {
  const l = await lang();
  return (text: string, vars?: Record<string, string | number | null | undefined>) => translate(text, l, vars);
}
