import { isEmail, parseRecipients } from './compose';

/**
 * The writing keys and the address suggestions of the plain editor (decision 59: the shortcuts behave as in the usual web mail; the look stays MARSA's). Pure, so the rules are unit tested
 * (test/compose-keys.unit.test.ts). Nothing here stores anything: what is typed lives in the editor's memory, a suggestion is asked of our own API and forgotten (decisions 13, 35).
 */

/** One suggestion: GET /inbox/suggest?q= (company users, customer contacts, freight partners' addresses; never ordinary mail). */
export interface Suggestion { name: string | null; email: string }
export const SUGGEST_MAX = 5;
export const SUGGEST_WAIT_MS = 200;

/** The piece of a recipient box being typed: everything after the last comma or semicolon. */
export function typedPiece(text: string): { start: number; piece: string } {
  const start = Math.max(text.lastIndexOf(','), text.lastIndexOf(';')) + 1;
  return { start, piece: text.slice(start).trim() };
}

/** Whether a piece is worth asking about: something typed, not already a whole address, not a "Name <address>" form, not absurdly long. */
export const shouldAsk = (piece: string): boolean => piece.length >= 1 && piece.length <= 100 && !isEmail(piece) && !/[<>"]/.test(piece);

/** The answer of GET /inbox/suggest, read leniently (a bare list or `{ items }`), at most five, without the addresses already in the box. */
export function visibleSuggestions(answer: unknown, text: string): Suggestion[] {
  const raw = Array.isArray(answer) ? answer : answer && typeof answer === 'object' && Array.isArray((answer as { items?: unknown }).items) ? (answer as { items: unknown[] }).items : [];
  const have = new Set(parseRecipients(text).valid);
  const out: Suggestion[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const email = typeof (x as { email?: unknown }).email === 'string' ? (x as { email: string }).email.trim() : '';
    const name = typeof (x as { name?: unknown }).name === 'string' && (x as { name: string }).name.trim() ? (x as { name: string }).name.trim() : null;
    if (!isEmail(email) || have.has(email.toLowerCase()) || out.some((o) => o.email.toLowerCase() === email.toLowerCase())) continue;
    out.push({ name, email });
    if (out.length === SUGGEST_MAX) break;
  }
  return out;
}

/** A picked suggestion takes the place of the piece being typed; a comma and a space follow, ready for the next address. */
export function pickInto(text: string, email: string): string {
  const head = text.slice(0, typedPiece(text).start).replace(/\s+$/, '');
  return `${head ? `${head} ` : ''}${email}, `;
}

export interface KeyLike { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/**
 * A key in a recipient box while suggestions may be open. Up and Down move (and wrap), Enter picks the highlighted one (the first when none is), Tab picks only a highlighted one (otherwise Tab
 * moves on as always), Escape closes the list (and only the list: the editor's own Escape question is not asked). With the list closed every key is the box's own.
 */
export type SuggestMove = { kind: 'move'; active: number } | { kind: 'pick'; index: number } | { kind: 'close' } | { kind: 'none' };
export function suggestKey(e: KeyLike, s: { open: boolean; count: number; active: number }): SuggestMove {
  if (!s.open || s.count === 0 || e.ctrlKey || e.metaKey || e.altKey) return { kind: 'none' };
  switch (e.key) {
    case 'ArrowDown': return { kind: 'move', active: s.active < 0 ? 0 : (s.active + 1) % s.count };
    case 'ArrowUp': return { kind: 'move', active: s.active <= 0 ? s.count - 1 : s.active - 1 };
    case 'Enter': return e.shiftKey ? { kind: 'none' } : { kind: 'pick', index: s.active >= 0 && s.active < s.count ? s.active : 0 };
    case 'Tab': return !e.shiftKey && s.active >= 0 && s.active < s.count ? { kind: 'pick', index: s.active } : { kind: 'none' };
    case 'Escape': return { kind: 'close' };
    default: return { kind: 'none' };
  }
}

/**
 * The editor's keys (decision 59): Ctrl or Cmd with B, I, U (bold, italic, underline), K (a link), Z (undo), Y or Shift+Z (redo), only inside the body; Ctrl or Cmd with Enter sends, from anywhere
 * in the editor. That is a person pressing keys, so decision 5 holds: the send goes through the same Send as the button, with the same checks. The letter is read from the key's place on the
 * keyboard when there is one, so the keys work with an Arabic keyboard layout too.
 */
export type EditorKey = 'bold' | 'italic' | 'underline' | 'link' | 'undo' | 'redo' | 'send';
export function editorKey(e: KeyLike, inBody: boolean): EditorKey | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (e.key === 'Enter') return e.shiftKey ? null : 'send';
  if (!inBody) return null;
  const letter = e.code && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.length === 1 ? e.key.toLowerCase() : '';
  if (e.shiftKey) return letter === 'z' ? 'redo' : null;
  switch (letter) {
    case 'b': return 'bold';
    case 'i': return 'italic';
    case 'u': return 'underline';
    case 'k': return 'link';
    case 'z': return 'undo';
    case 'y': return 'redo';
    default: return null;
  }
}
