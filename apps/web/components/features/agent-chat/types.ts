/** Decision cards as the API returns them (packages/agent Card; dates as ISO strings). */
export interface CardOption { id: string; label: string; kind: 'send' | 'open' | 'record' | 'dismiss' | 'confirm'; href?: string }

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
  };
  content_hash: string | null;
  status: 'open' | 'chosen' | 'expired' | 'withdrawn';
  chosen_option: string | null;
  chosen_via: string | null;
  chosen_at: string | null;
  expires_at: string;
  created_at: string;
  /** The earliest deadline code holds for the card's open problems. */
  deadline_at: string | null;
  rank: number;
}

export interface DecisionsData {
  enabled: boolean;
  cards?: DecisionCard[];
  more?: number;
  counts?: { shipments: number; waiting: number; oldestWait: string | null; sentToday: number; fixedToday: number };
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

/** A chat message as the simulator API returns it (packages/channels channel_message). */
export type ChatOutbound =
  | { type: 'card'; text: string; buttons: Array<{ id: string; title: string }> }
  | { type: 'text'; text: string }
  | { type: 'template'; name: string; language: string; params: string[] };
export type ChatInbound = { type: 'button'; id: string; title: string } | { type: 'text'; text: string } | { type: 'audio'; mediaId: string } | { type: 'other' };
export type ChatMessage =
  | { id: string; direction: 'out'; body: ChatOutbound; status: string; created_at: string }
  | { id: string; direction: 'in'; body: ChatInbound; status: string; created_at: string };
export interface SimConversation { enabled?: boolean; messages: ChatMessage[] }
