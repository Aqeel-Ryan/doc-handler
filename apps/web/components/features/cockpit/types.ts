/** Decision cards as the API returns them (packages/agent Card; dates as ISO strings). */
export interface CardOption { id: string; label: string; kind: 'send' | 'open' | 'record'; href?: string }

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
  rank: number;
}

export interface CockpitData {
  enabled: boolean;
  cards?: DecisionCard[];
  more?: number;
  counts?: { running: number; waiting: number; oldestWait: string | null; sentToday: number; closedToday: number };
}

export interface ChooseResult { status: 'chosen'; option: CardOption; next: 'none' | 'open' | 'confirm' | 'send' }

export interface TimelineEntry { at: string; actor: string; action: string; entity_id: string; data: Record<string, unknown>; question: string | null; options: CardOption[] | null; chosen_option: string | null }
