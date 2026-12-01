import { z } from 'zod';
import { DocType } from '@marsa/kernel';

/** Request bodies. One zod definition drives validation and the OpenAPI document. */
const Country = z.string().regex(/^[A-Z]{2}$/, 'two-letter ISO country code');
/** Every field the shipment record has, all optional except the reference. */
export const CreateShipment = z.object({
  reference: z.string().trim().min(1).max(64),
  direction: z.enum(['import', 'export', 'transit']).nullable().optional(),
  mode: z.enum(['LCL', 'FCL']).nullable().optional(),
  origin_country: Country.nullable().optional(),
  destination_country: Country.nullable().optional(),
  booking_no: z.string().trim().max(64).nullable().optional(),
  bl_no: z.string().trim().max(64).nullable().optional(),
  is_free_zone: z.boolean().optional(),
  is_retrospective: z.boolean().optional(),
}).strict();

export const UpdateShipment = z.object({
  reference: z.string().trim().min(1).max(64).optional(),
  direction: z.enum(['import', 'export', 'transit']).nullable().optional(),
  mode: z.enum(['LCL', 'FCL']).nullable().optional(),
  origin_country: Country.nullable().optional(),
  destination_country: Country.nullable().optional(),
  booking_no: z.string().trim().max(64).nullable().optional(),
  bl_no: z.string().trim().max(64).nullable().optional(),
  is_free_zone: z.boolean().optional(),
  is_retrospective: z.boolean().optional(),
}).strict();
export const ArchiveShipment = z.object({ archived: z.boolean() }).strict();
export const FindingComment = z.object({ text: z.string().trim().min(1).max(2000) }).strict();

export const ToleranceOverride = z.object({
  type: z.enum(['absolute', 'relative']),
  value: z.number().min(0),
}).strict();
/** The caller types back how many shipments the preview listed, so a stale screen cannot purge more. */
export const PurgeAll = z.object({ expected_count: z.number().int().min(1) }).strict();

export const UploadFields = z.object({
  doc_type: DocType.optional(),
  confirm_large_document: z.enum(['true', 'false']).optional(),
}).strict();

export const ReviewSubmission = z.object({
  decisions: z.array(z.object({ path: z.string(), value: z.string().nullable().optional(), wrong: z.boolean().optional(), removeItem: z.boolean().optional() }).strict()).min(1),
}).strict();

export const SetType = z.object({ doc_type: DocType }).strict();

export const FindingStateChange = z.object({
  state: z.enum(['accepted', 'waived', 'false_positive', 'open']),
  note: z.string().max(2000).optional(),
}).strict();

export const DraftApprove = z.object({ text: z.string().min(1).max(4000) }).strict();

export const TaskComplete = z.object({ note: z.string().max(2000).optional() }).strict();

/** Purge retention in days. 1825 = 5 years (default); 365 = the old default. */
export const Retention = z.object({ days: z.number().int().min(1).max(36500), confirm_shorter: z.boolean().optional() }).strict();

export const ExtractionV2 = z.object({ enabled: z.boolean() }).strict();
export const AgentPrototype = z.object({ enabled: z.boolean() }).strict();
/** A message typed or tapped in the development WhatsApp simulator. */
export const SimInbound = z.discriminatedUnion('type', [
  z.object({ type: z.literal('button'), id: z.string().min(1).max(256), title: z.string().max(40) }).strict(),
  z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(1000) }).strict(),
]);
export const ChooseOption = z.object({
  option: z.string().min(1).max(40),
  via: z.enum(['web']), // a chat answers through /sim/whatsapp/inbound or the WhatsApp webhook
  content_hash: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
}).strict();
export const PairingAnswers = z.object({ answers: z.array(z.object({ invoice_line: z.number().int().min(0), packing_line: z.number().int().min(0).nullable() }).strict()).min(1).max(200) }).strict();
export const ReplacementDecisionBody = z.object({ decision: z.enum(['replace', 'keep_both', 'not_related']) }).strict();
export const FindingHandling = z.object({ handling: z.enum(['ask', 'internal', 'accept']), note: z.string().max(2000).nullable().optional() }).strict();
export const ShipmentContactBody = z.object({ name: z.string().max(200).nullable().optional(), email: z.string().max(200) }).strict();
export const ExpectedDocument = z.object({ doc_type: DocType }).strict();
const When = z.string().datetime({ offset: true }).nullable().optional();
export const TrackingSettings = z.object({ enabled: z.boolean().optional(), alert_hours: z.number().int().min(1).max(720).optional(), dwell_hours: z.number().int().min(1).max(2160).optional() }).strict();
export const LegBody = z.object({
  vessel: z.string().max(100).nullable().optional(), imo: z.string().max(20).nullable().optional(), mmsi: z.string().regex(/^\d{9}$/, 'An MMSI is 9 digits.').nullable().optional(), voyage: z.string().max(40).nullable().optional(),
  load_port: z.string().max(100).nullable().optional(), discharge_port: z.string().max(100).nullable().optional(),
  scheduled_departure: When, latest_departure: When, scheduled_arrival: When, latest_arrival: When,
  mode: z.enum(['sea', 'air', 'road', 'rail']).optional(), kind: z.enum(['pre_carriage', 'main', 'feeder', 'on_carriage']).nullable().optional(), carrier: z.string().max(100).nullable().optional(),
  actual_departure: When, actual_arrival: When,
}).strict();
export const LegContainerBody = z.object({
  vessel: z.string().max(100).nullable().optional(), imo: z.string().max(20).nullable().optional(), voyage: z.string().max(40).nullable().optional(), carrier: z.string().max(100).nullable().optional(),
  scheduled_departure: When, latest_departure: When, actual_departure: When, scheduled_arrival: When, latest_arrival: When, actual_arrival: When,
}).strict();
