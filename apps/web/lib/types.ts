export interface EvidenceItem {
  role: 'subject' | 'agreeing' | 'reference';
  fieldId: string;
  documentId: string;
  docType: string;
  path: string;
  raw: string | null;
  confidence: number;
  page: number | null;
}
export interface Finding {
  id: string;
  shipment_id: string;
  shipment_reference?: string;
  rule_id: string;
  severity: 'blocking' | 'warning' | 'info';
  state: 'open' | 'resolved' | 'accepted' | 'waived' | 'false_positive';
  mode?: 'live' | 'retrospective';
  title: string;
  detail: string;
  field_path: string;
  subject_doc_type: string | null;
  owner_party_role: string;
  deadline_at: string | null;
  deadline_basis: string | null;
  cost_qar: number | null;
  evidence?: EvidenceItem[];
  state_note?: string | null;
  state_changed_by?: string | null;
  activity?: FindingActivity[];
  rank?: { score: number; urgency: number; severity: number; cost: number; hoursLeft: number | null };
}

export interface OwnerContact { party: string | null; name: string | null; role: string | null; phone: string | null; email: string | null }
export interface Draft { text: string; to: string | null; channel: string; approved_at: string | null; approved_by: string | null }
export interface ShipmentFinding extends Finding {
  subject_document_id: string | null;
  owner_contact_role: string | null;
  owner_contact: OwnerContact;
  cost_note: string | null;
  draft: Draft;
  activity: FindingActivity[];
}
export interface Port { name: string; code: string | null }
export type ChecklistState = 'missing' | 'received' | 'to_review' | 'problem' | 'complete';
export interface ChecklistRow { key: string; label: string; state: ChecklistState; version: number | null; source: 'email' | 'upload' | null; document_id: string | null; basis: string | null; manual: boolean }
export interface Checklist { required_known: boolean; rows: ChecklistRow[]; received: number; total: number }
/** A newer document of the same type, offered as the replacement of one already on the shipment. One click answers it. */
export interface ReplacementProposal {
  id: string; reason: 'chase_thread' | 'same_number' | 'same_type'; finding_id: string | null; doc_type: string;
  incoming_document_id: string; target_document_id: string; incoming_filename: string; target_filename: string; target_version: number;
  incoming_number: string | null; target_number: string | null;
}
export interface DocVersion { version_no: number; filename: string; created_at: string; source: string | null; replaced_at: string | null; replaced_by: string | null; replaced_by_version_no: number | null }
export interface ShipmentFile {
  tenant: { name: string };
  header: {
    pol: Port | null; pod: Port | null; vessel: string | null; voyage: string | null; equipment: string | null;
    etd: { at: string | null; timezone: string | null; raw: string | null };
  };
  expected: Array<{ key: string; label: string; basis: string; received: boolean }>;
  replacements: ReplacementProposal[];
  checklist: Checklist;
  shipment: { id: string; reference: string; booking_no: string | null; bl_no: string | null; direction: string | null; mode: string | null; origin_country: string | null; destination_country: string | null; is_free_zone?: boolean; is_retrospective: boolean; archived_at: string | null; deleted_at?: string | null };
  deadlines: Array<{ kind: string; due_at: string; timezone: string }>;
  documents: Array<{
    id: string; doc_type: string | null; doc_family: string | null; label: string; status: string; status_detail: string | null; filename: string; version_no: number;
    version_created_at: string; open_tasks: number; can_retry_extraction: boolean; versions: DocVersion[]; fields: Array<{ id: string; path: string; value_raw: string | null; confidence: number; page: number | null }>;
  }>;
  summary: Array<{
    path: string; label: string; flagged: boolean;
    reference: { fieldId: string; raw: string; docType: string } | null;
    values: Array<{ fieldId: string; documentId: string; docType: string; raw: string; confidence: number; flagged: boolean }>;
  }>;
  findings: ShipmentFinding[];
  timeline: Array<{ at: string; actor: string; actor_name?: string | null; actor_unverified?: boolean; action: string; data: Record<string, unknown> }>;
}

