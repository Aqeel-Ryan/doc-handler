import { readCookie } from './auth.guard.ts';
import type { AuthedRequest } from './auth.guard.ts';

/** The language the request is read in: the `lang` cookie the web sets (the page's language), else the signed-in person's own language setting, else English. */
export function requestLang(req: AuthedRequest): 'en' | 'ar' {
  const c = readCookie(req as unknown as { headers: Record<string, string | string[] | undefined> }, 'lang');
  if (c === 'ar' || c === 'en') return c;
  return req.session?.language === 'ar' ? 'ar' : 'en';
}
