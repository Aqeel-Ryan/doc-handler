import type { Tx } from '@spot/db';
import type { Facts } from './enquiry-rules.ts';

/**
 * A customer's enquiry that arrived as a scan or a photo. The reader (packages/vision, injected: this package never calls a model for images) transcribes the pictures; the code checks what can be
 * checked without source text. Every value comes with the sentence the model transcribed for it (`evidence`, at most 300 characters). Nothing read from an image is trusted: the RFQ made from it carries
 * the fields below in rfq.image_read_fields and partner requests wait until a person confirms them.
 */
export const IMAGE_FIELDS = [
  'mode', 'origin', 'destination', 'container_type', 'container_count', 'trucks', 'pallets', 'goods', 'weight_kg', 'volume_cbm', 'incoterm', 'ready_date', 'needed_by',
  'dangerous_goods', 'reefer', 'consignee', 'shipper', 'notify', 'customer_name', 'reference',
] as const;
export type ImageField = (typeof IMAGE_FIELDS)[number];
/** The fields a person may change while confirming: the rest (the customer's name, its reference) are shown and confirmed as read. */
export const IMAGE_EDITABLE_FIELDS: readonly ImageField[] = IMAGE_FIELDS.filter((f) => f !== 'customer_name' && f !== 'reference');
export const IMAGE_EVIDENCE_MAX = 300;

export interface ImageReadField { name: ImageField; value: string | number | boolean; evidence: string; attachmentId: string | null; filename: string | null; /** Round 4.0: a second, independent reading of the image gave this figure otherwise (a flag only; the value is the first reading's). */ readings?: 'differ' }
export interface ImageFileStatus { id: string; filename: string; status: 'read' | 'not_read' | 'text'; reason: string | null }
export interface ImageEnquiryRead {
  /** The checked values as the same facts the text reader makes, so the same code builds the lane. */
  facts: Partial<Facts>;
  dangerousGoods: boolean; reefer: boolean;
  parties: Array<{ role: 'consignee' | 'shipper' | 'notify'; name: string }>;
  /** The sentences the model transcribed that hold the checked values, joined: the text the flags and the lane are read from. */
  evidenceText: string;
  fields: ImageReadField[];
  readFromImage: true;
  confidence: 'unsure';
}
export type ImageEnquiryResult =
  | { kind: 'read'; read: ImageEnquiryRead; files: ImageFileStatus[]; notes: string[] }
  | { kind: 'unreadable'; reason: string; files: ImageFileStatus[]; notes: string[] }
  | { kind: 'capped'; message: string; files: ImageFileStatus[]; notes: string[] }
  | { kind: 'none'; files: ImageFileStatus[]; notes: string[] };
export interface ImageEnquiryFile { id: string; filename: string; mime: string; bytes: Uint8Array }
/** Injected into the inbound intake and the API (vision supplies the real one, tests a fake). Counts against the company's daily image cap. */
export type ReadEnquiryImages = (tx: Tx, files: ImageEnquiryFile[], ctx: { today: Date }, o: { now: Date }) => Promise<ImageEnquiryResult>;
