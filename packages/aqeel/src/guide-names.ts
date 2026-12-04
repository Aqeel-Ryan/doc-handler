// Button, field and screen names in guide help come from ui-names.ts, never from the model: passages carry {{ui:key}}, the model copies them, and code writes each
// name in the viewer's own language. A model answer that writes a name itself is not used: the guide's own words are shown instead.
import type { Passage } from './guides.ts';
import type { Lang } from './text.ts';
import { UI_NAMES } from './ui-names.ts';

export const PLACEHOLDER = /\{\{ui:([\p{L}\p{N}_]+)\}\}/gu;
const KEY_OF = new Map(Object.entries(UI_NAMES).map(([k, [en]]) => [en, k]));
const ph = (name: string): string | null => { const k = KEY_OF.get(name) ?? KEY_OF.get(name.replace(/[.:]$/, '')); return k ? `{{ui:${k}}}` : null; };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BY_LENGTH = [...KEY_OF.keys()].sort((a, b) => b.length - a.length);
const BEFORE_NOUN = new RegExp(`\\b([Tt]he|[Aa]n?) (${BY_LENGTH.map(esc).join('|')}) (screen|page|column)\\b`, 'g');

/** A guide's text with the UI names it writes turned into placeholders, and the Markdown bold taken off the rest. */
export function placeholdersIn(text: string): string {
  return text
    .replace(/"([^"\n]+)"/g, (m, x: string) => ph(x) ?? m)
    .replace(/\*\*([^*\n]+)\*\*/g, (_m, x: string) => ph(x) ?? x)
    .replace(BEFORE_NOUN, (_m, a: string, x: string, noun: string) => `${a} ${ph(x)!} ${noun}`);
}
export const passageWithPlaceholders = (p: Passage): Passage => ({ ...p, screen: ph(p.screen) ?? p.screen, heading: placeholdersIn(p.heading), text: placeholdersIn(p.text) });

const AROUND = /(?:\*\*|["“«`‘]|(?<![\p{L}\p{N}])')?\s*(\{\{ui:[\p{L}\p{N}_]+\}\})\s*(?:\*\*|["”»`’]|'(?![\p{L}\p{N}]))?/gu;
const bare = (s: string) => s.replace(AROUND, (m, p: string) => `${/^\s/.test(m) ? ' ' : ''}${p}${/\s$/.test(m) ? ' ' : ''}`);

/** Every placeholder becomes the name the viewer sees on the screen, in quotes. An unknown key is left out. */
export function resolveNames(text: string, viewer: Lang): string {
  return bare(text).replace(PLACEHOLDER, (_m, k: string) => {
    const name = UI_NAMES[k];
    return !name ? '' : viewer === 'ar' ? `«${name[1]}»` : `“${name[0]}”`;
  });
}

/** Why a model's guide answer may not be shown, or null. `given` is the text the model was handed (its placeholders are the only names it may use). */
export function writtenName(answer: string, given: string, lang: Lang): string | null {
  const allowed = new Set([...given.matchAll(PLACEHOLDER)].map((m) => m[0]));
  for (const m of answer.matchAll(/\{\{[^}]*\}?\}?/g)) if (!allowed.has(m[0])) return `unknown placeholder ${m[0]}`;
  const rest = bare(answer).replace(PLACEHOLDER, ' § ');
  const quoted = /\*\*([^*\n]+)\*\*|"([^"\n]+)"|“([^”\n]+)”|«([^»\n]+)»|`([^`\n]+)`|‘([^’\n]+)’|(?<![\p{L}\p{N}])'([^'\n]+)'(?![\p{L}\p{N}])/u.exec(rest);
  if (quoted) return `a quoted or bold name: ${quoted[0]}`;
  const pressed = /(?:\b(?:[Pp]ress|[Cc]lick|[Tt]ap)(?: on)?(?: the)? )(\p{Lu}[\p{L}-]*)/u.exec(rest);
  if (pressed) return `a button named by the model: ${pressed[1]}`;
  if (lang === 'ar') {
    const latin = /(?<![\p{L}])\p{Lu}\p{Ll}[\p{Script=Latin}-]*/u.exec(rest);
    if (latin) return `an English name in Arabic text: ${latin[0]}`;
    const ar = Object.values(UI_NAMES).map(([, a]) => a).find((a) => new RegExp(`(?:زر|شاشة|صفحة|عمود)\\s+${esc(a)}(?![\\p{L}])`, 'u').test(rest));
    if (ar) return `a name written by the model: ${ar}`;
  }
  for (const en of BY_LENGTH) {
    if (en === 'RFQs' || !/^\p{Lu}\p{Ll}/u.test(en)) continue;
    for (const m of rest.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc(en)}(?![\\p{L}\\p{N}])`, 'gu'))) {
      const before = rest.slice(0, m.index).replace(/[ \t(-]+$/, '');
      if (en.includes(' ') || !(before === '' || /[.!?:\n]$/.test(before))) return `a name written by the model: ${en}`;
    }
  }
  return null;
}
