import 'server-only';
import { cookies } from 'next/headers';
import { dict, type Lang } from './i18n';

/** Server-side API access. The bearer token never reaches the browser. */
export async function api<T>(path: string): Promise<T> {
  const res = await fetch(`${process.env.API_URL ?? 'http://localhost:4000'}${path}`, {
    headers: { Authorization: `Bearer ${process.env.API_TOKEN ?? 'dev-token'}` },
    cache: 'no-store',
  });
  if (res.status === 404) throw Object.assign(new Error('not found'), { status: 404 });
  if (!res.ok) throw new Error(`API ${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

export async function lang(): Promise<Lang> {
  return (await cookies()).get('lang')?.value === 'ar' ? 'ar' : 'en';
}

export async function t() {
  return dict[await lang()];
}
