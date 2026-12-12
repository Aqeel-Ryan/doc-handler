/** Shapes of the Round 1 API (docs/records/API-ROUND1.md). */
export type Role = 'owner' | 'coordinator' | 'manager' | 'admin';

export interface Me {
  user: { id: string; email: string; displayName: string; handle: string | null; role: Role; alsoCoordinator: boolean; language: 'en' | 'ar'; sanctionsReviewer: boolean; mfaSetupRequired: boolean };
  company: { id: string; name: string; country: string };
  csrf: string;
  /** timezone: the company's (Settings), which every date and time is shown in, on the server and in the browser alike. */
  settings: { commonMailbox: string | null; timezone?: string; managersEnabled: boolean; aqeelEnabled: boolean };
  mfa: { enabled: boolean; pending: boolean; recoveryLeft: number; requiredByCompany: boolean; requiredForRole: boolean };
  /** The company's access period (decision 74). `text` is the plain sentence the person is shown whenever the state is not `active`. */
  /** Round 7.5: a sample company (the layout shows the banner on every screen). */
  sample?: boolean;
  access?: { state: 'active' | 'not_started' | 'read_only' | 'suspended' | 'closed'; text: string | null };
}

export interface TeamUser { id: string; email: string; displayName: string; handle: string | null; role: Role; status: string; sanctionsReviewer: boolean; alsoCoordinator: boolean; managerId: string | null; createdAt: string }
export interface TeamInvite { id: string; email: string; role: Role; alsoCoordinator: boolean; expiresAt: string }
export interface Team { users: TeamUser[]; invites: TeamInvite[]; managersEnabled?: boolean; suggestSecondOwner?: boolean; suggestSecondAdmin?: boolean }
/** What a coordinator gets back from GET /team: only the people an RFQ can be passed to. */
export interface Colleague { id: string; displayName: string; handle: string | null; role: Role; status: string }

/**
 * GET /settings: the company name and working calendar for everyone; the Owner's policy group (read only for a coordinator) and the Admin's system group (the Admin only).
 * The Admin never gets a markup, payment-terms or margin field, and the Owner no system field.
 */
export interface Settings {
  company: { name: string; country: string };
  workingDays: number[];
  workingStart: string;
  workingEnd: string;
  timezone: string;
  // policy (the Owner edits; coordinators read)
  canEditPolicy?: boolean;
  defaultMarginPct?: number | null;
  minMarginPct?: Record<string, number | null>;
  approvalMarkupPolicy?: 'none' | 'below_minimum' | 'always';
  approvalWaitHours?: number;
  unclaimedAlertHours?: number;
  rfqWaitHours?: number;
  quoteCurrency?: string;
  fxMaxAgeDays?: number;
  volumetricDivisor?: number;
  paymentTermsEnabled?: boolean;
  /** Round 4.4: the Owner's "Prices on WhatsApp" (off by default): approve and decline by button on the staff line, and money figures in answers there. */
  whatsappPricesEnabled?: boolean;
  /** The payment-terms policy: present for the Owner, and for everyone while the switch is on. */
  paymentTermsStandardDays?: number[]; paymentTermsMaxDays?: number;
  blockedCountries?: string[];
  holidays?: Array<{ day: string; note: string | null }>;
  // system (the Admin)
  canEditSystem?: boolean;
  commonMailboxAddress?: string | null;
  /** Image reads allowed per day (each image or scanned page is one); 0 switches reading images off. */
  imageReadsPerDay?: number;
  sendHourlyCap?: number;
  sanctionsMaxAgeDays?: number;
  mfaRequired?: boolean;
  mailViaGateway?: boolean;
  aqeelEnabled?: boolean; aqeelDailyQuestions?: number; aqeelDailyUsd?: number; aqeelRetentionDays?: number;
  managersEnabled?: boolean; partnerProtectionEnabled?: boolean; protectionCaseNewCustomer?: boolean; protectionCaseNewPartner?: boolean;
  domains?: Array<{ id: string; domain: string }>;
}

