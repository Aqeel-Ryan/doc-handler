import { translate } from './tr';
import 'server-only';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { dict, type Lang } from './i18n';
import { worksShipmentFiles, worksTracking } from './roles';
import type { Me } from './types';

/** Server-side API call as the signed-in person: their session cookie is forwarded, nothing else. */
async function call(path: string): Promise<Response> {
  const h = await headers();
  return fetch(`${process.env.API_URL ?? 'http://localhost:4000'}${path}`, {
    headers: { cookie: h.get('cookie') ?? '', 'user-agent': h.get('user-agent') ?? '' },
    cache: 'no-store',
  });
}

export async function api<T>(path: string): Promise<T> {
  const res = await call(path);
  if (res.status === 401) redirect('/sign-in');
  if (res.status === 404) throw Object.assign(new Error('not found'), { status: 404 });
  // A page the person's role may not use (typed into the address bar): the plain "not available" page, never a crash.
  if (res.status === 403) {
    // A page of a module the company does not have: the plain "not part of your plan" page, with no data (the server sent none).
    const j = (await res.clone().json().catch(() => null)) as { reason?: string; module?: string } | null;
    if (j?.reason === 'module_not_licensed' && j.module) redirect(`/not-in-plan?module=${encodeURIComponent(j.module)}`);
    notFound();
  }
  if (res.status === 400) notFound(); // 400 on a read is an address that is not an id at all (/jobs/abc)
  if (!res.ok) throw new Error(`API ${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

/** Public API calls (sign-in page, invite page). */
export async function publicApi<T>(path: string): Promise<{ status: number; body: T }> {
  const res = await call(path);
  return { status: res.status, body: (await res.json().catch(() => null)) as T };
}

/** Who is signed in. Redirects to sign-in when the session is gone. */
export async function me(): Promise<Me | null> {
  const res = await call('/me').catch(() => null);
  if (!res) return null;
  if (res.status === 401) redirect('/sign-in');
  return res.ok ? ((await res.json()) as Me) : null;
}

export async function lang(): Promise<Lang> {
  return (await cookies()).get('lang')?.value === 'ar' ? 'ar' : 'en';
}

/** For server components: `const tr = await getTr(); placeholder={tr('Search')}`. (Client components use `useTr()` from components/T.) */
export async function getTr() {
  const l = await lang();
  return (text: string, vars?: Record<string, string | number | null | undefined>) => translate(text, l, vars);
}

export async function t() {
  return dict[await lang()];
}

/** Pages of the shipment file (shipments, review, alerts) and of tracking belong to some departments. Others are sent to their jobs. */
export async function requireDepartmentFor(area: 'files' | 'tracking'): Promise<Me | null> {
  const m = await me();
  if (!(area === 'files' ? worksShipmentFiles(m) : worksTracking(m))) redirect('/jobs');
  return m;
}

/** Server-side API call as the platform operator (not a company person): only the operator's own cookie is forwarded. */
export async function operatorApi<T>(path: string): Promise<T> {
  const h = await headers();
  const res = await fetch(`${process.env.API_URL ?? 'http://localhost:4000'}/operator${path}`, { headers: { cookie: h.get('cookie') ?? '', 'user-agent': h.get('user-agent') ?? '' }, cache: 'no-store' });
  if (res.status === 401) redirect('/operator/sign-in');
  if (res.status === 404) throw Object.assign(new Error('not found'), { status: 404 });
  if (!res.ok) throw new Error(`Operator API ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}
