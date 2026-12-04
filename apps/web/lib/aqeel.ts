/** What the Aqeel API sends (apps/api/src/modules/aqeel). */
export interface AqeelCap { limit: number; used: number; left: number; reached: boolean; message: string | null; warning: string | null }
export interface AqeelStatus { enabled: boolean; modelAvailable: boolean; cap: AqeelCap; starters: Array<{ key: string; label: string }> }
export interface AqeelRecord { type: string; id: string; reference?: string; label: string; href: string }
export interface CardView {
  id: string; action: 'send' | 'claim' | 'pass_on' | 'extend' | 'outcome' | 'create_rfq'; state: string; title: string; createdAt: string; expiresAt: string;
  rfq: { id: string; reference: string; customer: string | null } | null;
  route: { method: 'POST'; path: string; body: Record<string, unknown>; headers: Record<string, string> } | null;
  facts: Array<{ label: string; value: string }>;
  send?: { to: string[]; cc: string[]; subject: string; body: string; attachments: string[]; mailbox: string | null; contentHash: string; editHref: string; messageId: string };
  disabledReason: string | null; resultStatus: number | null; resultCode: string | null; supersededBy: string | null;
}
export interface AqeelDraft { messageId: string; rfqId: string; reference: string; kind: string; href: string; to: string[]; subject: string; body: string; polished: boolean; canUseTypedWords: boolean }
export interface AqeelAnswer { answer: string; records: AqeelRecord[]; cards: CardView[]; drafts: AqeelDraft[]; cap: AqeelCap; messageId: string; tainted: boolean }
export interface StoredMessage { id: string; role: 'user' | 'aqeel'; text: string; createdAt: string; cardIds: string[]; links: Array<{ id: string; reference: string; href: string }>; tainted: boolean }

/** One card as the dock holds it. `body` keeps what a New-RFQ card will create (the server never stores it). */
export interface CardEntry { view: CardView; body?: Record<string, unknown>; busy?: boolean; note?: string | null; createdHref?: string; fresh?: boolean }
export interface Turn { key: string; at: string; question: string | null; answer: string | null; notKept?: boolean; records: AqeelRecord[]; cards: CardEntry[]; drafts: AqeelDraft[] }

export const NOT_KEPT = '(a summary of mail, not kept)';
