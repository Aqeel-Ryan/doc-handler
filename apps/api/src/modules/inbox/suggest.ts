import type { Tx } from '@spot/db';

/**
 * Address suggestions for To, Cc and Bcc (decision 59: like Outlook's; decision 35: no contact sync). Read from what the person may already see in MARSA, never from mail:
 *   the company's people (active, any role: the addresses a colleague writes to),
 *   customer contacts (when the person may see customers: GET /customers),
 *   freight partners' addresses (when the person may see partners: GET /partners; active partners only).
 * A match is a name, or one word of it, or an address that STARTS with what was typed, case ignored. At most 5, one per address, people first, then contacts, then partners, each by name.
 * Nothing is written: no row, no log line with the words typed.
 */
export interface Suggestion { name: string; email: string }
export const SUGGEST_MAX = 5;

const noControl = (s: string) => [...s].filter((c) => { const n = c.charCodeAt(0); return n >= 32 && n !== 127; }).join('');
const like = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function suggestAddresses(tx: Tx, typed: string, may: { customers: boolean; partners: boolean }): Promise<Suggestion[]> {
  const q = noControl(typed).trim().toLowerCase().slice(0, 100);
  if (!q) return [];
  const start = `${like(q)}%`, word = `% ${like(q)}%`;
  const rows: Array<{ name: string | null; email: string | null }> = [];
  rows.push(...(await tx.query(
    `SELECT display_name AS name, email FROM app_user
      WHERE status = 'active' AND (lower(display_name) LIKE $1 OR lower(display_name) LIKE $2 OR lower(email) LIKE $1)
      ORDER BY lower(display_name), email LIMIT 10`, [start, word])).rows);
  if (may.customers) {
    rows.push(...(await tx.query(
      `SELECT cc.name, cc.email FROM customer_contact cc
        WHERE cc.email IS NOT NULL AND (lower(cc.name) LIKE $1 OR lower(cc.name) LIKE $2 OR lower(cc.email) LIKE $1)
        ORDER BY lower(cc.name), cc.email LIMIT 10`, [start, word])).rows);
  }
  if (may.partners) {
    rows.push(...(await tx.query(
      `SELECT coalesce(nullif(btrim(p.contact_name), ''), p.name) AS name, e.email
         FROM freight_partner p CROSS JOIN LATERAL unnest(p.emails) AS e(email)
        WHERE p.active AND (lower(p.name) LIKE $1 OR lower(p.name) LIKE $2 OR lower(coalesce(p.contact_name, '')) LIKE $1 OR lower(coalesce(p.contact_name, '')) LIKE $2 OR lower(e.email) LIKE $1)
        ORDER BY lower(p.name), e.email LIMIT 10`, [start, word])).rows);
  }
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const email = String(r.email ?? '').trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push({ name: String(r.name ?? '').trim() || email, email });
    if (out.length >= SUGGEST_MAX) break;
  }
  return out;
}
