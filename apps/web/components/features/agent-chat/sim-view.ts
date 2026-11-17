import type { ChatInbound, ChatMessage, ChatOutbound } from './types';

/**
 * What the WhatsApp simulator shows, kept apart from the component so it is unit-tested
 * (test/sim-view.unit.test.ts). The simulator renders every message exactly as it was sent and marks anything
 * over WhatsApp's limits: messageProblems (packages/channels) stops such a message before sending, so a mark here
 * means something upstream is wrong, and clipping it would hide the bug the phone would show.
 */

/** WhatsApp Cloud API limits, the same numbers as packages/channels/src/types.ts (the test compares them). */
export const LIMITS = {
  buttons: 3, buttonTitle: 20, text: 1024,
  listRows: 10, rowTitle: 24, rowDescription: 72, listButton: 20,
  linkLabel: 20,
} as const;

/** A file "forwarded" in the simulator: the API takes up to 25 MB (sim/whatsapp/file). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export const OVER_LIMIT = 'too long for WhatsApp';
export const CARD_IMAGE_ALT = 'Picture of the printed value on the document page';

/** True when a piece of text is longer than WhatsApp takes. */
export const over = (text: string | undefined, max: number) => (text ?? '').length > max;

/** Every way this message breaks WhatsApp's limits, in plain words; empty when the phone would show it as is. */
export function limitProblems(b: ChatOutbound): string[] {
  const out: string[] = [];
  if (b.type === 'card') {
    if (over(b.text, LIMITS.text)) out.push(`text is ${b.text.length} characters (WhatsApp takes ${LIMITS.text})`);
    if (b.buttons.length > LIMITS.buttons) out.push(`${b.buttons.length} buttons (WhatsApp takes ${LIMITS.buttons})`);
    for (const x of b.buttons) if (over(x.title, LIMITS.buttonTitle)) out.push(`button "${x.title}" is over ${LIMITS.buttonTitle} characters`);
  } else if (b.type === 'list') {
    if (over(b.text, LIMITS.text)) out.push(`text is ${b.text.length} characters (WhatsApp takes ${LIMITS.text})`);
    if (over(b.button, LIMITS.listButton)) out.push(`list button "${b.button}" is over ${LIMITS.listButton} characters`);
    if (b.rows.length > LIMITS.listRows) out.push(`${b.rows.length} rows (WhatsApp takes ${LIMITS.listRows})`);
    for (const r of b.rows) {
      if (over(r.title, LIMITS.rowTitle)) out.push(`row "${r.title}" is over ${LIMITS.rowTitle} characters`);
      if (over(r.description, LIMITS.rowDescription)) out.push(`row "${r.title}" description is over ${LIMITS.rowDescription} characters`);
    }
  } else if (b.type === 'link') {
    if (over(b.text, LIMITS.text)) out.push(`text is ${b.text.length} characters (WhatsApp takes ${LIMITS.text})`);
    if (over(b.label, LIMITS.linkLabel)) out.push(`link label "${b.label}" is over ${LIMITS.linkLabel} characters`);
  }
  return out;
}

/** The text a message bubble shows (cards, lists and links carry their buttons separately). */
export function outboundText(b: ChatOutbound): string {
  if (b.type === 'template') return `[template ${b.name}] ${b.params.join(', ')} decisions are waiting. Reply to see them.`;
  return b.text;
}

/** What the person sent, as their own bubble shows it. */
export function inboundText(b: ChatInbound): string {
  switch (b.type) {
    case 'button': return b.title;
    case 'text': return b.text;
    case 'audio': return 'Voice note';
    case 'file': return b.caption ? `${fileName(b)}\n${b.caption}` : fileName(b);
    default: return 'Message the bot cannot show';
  }
}

export const fileName = (b: { filename: string | null }) => `📄 ${b.filename?.trim() || 'File'}`;

/** One line of the quoted message, as WhatsApp shows above a reply. */
export function quoteExcerpt(m: ChatMessage, max = 80): string {
  const raw = m.direction === 'out' ? outboundText(m.body) : m.body.type === 'file' ? fileName(m.body) : inboundText(m.body);
  const line = raw.split('\n').find((l) => l.trim())?.trim() ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Only a message with a provider id can be quoted: a failed send never reached the phone. */
export const canReply = (m: ChatMessage) => !!m.provider_message_id;

/** A card's picture, through the web app's API proxy (the API checks it was sent to this person). */
export const imageSrc = (objectKey: string) => `/api/proxy/sim/whatsapp/image?key=${encodeURIComponent(objectKey)}`;

/** Why a picked file can't be forwarded, or null. Any type goes: the bot itself answers what it can't file. */
export function fileProblem(f: { name: string; size: number }): string | null {
  if (f.size === 0) return `${f.name} is empty.`;
  if (f.size > MAX_FILE_BYTES) return `${f.name} is over 25 MB.`;
  return null;
}

/**
 * A batch forwarded in one go: each file is its own message, in the order picked; the caption goes on the first
 * file only, as WhatsApp puts one typed caption on one file. replyTo, when set, goes on every file.
 */
export function forwardParts<F>(files: F[], caption: string, replyTo: string | null): Array<{ file: F; caption: string | null; replyTo: string | null }> {
  const c = caption.trim() || null;
  return files.map((file, i) => ({ file, caption: i === 0 ? c : null, replyTo }));
}
