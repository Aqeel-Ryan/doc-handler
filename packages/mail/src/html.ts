/**
 * The HTML part of an email, made from the SAME approved text as the plain-text part (nothing is added or reworded: `textOfHtml` gives the text back exactly).
 * English is left to right (`dir="ltr" lang="en"`), Arabic right to left (`dir="rtl" lang="ar"`), and a message in both is the English block, the divider, then the Arabic block.
 * In Arabic text every run of Latin letters and digits (a job number, a B/L or booking number, a container number, a date, a name written in Latin letters) is wrapped in `<bdi dir="ltr">`,
 * so the mail program keeps its characters in order and does not let the Arabic around it turn it round. Pure: this file sends nothing.
 */
export type EmailLanguage = 'en' | 'ar' | 'both';

/** The same divider the drafting code puts between the English and the Arabic text of a "both" message (packages/module-workflow/src/drafts/language.ts; a test keeps the two equal). */
export const BOTH_DIVIDER = '\n\n————————————\n\n';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Spaces that would collapse (at the start of a line, or two in a row) are kept. */
const keepSpaces = (s: string, lineStart: boolean) => (lineStart ? s.replace(/^ +/, (m) => '&nbsp;'.repeat(m.length)) : s).replace(/ {2,}/g, (m) => ` ${'&nbsp;'.repeat(m.length - 1)}`);
// one Latin "word": letters and digits joined by - / . _ : # , (a reference, a date, 12,000); a run of such words separated by single spaces stays one run, so "Hamad Port" is not turned round
const WORD = '\\+?[A-Za-z0-9]+(?:[-/._:#,][A-Za-z0-9]+)*';
const LATIN_RUN = new RegExp(`${WORD}(?: ${WORD})*`, 'g');

function line(text: string, rtl: boolean): string {
  if (!rtl) return keepSpaces(esc(text), true);
  let out = '', last = 0;
  for (const m of text.matchAll(LATIN_RUN)) {
    out += keepSpaces(esc(text.slice(last, m.index)), last === 0) + `<bdi dir="ltr">${esc(m[0])}</bdi>`;
    last = m.index! + m[0].length;
  }
  return out + keepSpaces(esc(text.slice(last)), last === 0);
}
const block = (text: string, lang: 'en' | 'ar') => {
  const rtl = lang === 'ar';
  return `<div dir="${rtl ? 'rtl' : 'ltr'}" lang="${lang}" style="text-align:${rtl ? 'right' : 'left'}">${text.split('\n').map((l) => line(l, rtl)).join('<br>\n')}</div>`;
};

export function renderEmailHtml(body: string, language: EmailLanguage): string {
  const text = body.replace(/\r\n/g, '\n');
  let inner: string, lang: 'en' | 'ar';
  if (language === 'both' && text.includes(BOTH_DIVIDER)) {
    const at = text.indexOf(BOTH_DIVIDER);
    inner = `${block(text.slice(0, at), 'en')}<br>\n<br>\n${esc('————————————')}<br>\n<br>\n${block(text.slice(at + BOTH_DIVIDER.length), 'ar')}`; lang = 'en';
  } else { lang = language === 'ar' ? 'ar' : 'en'; inner = block(text, lang); }
  return `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"></head><body>${inner}</body></html>`;
}

/** The text an HTML part made by `renderEmailHtml` shows, as plain text: what a test (and a reader) compares with the plain-text part. */
export function textOfHtml(html: string): string {
  return html.replace(/<!doctype[^>]*>/i, '').replace(/<br>\n/g, '\n').replace(/<\/?(?:html|head|meta|body|div|bdi)[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Mail HTML as plain text, for reading by a program (never shown to a person): blocks become lines, tags and scripts go, entities are decoded. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table|blockquote)\s*>/gi, '\n')
    .replace(/<\/(?:td|th)\s*>/gi, ' ')
    .replace(/<\/?(?:address|article|section|pre|ul|ol|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
