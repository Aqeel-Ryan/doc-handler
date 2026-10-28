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
  decisions: z.array(z.object({ path: z.string(), value: z.string().nullable().optional() }).strict()).min(1),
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
