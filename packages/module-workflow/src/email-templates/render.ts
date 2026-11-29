import { EMAIL_KINDS, type Field, type EmailMsg } from './kinds.ts';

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
      const near = names.find((x) => x.startsWith(n.slice(0, 4)) || n.startsWith(x.slice(0, 4)));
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

/** The text with its fields replaced; `empty` names the required fields the text uses that have no value (the draft is then blocked at send time, never sent half blank). */
export function renderText(kind: string, text: string, vars: Record<string, string | null | undefined>): { text: string; empty: string[] } {
  const required = new Set(fieldsOf(kind).filter((f) => f.required).map((f) => f.name));
  const empty = new Set<string>();
  const out = text.replace(TOKEN, (_m, n: string) => {
    const v = vars[n];
    if (v === undefined || v === null || String(v).trim() === '') { if (required.has(n)) empty.add(n); return ''; }
    return String(v);
  });
  return { text: out, empty: [...empty] };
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
