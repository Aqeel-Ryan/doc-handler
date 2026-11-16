/**
 * Decision cards: what a person is asked, on every channel (WhatsApp simulator, later WhatsApp).
 * Pure: no database. Every card passes validateCard before it is stored.
 */

/** A WhatsApp reply button holds 20 characters (Cloud API interactive reply buttons). */
export const OPTION_LABEL_MAX = 20;
/** "What happened, in two lines or fewer." */
export const QUESTION_MAX_LINES = 2;
export const QUESTION_LINE_MAX = 160;

/**
 * What choosing an option does.
 *   send     sends a message: never from a chat; opens the signed-in confirm page (D-35)
 *   open     opens a page in MARSA (a document, the upload); the card stays
 *   record   records the choice ("I'll call them": the problem waits on others)
 *   dismiss  "Not an error": opens the signed-in page that records a false positive with a reason
 *   confirm  "Reading is right": the person confirms a held reading as printed (the same step as Review)
 */
export type OptionKind = 'send' | 'open' | 'record' | 'dismiss' | 'confirm';

export interface CardOption {
  id: string;
  label: string;
  kind: OptionKind;
  /** For kind open: the page to open, relative to the web app. */
  href?: string;
}

export interface CardEvidence {
  finding_ids?: string[];
  document_ids?: string[];
  field_ids?: string[];
  /** The party a chase goes to, and the draft the send option is bound to. */
  party_role?: string;
  /** A reading check: the held value's field and the reason it was held. */
  field_path?: string;
  hold_reasons?: string[];
  draft?: { to: string; to_name: string | null; subject: string; body: string };
}

export interface NewCard {
  subjectKey: string;
  question: string;
  options: CardOption[];
  recommended: string;
  evidence: CardEvidence;
  contentHash: string | null;
  expiresAt: Date;
}

// WORDING.md rule 2 and 4: describe the document, never the software; internal words stay out.
const SOFTWARE_WORDS = /\b(marsa|system|software|app|bot|ai|algorithm|model|database|ocr|extraction|confidence|tenant|finding|we think|could not tell|was not sure|a person needs to)\b/i;
// D-37: impersonal. The person may say "I'll call them" on an option; the card text never speaks as "I".
const FIRST_PERSON = /\b(i|i'll|i’m|i'm|i’ve|i've|me|my|we|we'll|our)\b/i;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;
const SLASH_DATE = /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/;

/** Problems with a piece of card text against WORDING.md. Empty means it passes. */
export function wordingProblems(text: string, opts: { allowFirstPerson?: boolean } = {}): string[] {
  const out: string[] = [];
  // A value quoted from the document (“09/10/2026 16:00”) is shown as printed; only the card's own words are checked.
  text = text.replace(/“[^”]*”/g, '“…”');
  const sw = text.match(SOFTWARE_WORDS);
  if (sw) out.push(`software word "${sw[0]}"`);
  if (!opts.allowFirstPerson) {
    const fp = text.match(FIRST_PERSON);
    if (fp) out.push(`first person "${fp[0]}"`);
  }
  if (text.includes('!')) out.push('exclamation mark');
  if (ISO_DATE.test(text) || SLASH_DATE.test(text)) out.push('date not written as 14 Oct 2026');
  const first = text.trim()[0];
  if (first && first !== first.toUpperCase()) out.push('not sentence case');
  return out;
}

/** Everything wrong with a card. Empty means it may be stored and shown. */
export function validateCard(c: NewCard): string[] {
  const out: string[] = [];
  const lines = c.question.split('\n');
  if (!c.question.trim()) out.push('question is empty');
  if (lines.length > QUESTION_MAX_LINES) out.push(`question has ${lines.length} lines (at most ${QUESTION_MAX_LINES})`);
  for (const l of lines) if (l.length > QUESTION_LINE_MAX) out.push(`question line longer than ${QUESTION_LINE_MAX} characters`);
  for (const p of wordingProblems(c.question)) out.push(`question: ${p}`);
  if (c.options.length < 2 || c.options.length > 3) out.push(`${c.options.length} options (two or three)`);
  const ids = new Set<string>();
  for (const o of c.options) {
    if (ids.has(o.id)) out.push(`duplicate option id ${o.id}`);
    ids.add(o.id);
    if (o.label.length > OPTION_LABEL_MAX) out.push(`option "${o.label}" longer than ${OPTION_LABEL_MAX} characters`);
    // Options are the person's own words, so "I'll call them" is fine there.
    for (const p of wordingProblems(o.label, { allowFirstPerson: true })) out.push(`option "${o.label}": ${p}`);
    if (o.kind === 'open' && !o.href) out.push(`option ${o.id} opens a page but has no href`);
  }
  if (!ids.has(c.recommended)) out.push(`recommended option ${c.recommended} is not an option`);
  const sends = c.options.filter((o) => o.kind === 'send');
  if (sends.length && !c.contentHash) out.push('a send option needs the draft content hash');
  if (sends.length && !c.evidence.draft) out.push('a send option needs the draft');
  return out;
}

/** A typed reply of 1, 2 or 3 picks an option by position (for chats where a button tap is not available). */
export function optionForKey(options: CardOption[], key: string): CardOption | null {
  const i = Number(key) - 1;
  return Number.isInteger(i) && i >= 0 && i < options.length ? options[i]! : null;
}