export interface Mailbox {
  id: string; kind: 'personal' | 'common'; provider: string; address: string; status: string; statusReason: string | null;
  userId: string | null; ownerName: string | null; sendAllowed: boolean; paused: boolean; lastSyncAt: string | null; connectedAt: string | null;
  syncState?: 'preview' | 'active'; windowStart?: string | null; lastError?: string | null;
  /** Step 3c: what the mailbox was connected with ('manage': MARSA may mark read, flag, archive, save drafts, send). `needsConsent`: the viewer's OWN connected mailbox that is still on 'read' (the Admin is never told this). */
  tier?: 'read' | 'manage'; needsConsent?: boolean;
}

export type Tone = 'need' | 'wait' | 'ok' | 'neutral';
export type Mode = 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';
/** How an RFQ arrived: the API sends { kind, by } (kinds allotted, forwarded, requested, common_mailbox, own_mailbox, created); lib/rfq.ts also reads a "code:name" string. */
export type HowArrived = string | { kind: string; by?: string | null; name?: string | null } | null;

export interface RfqItem {
  id: string; reference: string; customer: string | null; lane: string | null; mode: string | null; status: string; statusTone: Tone;
  assignee: string | null; assigneeId: string | null; howArrived: HowArrived; canClaim: boolean; updatedAt: string;
  /** An open second-lane review (no quotation sent yet): the board marks the row. */
  reviewOpen?: boolean;
  /** Manager's board only: a request for this manager's approval is waiting on this RFQ (navigation; the decision is made on the RFQ page). */
  waitingForMyApproval?: boolean;
  /** Fields were read from an image and no person has confirmed them yet. */
  imageUnconfirmed?: boolean;
}
export interface RfqList {
  items: RfqItem[];
  counts: { mine: number; unassigned: number; seen: number; todo: number; passed?: number };
  banners: { unassigned: number; needPerson: number; reviewsOpen?: number };
  /** A manager signing in while the Managers switch is off. */
  managersOff?: boolean;
}

/** A place, as the API resolves it (POST /places/resolve). `text` is the words that were written, when the API sends them. */
export type Suggestion = { code: string; name: string; country: string; score?: number; loose?: boolean };
export type Resolution =
  | { status: 'known'; code: string; name: string; country: string; via?: string; assumed?: string; text?: string }
  | { status: 'uncertain'; reason?: string; suggestions: Suggestion[]; text?: string }
  | { status: 'empty'; text?: string };
export type PlaceHit = { code: string; name: string; country: string; functions?: string };


export interface CustomerContact { id: string; name: string; email: string | null; phone?: string | null }
export interface CustomerTerms { kind: 'advance' | 'on_delivery' | 'credit' | null; days: number | null; creditLimit: number | null; creditCurrency: string | null; note: string | null; reviewOn: string | null }
/** Another customer or partner that may be the same company (a mark for a person to judge; nothing is merged). */
export interface DuplicateMark { id: string; name: string; reason: string }
export interface Customer { id: string; name: string; /** Customers that may be the same company. */ possibleDuplicates?: DuplicateMark[]; country: string | null; language: string | null; accountOwner: { id: string; name: string } | null; contacts: CustomerContact[]; /** The reader may change it (its account owner, or any coordinator while nobody owns it). */ canEdit?: boolean; /** The reader may set its standing payment terms (the Owner). */ canSetTerms?: boolean; /** A coordinator may make themselves its account owner (it has none). */ canTakeOwnership?: boolean; /** Only while the company's payment-terms switch is on. */ paymentTerms?: CustomerTerms }

