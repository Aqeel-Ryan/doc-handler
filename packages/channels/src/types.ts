import type { ApprovalGrant } from '@marsa/kernel';

/** The channels a person can talk to MARSA on. Mail is separate (@marsa/mail); the Channels layer is chat. */
export type ChannelKind = 'whatsapp' | 'telegram';

export interface InboundFile { mediaId: string; filename: string | null; mimeType: string | null }

/** One message from a person, the same shape whatever channel it came on. `from` is the address as person_channel stores it: +E.164 for WhatsApp, the numeric user id for Telegram. */
export interface InboundMessage {
  kind: ChannelKind;
  providerMessageId: string;
  from: string;
  /** Where a reply goes (the same as `from` on both channels today). */
  replyTo: string;
  at: Date;
  text?: string;
  /** A tapped button or list row: its id. */
  buttonId?: string;
  files?: InboundFile[];
  caption?: string;
  /** Telegram only: the callback to acknowledge so the button stops spinning. */
  callbackId?: string;
}

/** What MARSA says. Each adapter draws it in its own way; a channel that cannot do buttons gets plain text. */
export type Out =
  | { kind: 'text'; text: string }
  | { kind: 'buttons'; text: string; buttons: Array<{ id: string; title: string }> }
  | { kind: 'link'; text: string; label: string; url: string }
  /** A pick-one menu: up to 10 rows under one button. */
  | { kind: 'list'; text: string; button: string; rows: Array<{ id: string; title: string; description?: string }> }
  /** A pre-approved message template (WhatsApp): the only thing that may start a conversation or follow one outside the 24-hour window. */
  | { kind: 'template'; name: string; language: string; params: string[] };

/**
 * Who a send is for. `person`: the person's own chat, reached by the Channels layer after it resolved who they are (replies and
 * their own alerts). `external`: anyone else (a customer): needs an ApprovalGate grant, and Telegram refuses it whatever the grant says.
 */
export type SendAuthority = { audience: 'person' } | { audience: 'external'; grant: ApprovalGrant };

export interface SendResult { ok: boolean; providerMessageId?: string; error?: string }

/** A raw inbound HTTP request, as much of it as an adapter needs to verify and read it. */
export interface RawRequest {
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, string | undefined>;
  rawBody: Buffer | undefined;
  body: unknown;
}
export type Verified = { ok: true } | { ok: false; status: number; reason: string };
