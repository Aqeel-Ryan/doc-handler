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
      /** the tariff edition this answer is from, and a note on its rates when that edition is of unknown source */
      edition?: string | null; rate_note?: string | null;
    }
  | { status: 'not_found'; code12: string; message: string };

/** GET /me: who is signed in and what they may do (the server enforces the same list). */
export interface Me {
  /** A demo company: its data is fictional. */
  demo?: boolean;
  user: { id: string; email: string; display_name: string; role: string; department: string | null; department_id?: string | null; department_name?: string | null; functions?: string[]; shipment_scope: 'all' | 'assigned'; onboarding_done_at: string | null; email_verified_at: string | null; timezone: string | null; tour_hidden_at: string | null } | null;
  service: string | null;
  tenant: { id: string; name: string };
  /** The functions (sales, documentation, operations, customs, transport, accounts) whose jobs this person may see. */
  departments: string[];
  /** An Owner whose company has not yet confirmed its departments is taken through the setup wizard. */
  setup?: { departments_confirmed: boolean; needs_setup: boolean };
  permissions: string[];
  modules: string[];
  mfa?: { enabled: boolean; required: boolean };
  landing?: string;
  default_module?: string | null;
  settings_scope?: 'all' | 'templates' | null;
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

export interface DepartmentInfo { department: string; label: string; short: string; owns: string; documents: string[]; next: string[]; workspace: string; stages: Array<{ key: string; label: string; hint: string; auto?: boolean }> }

export interface JobItem {
  id: string; reference: string; customer_name: string | null; customer_email: string | null; direction: string | null; mode: string | null;
  origin_country: string | null; origin_port: string | null; destination_country: string | null; destination_port: string | null; discharge_port?: string | null; customs_entry_point?: string | null;
  commodity: string | null; container_type: string | null; container_count: number | null; pallet_count?: number | null; weight_kg: number | null; volume_cbm: number | null;
  pieces?: Array<{ qty: number; length_cm: number; width_cm: number; height_cm: number; weight_kg?: number | null }> | null;
  incoterm: string | null; ready_date: string | null; required_by: string | null;
  current_department: string; stage: string; stage_label: string; status: string; source: 'manual' | 'email'; shipment_id: string | null;
  access: 'work' | 'view'; created_at: string; updated_at: string;
  /** Set while a customer's request to cancel has paused the job. */
  details?: { paused?: { reason: string; at: string; from: string } } & Record<string, unknown>;
}
export interface JobDetailData extends JobItem {
  handoffs: Array<{ id: string; from_department: string; to_department: string; handed_by: string; note: string | null; created_at: string }>;
  events: Array<{ id: string; department: string | null; kind: string; summary: string; code?: string; params?: Record<string, string>; actor: string; created_at: string }>;
  can_hand_to: string[];
  ready_to_hand_on: boolean;
  allocation: { user_id: string; name: string; by: string | null; at: string | null } | null;
  handed_person: { user_id: string; name: string; department: string; by: string | null; at: string | null } | null;
}

export interface SalesMessage {
  id: string; kind: 'rfq' | 'customer_quote' | 'booking_confirmation' | 'document_request' | 'arrival_notice' | 'delivery_request' | 'truck_request' | 'truck_booking' | 'invoice' | 'payment_reminder' | 'enquiry_clarification' | 'status_update' | 'amendment_request' | 'late_fee_notice' | 'quote_followup'; status: 'draft' | 'sending' | 'sent' | 'failed'; partner_name: string | null;
  to_addrs: string[]; cc_addrs: string[]; subject: string; body: string; sent_at: string | null; replied_at: string | null; error: string | null; content_hash: string;
  channel?: 'email' | 'whatsapp'; to_whatsapp?: string | null; wa_template?: boolean | null;
  job_id?: string; language?: 'en' | 'ar' | 'both' | null; spec?: { kind?: string; template?: Array<{ lang: 'en' | 'ar'; source: 'user' | 'company' | 'code'; warnings?: string[] }>; blocked_fields?: string[] } | null;
}
export interface SalesQuote {
  id: string; partner_name: string; currency: string; unit_amount: number; unit: string; total_amount: number; converted: number | null; quote_currency: string;
  transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; routing?: 'direct' | 'via_hub' | null; via_port?: string | null; notes: string | null; eligible: boolean; reasons: string[]; flags: string[]; selected: boolean;
  warnings?: string[]; charge_notes?: string[]; other_charges?: Array<{ section: string; currency: string; total: number }>;
  unit_said?: string | null; compared_rule?: string | null; compared_parts?: Array<{ component: string; amount: number | null; source?: string }>; incomplete?: string[];
}
/** The margin Sales confirmed for a shipment. `confirmed` is true only for the partner quote that is chosen now. */
export interface ShipmentMarginData { default_pct: number; pct: number | null; confirmed: boolean; set_by: string | null; set_at: string | null; note: string | null }
export interface SalesViewData {
  /** A margin rule's suggestion for the chosen quote (only for people who may see margins). Sales still confirms the margin. */
  margin_suggestion?: { pct: number; why: string; ruleId: string } | null;
  margin: ShipmentMarginData;
  stage: string; can_work: boolean; deadline: string | null;
  settings: { default_margin_pct: number; rfq_wait_hours: number; quote_currency: string; quote_valid_days: number };
  partners_on_route: string[]; messages: SalesMessage[]; quotes: SalesQuote[]; suggested_id: string | null; selected_id: string | null;
  customer_quote: { cost_basis?: string | null; id: string; version: number; currency: string; cost_amount: number; margin_pct: number; sell_amount: number; valid_until: string | null; status: string } | null;
  mailbox: { connected: false } | { connected: true; id: string; address: string; provider: string; can_send: boolean };
  /** What could mean two things in the enquiry (left blank, asked of the customer), what is still missing, and changes the customer asked for. */
  open_questions: Array<{ field: string; said: string; options: Array<{ value: string; label: string }>; note?: string }>;
  /** Readings taken (numeric dates, "tons"): stated to the customer and corrected when they say otherwise. */
  assumptions: Array<{ field: string; said: string; taken: { value: string; label: string }; alternatives: Array<{ value: string; label: string }>; note?: string }>;
  missing: Array<{ field: string; label: string; question: string; blocking: boolean }>;
  pending_amendment: { at: string; from: string; reason: string; changes: Record<string, { from: unknown; to: unknown }>; ambiguities: Array<{ field: string; said: string; options: Array<{ value: string; label: string }> }>; replaces_earlier?: boolean } | null;
}
export interface PartnerData {
  id: string; name: string; kind: string; country: string | null; emails: string[]; notes: string | null; active: boolean;
  lanes: Array<{ id: string; origin_country: string; origin_port: string | null; destination_country: string; destination_port: string | null; mode: string | null }>;
}

export interface FileSignalsData {
  requiredKnown: boolean; received: number; total: number; missing: string[]; toReview: number; blocking: number; etd: string | null; eta: string | null;
  problems: Array<{ id: string; title: string; severity: 'blocking' | 'warning' | 'info'; ownerRole: string; dueAt: string | null }>;
  documents: Array<{ label: string; state: string }>;
}
export type FileViewData =
  | { level: 'summary'; has_file: boolean; at_risk: boolean; risk_reasons: string[]; chases: { sent: number; open_draft: boolean }; missing: number; open_problems: number; received: number; total: number }
  | { level: 'full'; /** What the documents say that differs from the job itself (another port, other goods, half the weight). */ mismatches: Array<{ field: string; label: string; job: string; documents: string }>; shipment_id: string | null; can_work: boolean; at_risk: boolean; risk_reasons: string[]; chases: { sent: number; last_sent_at: string | null; last_replied_at: string | null; open_draft: boolean };
      signals: FileSignalsData | null; messages: SalesMessage[]; mailbox: SalesViewData['mailbox'] };

export interface CustomsViewData {
  hs_code: string | null; hs_status: 'provisional' | 'confirmed' | null; hs_set_by: string | null; hs_flag: string | null; cargo_value: number | null; cargo_currency: string | null; commodity: string | null;
  lookup: TariffLookupResult | { status: 'unavailable'; message: string } | null;
  estimate: { percent: number; amount: number; currency: string; note: string } | null;
  can_set: 'provisional' | 'confirmed' | null; can_flag: boolean;
  /** From the company's own tariff database and uploaded rules only: "No rule configured" where there is nothing. */
  duty_message: string | null;
  rules: { status: 'none'; message: string; reason: string } | { status: 'rules'; hs_prefix: string; documents: string[]; permits: string[]; notes: string[]; sources: Array<{ set: string; version: string; line: number }> };
  through_country: boolean; duty_paid_at: 'first_gcc_entry' | 'destination' | null; regime: 'clearance' | 'bonded' | 'transit' | 're_export' | null; bonded_warehouse: string | null; bonded_until: string | null; can_regime: boolean;
}

export interface DeclarationViewData {
  stage: string; can_work: boolean; worksheet: string | null;
  declaration: { status: 'draft' | 'ready' | 'submitted' | 'inspection' | 'duty_paid' | 'released'; missing: string[]; warnings: string[]; declaration_no: string | null; inspection_note: string | null;
    duty_amount: number | null; duty_currency: string | null; receipt_ref: string | null; kind?: 'import' | 'export' | 'bonded_entry' | 'bonded_release' | 'transit' | 're_export' } | null;
}

export interface TransportViewData {
  can_work: boolean; stage: string;
  order: { status: 'planning' | 'haulier_requested' | 'compared' | 'booked' | 'appointment' | 'in_delivery' | 'delivered' | 'returned'; pickup_port: string | null; delivery_address: string | null; delivery_area: string | null;
    contact_name: string | null; contact_phone: string | null; delivery_date: string | null; equipment: string | null; haulage_deadline: string | null; appointment_at: string | null; appointment_ref: string | null;
    gate_pass_ref: string | null; delivered_at: string | null; pod_note: string | null; empty_depot: string | null; empty_return_by: string | null } | null;
  quotes: Array<{ id: string; partner_name: string; currency: string; unit_amount: number; unit: string; total_amount: number; converted: number | null; quote_currency: string; eligible: boolean; reasons: string[]; notes: string | null; selected: boolean }>;
  suggested_id: string | null; messages: SalesMessage[]; mailbox: SalesViewData['mailbox'];
}
export interface HaulierData { id: string; name: string; emails: string[]; active: boolean; areas: Array<{ id: string; port: string; area: string | null; equipment: string | null }> }

export interface AccountsViewData {
  can_decide_recharge?: boolean;
  can_work: boolean; stage: string;
  /** What Sales told Accounts: the margin they confirmed for this shipment (null: none confirmed yet). */
  sales_margin: { pct: number; default_pct: number; custom: boolean; set_by: string | null; set_at: string | null; note: string | null } | null;
  ledger: { currency: string; receivable: number | null; payable: number | null; profit: number | null; margin_pct: number | null; unconverted: string[];
    charges: Array<{ id: string; kind: string; direction: 'receivable' | 'payable'; description: string; counterparty: string | null; amount: number; currency: string; supplier_invoice_ref: string | null; settled_at: string | null; settled_ref: string | null; recharge_status?: 'needs_approval' | 'approved' | 'declined' | null; recharge_by?: string | null; recharge_note?: string | null }> };
  invoice: { invoice_no: string; status: 'draft' | 'issued' | 'paid' | 'void'; currency: string; total: number; due_date: string | null; paid_amount: number } | null;
  payments: Array<{ amount: number; received_on: string; reference: string | null }>;
  messages: SalesMessage[]; mailbox: SalesViewData['mailbox'];
}
export interface ReceivableData { job_id: string; reference: string; customer_name: string | null; invoice_no: string; currency: string; total: number; paid_amount: number; outstanding: number; due_date: string | null; days_overdue: number }

/** Mail MARSA put in front of a person instead of acting on it (GET /inbound-triage). */
export interface TriageItem {
  id: string; kind: 'unreadable' | 'forwarded' | 'new_or_change'; from_addr: string | null; subject: string | null; received_at: string | null; reason: string;
  job_id: string | null; job_reference: string | null; data: { cause?: string; enquiry?: { origin_country?: string; origin_port?: string; destination_country?: string; destination_port?: string; commodity?: string }; forwarded_by?: string | null }; created_at: string;
}

/** A change the customer asked for after the job left Sales (GET /jobs/:id/late-amendment). */
export interface LateProposal {
  level: 'before_si' | 'after_cutoff' | 'bl_issued' | 'declaration_filed'; label: string; consequence: string; cost: string; why: string[];
  changes: Record<string, { from: unknown; to: unknown }>;
  documents: Array<{ type: string; label: string; on_file: boolean; action: string }>;
  cutoffs: { si: string | null; vgm: string | null; cargo: string | null; source: 'booking confirmation' | 'entered by hand' | 'none'; note: string | null };
  next_cutoff: { name: string; at: string } | null; cutoff_list: Array<{ key: string; name: string; at: string; passed: boolean }>;
  carrier: { id: string; name: string; emails: string[] } | null; from: string; at: string;
}
export interface LateAmendmentData {
  proposal: LateProposal | null; messages?: SalesMessage[]; can_work?: boolean;
  mailbox?: { connected: boolean; can_send?: boolean };
}