export interface LanePlace { text: string | null; locode: string | null; name: string | null; status: 'known' | 'uncertain' | 'empty'; suggestions?: Suggestion[] }
export interface RfqLane { id?: string; seq: number; mode: Mode; origin: LanePlace; dest: LanePlace; equipment: Record<string, unknown> | null }
/** "Does this RFQ need a second lane?" (GET /rfqs/:id/lanes-review). The evidence is the partner's own words, or the short phrase the reader found in the customer's mail. */
export interface LaneReviewView {
  id: string; kind: 'price_stops_short' | 'customer_named_second_leg'; state: 'open' | 'answered'; answer: 'one_lane_enough' | 'add_lane' | null;
  evidence: string | null; stopsAt: { locode: string; name: string } | null; quote: { id: string; partnerName: string | null; status: string } | null;
  answeredBy: string | null; answeredByName: string | null; answeredAt: string | null; note: string | null; createdAt: string;
  /** 'carried': answered by the person's earlier answer on this RFQ with the same words (decision 43): tagged, with an Undo. */
  basis?: 'person' | 'carried';
}
/** An answer that was not a new click on this RFQ (decisions 43 and 44): carried, matched, the customer's own answer, or copied from an earlier RFQ. Shown tagged. */
export interface AutoConfirmation { id: string; field: string; targetKey: string; basis: 'carried' | 'matched' | 'customer_answer' | 'copied'; state: string; text: string | null; answer: unknown; evidence: string | null; sourceRfqId: string | null; sourceReference?: string | null; by: string | null; at: string }
export interface RfqMessage {
  id: string; kind: string; status: string; recipientBasis: 'customer' | 'requester' | string; to: Array<string | { name?: string; email?: string }> | string | null;
  cc: string[] | null; subject: string; body: string; language: string; inReplyTo: string | null; updatedAt: string;
}
export interface TimelineEntry { id: string; at: string; actor: string | null; actorName: string | null; automatic: boolean; kind: string; data: Record<string, unknown> | null }
/** A consignee, shipper or notify party named on the RFQ (all optional); read from the mail, or entered by a person. */
export interface RfqParty { role: 'consignee' | 'shipper' | 'notify'; name: string; country: string | null; addressText: string | null; source: 'mail' | 'person'; readBy: string | null }
/** What was read from a scan or a photo (GET /rfqs/:id). `evidence` and `attachmentId` are empty for a person who may not edit the RFQ. */
export interface ImageReadField { name: string; value: string | number | boolean | null; readValue: string | number | boolean | null; evidence: string; attachmentId: string | null; filename: string | null; by: 'image' | 'person'; editable: boolean;
  /** The plan's three groups (LEARNING.md 3.8; image rule 7 (a)): the server says 'proved' (the mail's own text states this figure with its unit) or 'need'. A field with a recommended word goes in the memory group. */
  group?: 'proved' | 'need'; proof?: string | null;
  /** How a 'proved' field is proved: 'text' (rule 7 (a), the mail's sentence) or 'arithmetic' (rule 7 (b), the sum inside the image). Round 4.0. */
  proofHow?: 'text' | 'arithmetic' | null;
  /** Round 4.0: a second reading of the image gave this figure otherwise ("Two readings differ"). */
  readingsDiffer?: boolean }
export interface ImageReadView { fields: ImageReadField[]; confirmedBy: { id: string; name: string | null } | null; confirmedAt: string | null; confirmed: boolean; fromMailbox?: boolean }
export interface CustomerAddress { address: string | null; source: string | null; confirmed: boolean; confirmedAt: string | null; confirmedBy: string | null; mentioned: string[] }
export interface RfqDetail {
  rfq: {
    id: string; reference: string; stage: string; status: string; statusLabel?: string; statusTone?: Tone; howArrived?: HowArrived;
    customer: { id: string; name: string; nameConfirmed?: boolean; nameSource?: string | null } | null; contact: { id: string; name: string; email: string | null } | null; customerPickNeeded: 'customer' | 'contact' | null;
    assignee: { id: string; name: string } | null; assignedHow: HowArrived; assignedNote: string | null;
    requestedBy: { name: string | null; email: string | null } | null; forwardedByEmail: string | null; source: string; unverifiedSender: boolean;
    cargo: { goods: string | null; weightKg: number | null; volumeCbm: number | null; pieces: Array<string | Record<string, unknown>> | string | null; dangerousGoods: boolean; reefer: boolean; outOfGauge: boolean; incoterm: string | null; customerRole: 'buyer' | 'seller' | null; readyDate: string | null; neededBy: string | null };
    transshipment: { pref: string; viaHub: string | null; viaHubName?: string | null };
    flags: Array<{ kind: string; text: string }>; assumptions: Array<{ field: string; text: string }>; openQuestions: Array<{ field: string; text: string; options?: string[] }>;
    heldReason: string | null; /** Only the other RFQ's reference and its person's name: the reader may not be allowed to open it. */ possibleDuplicateOf: { reference: string; assigneeName: string | null } | null; replyToRequester: boolean;
    canEdit: boolean; canClaim: boolean; canPassOn: boolean;
    /** The customer's address: confirmed only when it was the verified sender of a mail, or a person confirmed it; and the addresses written inside an instruction ("mentioned in the text, not used"). */
    customerAddress?: CustomerAddress;
  };
  lanes: RfqLane[]; messages: RfqMessage[]; timeline: TimelineEntry[];
  /** The second-lane reviews of this RFQ, and whether a quotation was sent (then the lanes and the reviews are locked). */
  reviews?: LaneReviewView[]; quotationSent?: boolean; customerRepliedAfterQuotation?: boolean;
  confirmations?: AutoConfirmation[];
  parties?: RfqParty[];
  /** Fields read from an image (null when none were). */
  imageRead?: ImageReadView | null;
  /** What is still missing before partner requests can start and before a quotation can be drafted, by field. */
  readiness?: { partnerRequests: { ok: boolean; missing: Array<{ field: string; text: string }> }; quotation: { ok: boolean; missing: Array<{ field: string; text: string }> } };
}

