import type { Tx } from '@marsa/db';
import { WorkflowError } from '../jobs.ts';
import { nameKey } from '../bookings/clients.ts';

/**
 * The language of a draft written to a CUSTOMER (D-64). The customer's own setting (client.language: English, Arabic or both; English until someone says otherwise), overridable for one draft
 * before it is approved. A template exists in each language it supports; asking for a language a template does not have STOPS the draft with a message that says which one: a customer
 * is never sent English because the Arabic was missing. 'both' is the English text, a divider, then the Arabic text, and needs both.
 */
export type DraftLanguage = 'en' | 'ar' | 'both';
export interface Msg { subject: string; body: string }
export const DRAFT_LANGUAGES: readonly DraftLanguage[] = ['en', 'ar', 'both'];
export const DIVIDER = '\n\n————————————\n\n';

export class DraftLanguageMissing extends WorkflowError {
  constructor(readonly kind: string, readonly missing: 'en' | 'ar', readonly asked: DraftLanguage) {
    // Four whole sentences, so each can be translated as one (D-63): which template is missing, and which language was asked for.
    super('invalid', missing === 'ar'
      ? (asked === 'both'
        ? `The Arabic template for “${kind}” does not exist, so the draft was not made (languages asked for: English and Arabic). Choose English for this customer or this draft, or ask for the template to be added.`
        : `The Arabic template for “${kind}” does not exist, so the draft was not made (language asked for: Arabic). Choose English for this customer or this draft, or ask for the template to be added.`)
      : (asked === 'both'
        ? `The English template for “${kind}” does not exist, so the draft was not made (languages asked for: English and Arabic). Choose Arabic for this customer or this draft, or ask for the template to be added.`
        : `The English template for “${kind}” does not exist, so the draft was not made (language asked for: English). Choose Arabic for this customer or this draft, or ask for the template to be added.`));
  }
}

/** The text in the language asked for, from the templates there are. Never falls back: a missing language throws DraftLanguageMissing. */
export function composeDraft(kind: string, lang: DraftLanguage, templates: { en?: () => Msg; ar?: () => Msg }): Msg {
  const need = lang === 'both' ? (['en', 'ar'] as const) : ([lang] as const);
  for (const l of need) if (!templates[l]) throw new DraftLanguageMissing(kind, l, lang);
  if (lang === 'en') return templates.en!();
  if (lang === 'ar') return templates.ar!();
  const en = templates.en!(), ar = templates.ar!();
  return { subject: `${en.subject} / ${ar.subject}`, body: `${en.body}${DIVIDER}${ar.body}` };
}

/** The language set on the customer's record: found by the customer's email address, its domain, or its name; English when there is no record or it says nothing. */
export async function customerLanguage(tx: Tx, who: { customer_email?: string | null; customer_name?: string | null }): Promise<DraftLanguage> {
  const email = who.customer_email?.trim().toLowerCase() ?? null;
  const key = who.customer_name ? nameKey(who.customer_name) : null;
  const r = (await tx.query(
    `SELECT language FROM client WHERE merged_into IS NULL AND ( ($1::text IS NOT NULL AND $1 = ANY(emails)) OR ($1::text IS NOT NULL AND split_part($1, '@', 2) = ANY(domains)) OR ($2::text IS NOT NULL AND name_key = $2) )
      ORDER BY ($1::text IS NOT NULL AND $1 = ANY(emails)) DESC, ($2::text IS NOT NULL AND name_key = $2) DESC LIMIT 1`, [email, key])).rows[0];
  return (r?.language as DraftLanguage | undefined) ?? 'en';
}

export const isDraftLanguage = (v: unknown): v is DraftLanguage => typeof v === 'string' && (DRAFT_LANGUAGES as readonly string[]).includes(v);
