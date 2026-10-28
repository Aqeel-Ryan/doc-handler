/** Address chips: split what was typed or pasted, and check each address. */
export const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;

/** "a@x.com, b@y.com; c@z.com" → ["a@x.com", ...]. A name in angle brackets ("Ana <ana@x.com>") keeps the address. */
export function splitAddresses(text: string): string[] {
  return text.split(/[,;\n]+/).map((p) => { const m = p.match(/<([^>]+)>/); return (m ? m[1]! : p).trim(); }).filter(Boolean);
}
export const isEmail = (a: string) => EMAIL.test(a.trim());
export function dedupe(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter((a) => { const k = a.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}
export const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
