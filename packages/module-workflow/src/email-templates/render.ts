import { EMAIL_KINDS, PARTNER_FACING, type Field, type EmailMsg } from './kinds.ts';

/** Merge fields are {{name}}, replaced by plain text and nothing else: no expression, no lookup, no code. Only the fields of the email type exist. */
const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g;

export function fieldsOf(kind: string): Field[] { return EMAIL_KINDS[kind]?.fields ?? []; }

/** Every problem with a template text, in words: an unknown or misspelled field (with the nearest real one), braces that do not close. Empty when it is fine. */
export function placeholderProblems(kind: string, text: string, where: string): string[] {
  const names = fieldsOf(kind).map((f) => f.name);
  const out: string[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const n = m[1]!;
    if (!names.includes(n)) {
      // the customer's name is not on an email to a partner, a haulier or a supplier: say what to use instead
      const near = n === 'customer_name' && (PARTNER_FACING as readonly string[]).includes(kind) ? 'partner_name' : names.find((x) => x.startsWith(n.slice(0, 4)) || n.startsWith(x.slice(0, 4)));
      out.push(`${where}: “{{${n}}}” is not a field of this email${near ? ` (did you mean {{${near}}}?)` : ''}. The fields are: ${names.map((x) => `{{${x}}}`).join(', ')}.`);
    }
  }
  if (/\{\{|\}\}/.test(text.replace(TOKEN, ''))) out.push(`${where}: a {{ or }} is not closed. A field is written {{name}}.`);
  return out;
}

export function templateProblems(kind: string, t: { subject: string; body: string; signature?: string | null }): string[] {
  if (!EMAIL_KINDS[kind]) return [`“${kind}” is not an email type that can have a template.`];
  return [...placeholderProblems(kind, t.subject, 'Subject'), ...placeholderProblems(kind, t.body, 'Body'), ...placeholderProblems(kind, t.signature ?? '', 'Signature')];
}

const SOLO = /^\s*\{\{\s*([^{}]*?)\s*\}\}\s*$/;
const blank = (v: string | null | undefined) => v === undefined || v === null || String(v).trim() === '';

/**
 * A line that holds nothing but one field, and whose field is empty, is left out (an optional paragraph or line: a note about a revised request, a "Delivery wanted" line). When that leaves two blank
 * lines in a row, one goes too, so the gap a paragraph had does not stay behind. A field inside a sentence is replaced by nothing, as before.
 */
function dropEmptyLines(text: string, vars: Record<string, string | null | undefined>): string {
  const out: string[] = []; let collapse = false;
  for (const line of text.split('\n')) {
    const m = SOLO.exec(line);
    if (m && blank(vars[m[1]!])) { collapse = out.length === 0 || out[out.length - 1]!.trim() === ''; continue; }
    if (collapse && line.trim() === '') { collapse = false; continue; }
    collapse = false; out.push(line);
  }
  return out.join('\n');
}

/** The text with its fields replaced; `empty` names the required fields the text uses that have no value (the draft is then blocked at send time, never sent half blank). */
export function renderText(kind: string, text: string, vars: Record<string, string | null | undefined>): { text: string; empty: string[] } {
  const required = new Set(fieldsOf(kind).filter((f) => f.required).map((f) => f.name));
  const empty = new Set<string>();
  const fill = (t: string) => t.replace(TOKEN, (_m, n: string) => {
    const v = vars[n];
    if (blank(v)) { if (required.has(n)) empty.add(n); return ''; }
    return String(v);
  });
  fill(text);   // which required fields are empty, from the whole text (a dropped line still counts)
  return { text: fill(dropEmptyLines(text, vars)), empty: [...empty] };
}

export function renderMsg(kind: string, t: { subject: string; body: string }, vars: Record<string, string | null | undefined>): EmailMsg & { empty: string[] } {
  const s = renderText(kind, t.subject, vars), b = renderText(kind, t.body, vars);
  return { subject: s.text, body: b.text, empty: [...new Set([...s.empty, ...b.empty])] };
}

/** Sample values for a preview when no job is chosen. */
export function sampleVars(kind: string, lang: 'en' | 'ar'): Record<string, string> {
  return Object.fromEntries(fieldsOf(kind).map((f) => [f.name, lang === 'ar' && f.sampleAr ? f.sampleAr : f.sample]));
}

/** The plain name of a merge field, for a message about it. */
export function emptyFieldLabel(name: string): string {
  for (const k of Object.values(EMAIL_KINDS)) { const f = k.fields.find((x) => x.name === name); if (f) return f.label; }
  return name;
}

/**
 * Warnings about a template that is already SAVED (it passed when it was saved, or was saved before a field was taken away). Not errors: the email still drafts, with the field empty.
 * The customer's name is never on an email to a partner, a haulier or a supplier, and on a reminder to a partner it is empty too: the warning names {{partner_name}}.
 */
export function templateWarnings(kind: string, t: { subject: string; body: string; signature?: string | null }): string[] {
  const text = `${t.subject}\n${t.body}\n${t.signature ?? ''}`;
  const uses = (name: string) => [...text.matchAll(TOKEN)].some((m) => m[1] === name);
  const out: string[] = [];
  if (uses('customer_name') && (PARTNER_FACING as readonly string[]).includes(kind)) out.push('{{customer_name}} is not part of this email, which goes to a partner. Use {{partner_name}}.');
  if (uses('customer_name') && kind === 'chase') out.push('{{customer_name}} is empty on a reminder to a partner (a partner never sees the customer’s name). Use {{partner_name}}, or {{recipient_name}} for whoever the reminder is to.');
  return out;
}