/** The one proposed rule (LEARNING.md 3.10, R7): made from the team's claims, shown to the Owner, never applied by itself. */
export interface AssignmentProposal { mode: string; originCountry: string; destCountry: string; assigneeId: string; assigneeName: string; claims: number }
export interface AssignmentRule { id?: string; mode?: string | null; originCountry?: string | null; destCountry?: string | null; cargoType?: string | null; assigneeId: string; enabled: boolean }
export interface PlaceAlias { id: string; aliasNorm: string; locode: string; placeName: string | null; source: 'starter' | 'confirmed' | 'manual'; confirmedBy?: string | null; confirmedAt?: string }

export interface AuditEntry { id: string; at: string; actor?: string | null; action?: string; summary?: string; what?: string; [k: string]: unknown }

/** Round 3: freight partners and the routes they serve (GET /partners). */
export interface PartnerRoute { id: string; mode: Mode | null; origin_country: string; origin_locode: string | null; destination_country: string; destination_locode: string | null }
export interface Partner { id: string; name: string; /** Partners that may be the same company. */ possible_duplicates?: DuplicateMark[]; kind: string; country: string | null; emails: string[]; language: 'en' | 'ar'; contact_name: string | null; notes: string | null; active: boolean; capabilities?: PartnerCapabilities; routes: PartnerRoute[] }
export interface CsvPreview { rows: number; partners: number; problems: Array<{ line: number; message: string }> }
export interface CsvResult { partners_added: number; partners_updated: number; routes_added: number; rows_skipped: number; screened?: number; hits?: number; problems: Array<{ line: number; message: string }> }

