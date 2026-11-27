import { z } from 'zod';

/**
 * The one shape of the evidence of a problem (a `finding`): the list of document fields it rests on. Every module that writes a problem builds it with `evidenceItem` and checks it
 * with `parseEvidence`; the database refuses any other shape (migration 0117), so a module that writes something else fails its tests.
 */
export const EvidenceItemSchema = z.object({
  role: z.enum(['subject', 'agreeing', 'reference']),
  /** the extracted field this is, or '' when the evidence is a document as a whole */
  fieldId: z.string(),
  documentId: z.string(),
  docType: z.string(),
  path: z.string(),
  raw: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  page: z.number().int().nullable(),
  bbox: z.unknown().nullable(),
}).strict();
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;
export const EvidenceSchema = z.array(EvidenceItemSchema);

export function evidenceItem(i: Pick<EvidenceItem, 'documentId' | 'docType'> & Partial<EvidenceItem>): EvidenceItem {
  return { role: 'subject', fieldId: '', path: '', raw: null, confidence: 1, page: null, bbox: null, ...i };
}
/** Throws (with where it is wrong) unless the evidence has the shared shape. */
export function parseEvidence(x: unknown): EvidenceItem[] {
  const r = EvidenceSchema.safeParse(x);
  if (!r.success) throw new Error(`Problem evidence is not in the shared shape: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'evidence'}: ${i.message}`).join('; ')}`);
  return r.data;
}