export interface FindingActivity { at: string; actor: string; actor_name?: string; actor_unverified?: boolean; action: string; text: string | null }

/** GET /customs-lookup/:code (module-requirements). Values as printed in the GCC tariff. */
export type TariffLookupResult =
  | {
      status: 'found'; code12: string;
      description_en: string | null; description_ar: string | null;
      hierarchy_en: string | null; hierarchy_ar: string | null;
      duty_printed: string | null; duty_percent: number | null;
      is_prohibited: boolean; is_special_goods: boolean;
      unit_amount: number | null; page: number;
    }
  | { status: 'not_found'; code12: string; message: string };

/** GET /me: who is signed in and what they may do (the server enforces the same list). */
export interface Me {
  user: { id: string; email: string; display_name: string; role: string; shipment_scope: 'all' | 'assigned'; onboarding_done_at: string | null; email_verified_at: string | null; timezone: string | null; tour_hidden_at: string | null } | null;
  service: string | null;
  tenant: { id: string; name: string };
  permissions: string[];
  settings_scope?: 'all' | 'templates' | null;
  sandbox: boolean;
  dev_reset: boolean;
}

/** GET /home: the three groups on Today. */
export interface HomeData {
  problems: Array<{ finding_id: string; shipment_id: string; shipment_reference: string; title: string; text: string; deadline_at: string | null; owner_party_role: string; severity: string; subject_doc_type: string | null; rank?: { score: number; urgency: number; severity: number; cost: number } }>;
  arrivals: Array<{ shipment_id: string; shipment_reference: string; text: string; arrival_at: string; missing: number }>;
  later: number;
  documents: ReviewItemData[];
  waiting: Array<{ finding_id: string; shipment_id: string; shipment_reference: string; title: string; text: string; kind: 'copied' | 'sent'; at: string }>;
  clearToday: Array<{ id: string; reference: string; documents: number; updated_at: string }>;
  timezone: string;
  counts: { needYou: number; waiting: number; clearToday: number; review: number };
}

/** GET /mail/status */
export interface ImapPreset {
  id: string; label: string; save_sent_copy: boolean;
  settings: null | { imap_host: string; imap_port: number; imap_security: 'tls' | 'starttls'; smtp_host: string; smtp_port: number; smtp_security: 'tls' | 'starttls' };
}

export interface MailStatus {
  configured: boolean;
  missing: string[];
  notice: string;
  imap_available: boolean;
  imap_presets: ImapPreset[];
  microsoft_configured: boolean;
  microsoft_missing: string[];
  mailbox: null | {
    id: string; provider: 'google' | 'imap' | 'microsoft'; address: string; status: 'connected' | 'reconnect_needed' | 'disconnected'; sync_state: 'preview' | 'active'; paused: boolean;
    window_start: string | null; last_sync_at: string | null; last_error: string | null; daily_cap: number; daily_count: number;
    send_allowed: boolean; send_paused: boolean; hourly_send_cap: number;
    imap_host: string | null; imap_port: number | null; imap_security: 'tls' | 'starttls' | null;
    smtp_host: string | null; smtp_port: number | null; smtp_security: 'tls' | 'starttls' | null;
    username: string | null; preset: string | null; save_sent_copy: boolean; sent_folder: string | null;
    status_reason: 'auth' | 'imap_disabled' | 'certificate' | 'unreachable' | 'tls_required' | 'blocked' | null;
  };
}

/** GET /review-items: a document with something open for a person. */
export interface ReviewItemData {
  document_id: string; shipment_id: string; shipment_reference: string;
  doc_type: string | null; doc_family: string | null; document_no: string | null; filename: string; since: string;
  tasks: Array<{ id: string; kind: string; reason: { message?: string; kind?: string; reason?: string; detected?: string; issues?: Array<{ detail: string }> } }>;
  values: Array<{ path: string; label: string; page: number | null; value_raw: string | null; confidence: number }>;
  to_enter: Array<{ path: string; label: string }>;
  closest: string | null;
}
