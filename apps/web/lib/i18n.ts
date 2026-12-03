export type Lang = 'en' | 'ar';

/** Fills {name} placeholders: fill('{n} of {m}', { n: 3, m: 6 }). */
export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
}
