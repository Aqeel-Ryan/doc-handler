/** Decision cards as the API returns them (packages/agent Card; dates as ISO strings). */
/** accept: take a corrected document in place of the old one (evidence.proposal_id names the replacement). */
export type OptionKind = 'send' | 'open' | 'record' | 'dismiss' | 'confirm' | 'accept';
export interface CardOption { id: string; label: string; kind: OptionKind; href?: string }

export interface DecisionCard {
  id: string;
  shipment_id: string;
  shipment_reference: string;
  subject_key: string;
  question: string;
  options: CardOption[];
  recommended: string;
  evidence: {
    finding_ids?: string[];
    document_ids?: string[];
    party_role?: string;
    draft?: { to: string; to_name: string | null; subject: string; body: string };
    proposal_id?: string;
  };
  content_hash: string | null;
  status: 'open' | 'chosen' | 'expired' | 'withdrawn';
  chosen_option: string | null;
  /** Who chose, and their display name, for "Already handled by <name> on <surface>, <time>" (rule 8). */
  chosen_by?: string | null;
  chosen_by_name?: string | null;
  chosen_via: 'web' | 'cockpit' | 'whatsapp' | 'whatsapp_sim' | 'telegram' | string | null;
  chosen_at: string | null;
  expires_at: string;
  created_at: string;
  /** The earliest deadline code holds for the card's open problems. */
  deadline_at: string | null;
  rank: number;
}

export interface TimelineEntry { at: string; actor: string; action: string; entity_id: string; data: Record<string, unknown>; question: string | null; options: CardOption[] | null; chosen_option: string | null }

/** "30 Aug 2026, 04:00" in the person's zone (WORDING.md: dates as 14 Oct 2026). */
export function fmtWhen(iso: string, tz: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
}

/** The card's deadline line, or null when code holds none. */
export function dueText(iso: string | null, tz: string, now = Date.now()): string | null {
  if (!iso) return null;
  return new Date(iso).getTime() < now ? `Overdue since ${fmtWhen(iso, tz)}` : `Due ${fmtWhen(iso, tz)}`;
}

const SURFACE: Record<string, string> = { web: 'on the web', cockpit: 'on the web', whatsapp: 'on WhatsApp', whatsapp_sim: 'on WhatsApp', telegram: 'on Telegram' };

/**
 * What a decision page says when the card was not open when it loaded (rule 8), as the chat says it
 * (packages/agent handledText): who handled it, where and when in the viewer's zone; or that it expired or is no
 * longer needed.
 */
export function handledText(card: Pick<DecisionCard, 'status' | 'chosen_by' | 'chosen_by_name' | 'chosen_via' | 'chosen_at'>, viewerId: string | null, tz: string): string {
  if (card.status === 'expired') return 'This card has expired. A fresh card follows if it still needs you.';
  if (card.status === 'withdrawn') return 'This card is no longer needed. The problem changed or was fixed.';
  if (card.status === 'open') return 'This decision is still open.';
  const who = viewerId && card.chosen_by === viewerId ? ' by you' : card.chosen_by_name ? ` by ${card.chosen_by_name}` : '';
  const where = card.chosen_via ? ` ${SURFACE[card.chosen_via] ?? 'on the web'}` : '';
  const when = card.chosen_at ? `, ${fmtWhen(card.chosen_at, tz)}` : '';
  return `Already handled${who}${where}${when}.`;
}

/** A chat message as the simulator API returns it (packages/channels channel_message; OutboundMessage, InboundContent). */
export interface ChatButton { id: string; title: string }
export interface ChatListRow { id: string; title: string; description?: string }
/** A card's header picture (the reading-check crop): served by GET sim/whatsapp/image?key=objectKey. */
export interface ChatCardImage { objectKey: string; mimeType: 'image/png' | 'image/jpeg' }
export type ChatOutbound =
  | { type: 'card'; text: string; buttons: ChatButton[]; image?: ChatCardImage }
  | { type: 'text'; text: string }
  | { type: 'template'; name: string; language: string; params: string[] }
  | { type: 'list'; text: string; button: string; rows: ChatListRow[] }
  | { type: 'link'; text: string; label: string; url: string };
export type ChatInbound =
  | { type: 'button'; id: string; title: string }
  | { type: 'text'; text: string }
  | { type: 'audio'; mediaId: string }
  | { type: 'file'; mediaId: string; filename: string | null; mimeType: string | null; caption: string | null }
  | { type: 'other'; providerType?: string };
/** provider_message_id is what a reply quotes (sent back as replyTo, as WhatsApp sends context.id); null when a send failed. */
interface ChatRow { id: string; provider_message_id: string | null; status: string; decision_id?: string | null; created_at: string }
export type ChatMessage = (ChatRow & { direction: 'out'; body: ChatOutbound }) | (ChatRow & { direction: 'in'; body: ChatInbound });
export interface SimConversation { enabled?: boolean; messages: ChatMessage[] }
