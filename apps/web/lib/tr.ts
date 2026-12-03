import { AR } from './ar-strings';
import { countText, isCountedNoun } from '../../../packages/kernel/src/arabic-count';
import { fill } from './i18n';

export type TrLang = 'en' | 'ar';

/** What a source string is looked up as: whitespace collapsed and trimmed, the way JSX reads a text child. */
export const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * The text in the reader's language. The English source text is the key (gettext style): `tr('Take it', 'ar')`. A string with no Arabic entry is shown in English (the parity test
 * fails the build before that can ship). `{name}` placeholders are filled (and `{n|day}` counted-noun markers, with the right plural in each language) from `vars`, in both languages, so a word order can differ.
 */
export function translate(text: string, lang: TrLang, vars?: Record<string, string | number | null | undefined>): string {
  const key = norm(text);
  // A space at either end of the source (" · due {date}", " Cargo: {x}.") is how a fragment is glued to the text before it: it is kept, in both languages.
  const lead = /^\s/.test(text) ? ' ' : '';
  const tail = /\s$/.test(text) && key ? ' ' : '';
  const out = lead + (lang === 'ar' ? (AR[key] ?? key) : key) + tail;
  if (!vars) return out;
  // A counted noun: "{n|day}" is "1 day" / "28 days" in English and "يوم واحد" / "28 يومًا" in Arabic (packages/kernel/src/arabic-count.ts). The marker is written in the English source AND in the Arabic entry.
  const counted = out.replace(/\{(\w+)\|(\w+)\}/g, (m, k: string, noun: string) => {
    const n = Number(vars[k]);
    return isCountedNoun(noun) && vars[k] != null && vars[k] !== '' ? countText(n, noun, lang) : m;
  });
  // A plural suffix glued to an English word ("problem{v1}" with v1 = 's') has no place in Arabic: it is dropped there.
  const plural = (k: string, v: unknown) => lang === 'ar' && /^v\d+$/.test(k) && (v === 's' || v === 'es' || v === 'ies');
  return fill(counted, Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, plural(k, v) ? '' : (v ?? '')])));
}

/**
 * Marks a literal that is interface text but is not shown where it is written (a label in a list, a menu entry): `{ label: uiText('Tasks') }`. It does nothing at runtime; it makes the text
 * visible to the Arabic table and the parity test, and the place that shows it uses <TD>{x.label}</TD> (components/T) or tr(x.label).
 */
export const uiText = (text: string): string => text;