/** Round 3: asking partners for prices, on one RFQ (GET /rfqs/:id/sourcing). */
/** What a partner can handle (decision 72): reefer, dangerous_goods, oversized; a capability with no entry is not known. */
export type PartnerCapabilities = Partial<Record<'reefer' | 'dangerous_goods' | 'oversized', { mark: 'yes' | 'no' | 'unknown'; source: 'person' | 'reply'; sentence?: string }>>;
export interface SourcingMatch { partnerId: string; name: string; emails: string[]; kind: string; language: string; reason: string; capabilities?: PartnerCapabilities }
export interface SourcingNearMiss { partnerId: string; name: string; emails: string[]; kind: string; why: string; capabilities?: PartnerCapabilities }
export interface SourcingSuggestion { laneId: string; seq: number; problem: string | null; /** The capabilities this request needs: when there are any, the partners are listed yes, unknown, no, and nobody is ticked. */ needs?: Array<'reefer' | 'dangerous_goods' | 'oversized'>; matches: SourcingMatch[]; nearMisses: SourcingNearMiss[] }
export interface SourcingLane { id: string; seq: number; mode: string; origin: string; originLocode: string | null; destination: string; destLocode: string | null }
export interface SourcingRequest { id: string; /** The lanes it asks about (both lanes on one request when the partner covers both). */ laneIds: string[]; status: string; kind: 'partner_request' | 'partner_reminder' | 'partner_followup' | string; partnerId: string; partnerName: string; to: string[]; subject: string; body: string; language: string; remindersSent: number; chaseStopped: boolean; sentAt: string | null; /** 'sending' past the wait: the person says whether it went. */ stuck?: boolean }
export interface QuoteCoverage { from: 'port' | 'airport' | 'door' | null; to: 'port' | 'airport' | 'door' | null; covers_to: string | null; text: string | null }
export interface SourcingQuote {
  id: string; /** The lane(s) the quote prices (both = a through rate); null while a person still has to say (needs_lane). */ lane_ids: string[] | null; needs_lane: boolean; partner_id: string | null; partner_name: string; reply_id: string | null; currency: string; unit_amount: number; unit: string; total_amount: number | null; transit_days: number | null; etd: string | null; valid_until: string | null;
  carrier: string | null; notes: string | null; routing: 'direct' | 'via_hub' | null; via_port: string | null; coverage: QuoteCoverage | null; status: string; source: 'read' | 'hand' | 'sheet'; confidence: string; read_by: string | null; received_at: string;
  /** A price from the company's own rate sheet (no partner): which sheet, version and line. */
  sheet_id?: string | null; sheet_name?: string | null; sheet_version?: number | null; sheet_line_no?: number | null;
  /** What the typed price covers; null for a quote read from a mail. */
  covers: { origin: boolean; freight: boolean; destination: boolean } | null;
  /** The sentence of the mail each value was read from (keys: price, currency, unit, total, transit, etd, validity, carrier, routing, via, coverage, warnings, working); `typed` lists the keys a person typed or corrected. */
  evidence?: Record<string, string>;
  /** Read from a page image (a scan or a photo): cannot be chosen until a person confirms the figures. */
  read_from_image?: boolean; image_confirmed_by?: string | null; image_confirmed_by_name?: string | null; image_confirmed_at?: string | null; image_corrected?: boolean; image_files?: Array<{ id: string | null; filename: string }>;
  charges: Array<{ section: string; label: string; currency: string; amount: number; basis: string; hand?: boolean; total?: number | null; sheet?: { line_no: number; kind: string; unit: string; quantity: number; basis: string; break_from_kg?: number; note?: string; note_params?: Record<string, string | number> } }>;
  /**
   * Round 4.0, only on a quote read from an image and not yet confirmed: the reading checks. Rule 7 (b) (the rate proved by arithmetic inside the image, with the sum; sums that do not add up), the second
   * reading (the fields where two readings differ) and "far from earlier confirmed quotes on this lane". Flags and grouping only: no figure, no advice; the person's one tick still confirms every field.
   */
  image_checks?: ImageChecks;
}
export interface ImageChecks {
  arithmetic: { rate: { sum: string } | null; lines: Array<{ label: string; sum: string }>; broken: Array<{ label: string; sum: string; stated: string }> };
  readingsDiffer: string[] | null;
  far: boolean;
}
export interface SourcingReplyFile { id: string; filename: string; mime_type: string; bytes: number; status: string; scan: string | null; /** Per file: 'read' (sent to the model as an image), 'not_read' (read_note says why), 'text'. */ read_status?: 'read' | 'not_read' | 'text' | null; read_note?: string | null }
export interface SourcingReply { id: string; request_id: string | null; partner_id: string; partner_name: string; source: 'mail' | 'pasted'; subject: string | null; body: string; truncated: boolean; received_at: string; outcome: 'quote' | 'options' | 'declined' | 'question' | 'nothing'; read_by: string | null; note: string | null; files: SourcingReplyFile[]; quotes: SourcingQuote[] }
export interface Sourcing {
  /** The company's quotation currency (null when unset): the hand-entered price form starts on it. */ quoteCurrency?: string | null;
  stage: string; startedAt: string | null; deadline: string | null; /** The server would allow "Close and compare" now. */ canClose: boolean; /** The RFQ's lanes in order. */ lanes: SourcingLane[]; suggestions: SourcingSuggestion[]; requests: SourcingRequest[]; replies: SourcingReply[]; quotes: SourcingQuote[]; holding: Array<{ partner_id: string; name: string; sent_at: string | null }>;
}

/** The bell: a person's own alerts (GET /alerts). */
export interface AlertItem { id: string; kind: string; rfqId: string | null; text: string; createdAt: string; read: boolean }
export interface AlertList { items: AlertItem[]; unread: number; next: string | null }
