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
export interface ShipmentFile {
  tenant: { name: string };
  header: {
    pol: Port | null; pod: Port | null; vessel: string | null; voyage: string | null; equipment: string | null;
    etd: { at: string | null; timezone: string | null; raw: string | null };
  };
  expected: Array<{ key: string; label: string; basis: string; received: boolean }>;
  shipment: { id: string; reference: string; booking_no: string | null; bl_no: string | null; direction: string | null; mode: string | null; origin_country: string | null; destination_country: string | null; is_retrospective: boolean; archived_at: string | null };
  deadlines: Array<{ kind: string; due_at: string; timezone: string }>;
  documents: Array<{
    id: string; doc_type: string | null; doc_family: string | null; label: string; status: string; status_detail: string | null; filename: string; version_no: number;
    version_created_at: string; open_tasks: number; fields: Array<{ id: string; path: string; value_raw: string | null; confidence: number; page: number | null }>;
  }>;
  summary: Array<{
    path: string; label: string; flagged: boolean;
    reference: { fieldId: string; raw: string; docType: string } | null;
    values: Array<{ fieldId: string; documentId: string; docType: string; raw: string; confidence: number; flagged: boolean }>;
  }>;
  findings: ShipmentFinding[];
  timeline: Array<{ at: string; actor: string; action: string; data: Record<string, unknown> }>;
}

export interface FindingActivity { at: string; actor: string; action: string; text: string | null }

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
