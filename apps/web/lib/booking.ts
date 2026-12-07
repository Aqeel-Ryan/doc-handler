import { uiText } from './tr';

/** What GET /rfqs/:id/booking sends (packages/outcome/src/service/booking.ts, bookingState). */
export type LegState = 'asking' | 'protection_drafted' | 'protection_sent' | 'reply_in' | 'skip_pending' | 'ready' | 'confirmed' | 'protection_declined' | 'booking_declined' | 'cancelled';
export interface BookingLeg {
  id: string; partnerId: string; partner: string; hasAddress: boolean; lane: string | null; state: LegState; cases: string[];
  protection: { answer: 'yes' | 'no' | null; skipReason: string | null; document: { version: number; filename: string } | null; messageId: string | null; messageStatus: string | null; declined: string | null; approval: { id: string | null; status: string | null; manager: string | null; reason: string | null } };
  replies: Array<{ id: string; purpose: string; receivedAt: string; body: string; files: Array<{ id: string; filename: string; status: string }> }>;
  replyRead: boolean;
  confirmation: { messageId: string | null; messageStatus: string | null; confirmedAt: string | null; how: string | null; declined: string | null };
  details: { bookingNumber: string | null; vesselVoyage: string | null; sailingDate: string | null; cutoffNote: string | null };
  warnings: Array<{ code: string; text: string }>;
  documentReplaced: boolean;
}
export interface BookingData {
  rfqStatus: string; assigneeId: string | null; protectionOn: boolean; document: { id: string; version: number; filename: string } | null;
  legs: BookingLeg[]; parties: Array<{ role: string; name: string; country: string | null; address: string | null; source: 'mail' | 'person' }>; partiesConfirmed: boolean; missing: string[];
  bookingConfirmedAt: string | null; passedOnAt: string | null; handoverMoment: string | null; allConfirmed: boolean; anyConfirmed: boolean; manager: string | null; detail: 'with_contact' | 'name_only'; canEdit: boolean;
  /** The hand-over mails made so far (decision 66): the newest of each document that is not cancelled. */
  handoverMails: HandoverMailRow[];
}
export interface HandoverMailRow { kind: 'operations' | 'accounts'; messageId: string; status: string; to: string[]; sentAt: string | null }
/** The reasons a coordinator may give for skipping the document, and a partner for declining it or the booking (the same codes as packages/db/src/code-lists.ts). */
export const SKIP_REASONS = [
  { code: 'partner_known_in_practice', label: uiText('We know this partner well') }, { code: 'customer_requested', label: uiText('The customer asked for this partner') },
  { code: 'urgent', label: uiText('The shipment is urgent') }, { code: 'other', label: uiText('Another reason') },
];
export const PROTECTION_DECLINE_REASONS = [
  { code: 'terms_not_accepted', label: uiText('The partner does not accept the terms') }, { code: 'not_authorised', label: uiText('The person who answered cannot sign') },
  { code: 'no_reply_given', label: uiText('No reply was given') }, { code: 'other', label: uiText('Another reason') },
];
export const BOOKING_DECLINE_REASONS = [
  { code: 'no_capacity', label: uiText('No space or capacity') }, { code: 'route_not_served', label: uiText('Does not serve this route') },
  { code: 'cargo_not_accepted', label: uiText('Does not take this cargo') }, { code: 'no_reason_given', label: uiText('No reason given') }, { code: 'other', label: uiText('Another reason') },
];
export const LEG_STATE_WORDS: Record<LegState, string> = {
  asking: uiText('Needs your answer'), protection_drafted: uiText('Document ready to send'), protection_sent: uiText('Waiting for the partner'), reply_in: uiText('Partner replied'), skip_pending: uiText('Waiting for approval'),
  ready: uiText('Ready to book'), confirmed: uiText('Booking confirmed'), protection_declined: uiText('Partner declined the document'), booking_declined: uiText('Partner declined the booking'), cancelled: uiText('Cancelled'),
};
