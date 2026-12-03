import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { QuotingError } from '../errors.ts';
import { ALLOWED_PLACEHOLDERS, defaultTemplate, renderTemplate, SAMPLE_VARS, TEMPLATE_KINDS, TEMPLATE_LANGUAGES, validateTemplate, type TemplateKind, type TemplateLanguage, type TemplateText } from './templates.ts';

const checkKey = (kind: string, language: string) => {
  if (!(TEMPLATE_KINDS as readonly string[]).includes(kind)) throw new QuotingError('invalid', 'That kind of email is not known.');
  if (!(TEMPLATE_LANGUAGES as string[]).includes(language)) throw new QuotingError('invalid', 'The language must be English or Arabic.');
};

/** The company's own wording when it wrote some, else the built-in. */
export async function loadTemplate(tx: Tx, kind: TemplateKind, language: TemplateLanguage): Promise<TemplateText> {
  const r = (await tx.query(`SELECT subject, body FROM email_template WHERE kind = $1 AND language = $2`, [kind, language])).rows[0];
  return r ? { subject: r.subject, body: r.body } : defaultTemplate(kind, language);
}

export interface TemplateView { kind: TemplateKind; language: TemplateLanguage; subject: string; body: string; custom: boolean; builtIn: TemplateText; placeholders: string[]; updatedAt: Date | null }

/** Every kind in both languages: what is used now, whether it is the company's own, the built-in to restore, the placeholders it may use. */
export async function listTemplates(tx: Tx): Promise<TemplateView[]> {
  const rows = (await tx.query(`SELECT kind, language, subject, body, updated_at FROM email_template`)).rows;
  return TEMPLATE_KINDS.flatMap((kind) => TEMPLATE_LANGUAGES.map((language) => {
    const own = rows.find((x) => x.kind === kind && x.language === language);
    const builtIn = defaultTemplate(kind, language);
    return { kind, language, subject: own?.subject ?? builtIn.subject, body: own?.body ?? builtIn.body, custom: !!own, builtIn, placeholders: ALLOWED_PLACEHOLDERS[kind], updatedAt: own?.updated_at ?? null };
  }));
}

/** Saves the company's wording. An unknown placeholder, or (partner kinds) one that could carry the customer, is refused here, at save time. */
export async function saveTemplate(tx: Tx, actor: string, kind: string, language: string, t: TemplateText): Promise<void> {
  checkKey(kind, language);
  const text = { subject: t.subject.trim(), body: t.body.replace(/\r\n/g, '\n').trim() };
  validateTemplate(kind, text);
  await tx.query(
    `INSERT INTO email_template (tenant_id, kind, language, subject, body, updated_by, updated_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, now())
     ON CONFLICT (tenant_id, kind, language) DO UPDATE SET subject = EXCLUDED.subject, body = EXCLUDED.body, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [kind, language, text.subject, text.body, /^user:/.test(actor) ? actor.slice(5) : null]);
  await audit(tx, { actor, action: 'email_template.saved', entity: 'email_template', data: { kind, language } });
}

/** "Restore the built-in wording": the company's row is removed. */
export async function restoreTemplate(tx: Tx, actor: string, kind: string, language: string): Promise<void> {
  checkKey(kind, language);
  await tx.query(`DELETE FROM email_template WHERE kind = $1 AND language = $2`, [kind, language]);
  await audit(tx, { actor, action: 'email_template.restored', entity: 'email_template', data: { kind, language } });
}

/** The text with made-up data, for the preview. Validates first, so a preview shows what a save would accept. */
export function previewTemplate(kind: string, language: string, t: TemplateText): TemplateText {
  checkKey(kind, language);
  validateTemplate(kind, t);
  return renderTemplate(kind as TemplateKind, language as TemplateLanguage, SAMPLE_VARS, t);
}
