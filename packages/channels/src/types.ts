/**
 * Chat channels for the agent prototype (docs/plans/AGENT-PROTOTYPE.md, D-46): how a decision card reaches a person and
 * how their answer comes back. One port, two adapters: the development simulator and WhatsApp's Cloud API.
 * Transport only: what a message means is the agent's job (packages/agent/src/chat.ts).
 */

export type ChannelKind = 'whatsapp' | 'whatsapp_sim' | 'telegram';

/** WhatsApp interactive reply buttons: at most three, each title at most 20 characters (Cloud API limits). */
export const MAX_BUTTONS = 3;
export const BUTTON_TITLE_MAX = 20;
/** Body text of an interactive message. */
export const CARD_TEXT_MAX = 1024;
/** Free-form messages are allowed only within 24 hours of the person's last message; outside it, a template. */
export const SESSION_WINDOW_HOURS = 24;

/** WhatsApp interactive list: at most ten rows; row title 24, row description 72, the opening button 20 characters. */
export const LIST_MAX_ROWS = 10;
export const ROW_TITLE_MAX = 24;
export const ROW_DESCRIPTION_MAX = 72;
export const LIST_BUTTON_MAX = 20;
/** WhatsApp call-to-action URL button: the label at most 20 characters. */
export const LINK_LABEL_MAX = 20;
/** Header images a card may carry (WhatsApp accepts PNG and JPEG for an image header). */
export const CARD_IMAGE_TYPES = ['image/png', 'image/jpeg'] as const;

export interface ChatButton { id: string; title: string }
export interface ChatListRow { id: string; title: string; description?: string }
/** A stored picture for a card's header (the reading-check crop, CORR5). The adapter uploads it; MARSA keeps the key. */
export interface CardImage { objectKey: string; mimeType: (typeof CARD_IMAGE_TYPES)[number] }

/**
 * What MARSA sends. A card is text with up to three reply buttons and an optional header image; a list opens up to
 * ten rows behind one button; a link is text with one URL button.
 */
export type OutboundMessage =
  | { type: 'card'; text: string; buttons: ChatButton[]; image?: CardImage }
  | { type: 'text'; text: string }
  | { type: 'template'; name: string; language: string; params: string[] }
  | { type: 'list'; text: string; button: string; rows: ChatListRow[] }
  | { type: 'link'; text: string; label: string; url: string };

/**
 * What a person sends. A list reply arrives as a button with the row's id and title, so a list and buttons are
 * answered alike. A forwarded document or photo is a file, read later through a MediaSource.
 */
export type InboundContent =
  | { type: 'button'; id: string; title: string }
  | { type: 'text'; text: string }
  | { type: 'audio'; mediaId: string; mimeType: string | null }
  | { type: 'file'; mediaId: string; filename: string | null; mimeType: string | null; caption: string | null }
  | { type: 'other'; providerType: string };

/** Where a forwarded file's bytes come from: WhatsApp's media endpoint, Telegram's file endpoint, or the simulator's store. */
export interface MediaSource {
  /** The largest file this source can deliver, in bytes. Intake refuses a larger one and names this limit. None: the 25 MB web cap. */
  readonly maxBytes?: number;
  fetch(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string | null }>;
}

/** What a person sends, normalised from the webhook (or the simulator). */
export interface InboundMessage {
  kind: ChannelKind;
  /** E.164 for WhatsApp (+97455512345); sim:<user id> for the simulator; the numeric user id for Telegram. */
  from: string;
  providerMessageId: string;
  at: Date;
  /** Provider id of the message the person replied to (WhatsApp context.id), else null. */
  replyTo: string | null;
  content: InboundContent;
}

export interface SendResult { providerMessageId: string }

/** The port: send one message to one address. Adapters throw ChannelError when the provider refuses. */
export interface PersonChannel {
  readonly kind: ChannelKind;
  send(to: string, msg: OutboundMessage): Promise<SendResult>;
}

export class ChannelError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly providerCode: number | null = null, readonly retryAfter: number | null = null) { super(message); }
}

/** A media source's own "this file is over my limit" (before or after downloading). Intake answers it with the limit named. */
export class MediaTooLarge extends ChannelError {
  constructor(readonly maxBytes: number) { super(`the file is over ${Math.floor(maxBytes / 1024 / 1024)} MB`); }
}

/** Checks a message against the WhatsApp limits before any adapter sees it. */
export function messageProblems(msg: OutboundMessage): string[] {
  const out: string[] = [];
  if (msg.type === 'card') {
    if (!msg.text.trim()) out.push('a card needs text');
    if (msg.text.length > CARD_TEXT_MAX) out.push(`card text is over ${CARD_TEXT_MAX} characters`);
    if (msg.buttons.length < 1 || msg.buttons.length > MAX_BUTTONS) out.push(`a card has 1 to ${MAX_BUTTONS} buttons`);
    for (const b of msg.buttons) if (!b.title.trim() || b.title.length > BUTTON_TITLE_MAX) out.push(`button "${b.title}" must be 1 to ${BUTTON_TITLE_MAX} characters`);
    if (new Set(msg.buttons.map((b) => b.id)).size !== msg.buttons.length) out.push('button ids must differ');
    if (msg.image) {
      if (!msg.image.objectKey.trim()) out.push('a card image needs an object key');
      if (!(CARD_IMAGE_TYPES as readonly string[]).includes(msg.image.mimeType)) out.push(`a card image is ${CARD_IMAGE_TYPES.join(' or ')}`);
    }
  }
  if (msg.type === 'text' && !msg.text.trim()) out.push('a text needs text');
  if (msg.type === 'list') {
    textProblems('list', msg.text, out);
    if (!msg.button.trim() || msg.button.length > LIST_BUTTON_MAX) out.push(`list button "${msg.button}" must be 1 to ${LIST_BUTTON_MAX} characters`);
    if (msg.rows.length < 1 || msg.rows.length > LIST_MAX_ROWS) out.push(`a list has 1 to ${LIST_MAX_ROWS} rows`);
    for (const r of msg.rows) {
      if (!r.id.trim()) out.push('every list row needs an id');
      if (!r.title.trim() || r.title.length > ROW_TITLE_MAX) out.push(`row "${r.title}" must be 1 to ${ROW_TITLE_MAX} characters`);
      if (r.description !== undefined && r.description.length > ROW_DESCRIPTION_MAX) out.push(`row "${r.title}" description is over ${ROW_DESCRIPTION_MAX} characters`);
    }
    if (new Set(msg.rows.map((r) => r.id)).size !== msg.rows.length) out.push('row ids must differ');
  }
  if (msg.type === 'link') {
    textProblems('link', msg.text, out);
    if (!msg.label.trim() || msg.label.length > LINK_LABEL_MAX) out.push(`link label "${msg.label}" must be 1 to ${LINK_LABEL_MAX} characters`);
    if (!httpUrl(msg.url)) out.push('a link needs an http or https URL');
  }
  return out;
}

function textProblems(what: string, text: string, out: string[]) {
  if (!text.trim()) out.push(`a ${what} needs text`);
  if (text.length > CARD_TEXT_MAX) out.push(`${what} text is over ${CARD_TEXT_MAX} characters`);
}

function httpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export const insideWindow = (lastInbound: Date | null, now: Date) =>
  !!lastInbound && now.getTime() - lastInbound.getTime() < SESSION_WINDOW_HOURS * 3_600_000;

/** E.164 from what a person or Meta writes: "+974 5551 2345", "97455512345". Null when it cannot be one. */
export function e164(raw: string): string | null {
  const digits = raw.replace(/[\s().-]/g, '').replace(/^\+/, '');
  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}
