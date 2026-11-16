/**
 * Chat channels for the agent prototype (docs/plans/AGENT-PROTOTYPE.md, D-46): how a decision card reaches a person and
 * how their answer comes back. One port, two adapters: the development simulator and WhatsApp's Cloud API.
 * Transport only: what a message means is the agent's job (packages/agent/src/chat.ts).
 */

export type ChannelKind = 'whatsapp' | 'whatsapp_sim';

/** WhatsApp interactive reply buttons: at most three, each title at most 20 characters (Cloud API limits). */
export const MAX_BUTTONS = 3;
export const BUTTON_TITLE_MAX = 20;
/** Body text of an interactive message. */
export const CARD_TEXT_MAX = 1024;
/** Free-form messages are allowed only within 24 hours of the person's last message; outside it, a template. */
export const SESSION_WINDOW_HOURS = 24;

export interface ChatButton { id: string; title: string }

/** What MARSA sends. A card is text with up to three reply buttons. */
export type OutboundMessage =
  | { type: 'card'; text: string; buttons: ChatButton[] }
  | { type: 'text'; text: string }
  | { type: 'template'; name: string; language: string; params: string[] };

/** What a person sends, normalised from the webhook (or the simulator). */
export interface InboundMessage {
  kind: ChannelKind;
  /** E.164 for WhatsApp (+97455512345); sim:<user id> for the simulator. */
  from: string;
  providerMessageId: string;
  at: Date;
  content:
    | { type: 'button'; id: string; title: string }
    | { type: 'text'; text: string }
    | { type: 'audio'; mediaId: string; mimeType: string | null }
    | { type: 'other'; providerType: string };
}

export interface SendResult { providerMessageId: string }

/** The port: send one message to one address. Adapters throw ChannelError when the provider refuses. */
export interface PersonChannel {
  readonly kind: ChannelKind;
  send(to: string, msg: OutboundMessage): Promise<SendResult>;
}

export class ChannelError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly providerCode: number | null = null) { super(message); }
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
  }
  if (msg.type === 'text' && !msg.text.trim()) out.push('a text needs text');
  return out;
}

export const insideWindow = (lastInbound: Date | null, now: Date) =>
  !!lastInbound && now.getTime() - lastInbound.getTime() < SESSION_WINDOW_HOURS * 3_600_000;

/** E.164 from what a person or Meta writes: "+974 5551 2345", "97455512345". Null when it cannot be one. */
export function e164(raw: string): string | null {
  const digits = raw.replace(/[\s().-]/g, '').replace(/^\+/, '');
  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}
