import { uiText } from '@/lib/tr';
import { DOC_LABEL } from './format';
import type { ReviewItemData } from './types';

/**
 * Wording for review items (docs/reference/WORDING.md): say which document, what is open, where, and what to do.
 * Describe the document, never the software's certainty or ability. Only stored facts are used: a page
 * number appears only when one was recorded.
 */

/** "Final B/L BL-123456", "Commercial invoice", or "Document" when the type is not identified. */
export function docName(i: Pick<ReviewItemData, 'doc_type' | 'doc_family' | 'document_no'> & { tasks?: ReviewItemData['tasks'] }): string {
  // While the type is waiting to be set, the stored type is only the closest match: the document is just "Document".
  if (i.tasks?.some((t) => t.kind === 'classification_triage')) return 'Document';
  const base = i.doc_type ? DOC_LABEL[i.doc_type] ?? i.doc_type : i.doc_family === 'bill_of_lading' ? 'Bill of lading' : 'Document';
  return i.document_no ? `${base} ${i.document_no}` : base;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "page 1" / "pages 1, 2" / "" (nothing recorded). */
export function pagesText(pages: Array<number | null>): string {
  const p = [...new Set(pages.filter((x): x is number => x != null))].sort((a, b) => a - b);
  return p.length === 0 ? '' : p.length === 1 ? `page ${p[0]}` : `pages ${p.join(', ')}`;
}

/** "Consignee, Gross weight, Port of discharge" (up to four, then "and 2 more"). */
export function nameList(labels: string[]): string {
  const u = [...new Set(labels)];
  return u.length <= 4 ? u.join(', ') : `${u.slice(0, 4).join(', ')} and ${u.length - 4} more`;
}

export interface ItemWords { title: string; detail: string; kind: 'type' | 'subtype' | 'conflict' | 'pairing' | 'values' | 'enter' | 'check' }

export function itemWords(i: ReviewItemData): ItemWords {
  const name = docName(i);
  const kinds = new Set(i.tasks.map((t) => t.kind));
  if (kinds.has('classification_triage')) {
    const guess = i.closest ? DOC_LABEL[i.closest] : null;
    return { kind: 'type', title: 'Document type not identified', detail: `Select the type to continue.${guess ? ` Closest match: ${guess}.` : ''}` };
  }
  if (kinds.has('subtype_choice')) return { kind: 'subtype', title: `Choose draft or final for ${name}`, detail: 'Select the version to continue.' };
  if (kinds.has('match_conflict')) {
    const t = i.tasks.find((x) => x.kind === 'match_conflict');
    const issues = (t?.reason.issues ?? []).map((x) => x.detail).join('; ');
    return { kind: 'conflict', title: `Check which shipment ${name} belongs to`, detail: issues || 'Its details differ from this shipment.' };
  }
  if (kinds.has('pairing') && !i.values.length) return { kind: 'pairing', title: `Match the lines on ${name}`, detail: 'Which packing list line matches an invoice line?' };
  if (i.values.length) {
    const pages = pagesText(i.values.map((v) => v.page));
    return { kind: 'values', title: `Confirm ${plural(i.values.length, 'value')} on ${name}`, detail: [nameList(i.values.map((v) => v.label)), pages].filter(Boolean).join(' · ') };
  }
  if (i.to_enter.length) return { kind: 'enter', title: `Enter values from ${name}`, detail: nameList(i.to_enter.map((v) => v.label)) };
  const msg = i.tasks.find((t) => t.kind === 'manual_verification')?.reason.message;
  return { kind: 'check', title: `Check ${name}`, detail: msg ?? 'Open it to see what is unresolved.' };
}

/**
 * The name of the page a review's Back returns to (where the review started). Only the destination: the
 * arrow already says "back". `shipment` is the shipment of the document on screen, named by its reference.
 */
export function backLabel(from: string | null | undefined, shipment?: { id: string; reference: string | null | undefined }): string {
  const path = (from ?? '').split(/[?#]/)[0]!;
  if (!from || path.startsWith('/review')) return 'Review';
  if (path === '/today') return 'Today';
  if (path === '/shipments') return 'All shipments';
  if (path.startsWith('/shipments/')) return shipment?.reference && path === `/shipments/${shipment.id}` ? shipment.reference : 'the shipment';
  return 'Back';
}

/** A path only on this site; anything else becomes the fallback (no open redirects through ?from=). */
export function safeFrom(from: string | null | undefined, fallback = '/review'): string {
  return from && /^\/(?!\/)[\w\-./?=&%#,]*$/.test(from) ? from : fallback;
}

/** A tariff code as it is written: 690890000000 -> 6908.90.00.0000 (any length of 8 digits or more). Anything shorter is left as it is. */
export const formatHs = (code: string | null | undefined): string => {
  const d = String(code ?? '').replace(/\D/g, '');
  return d.length >= 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6, 8)}${d.length > 8 ? `.${d.slice(8)}` : ''}` : String(code ?? '');
};

/** Old binary Word and Excel files (.doc, .xls): MARSA reads .docx, .xlsx, PDF, CSV and photos, not these. */
export const legacyOfficeFiles = (names: string[] | null | undefined): string[] => (names ?? []).filter((n) => /\.(doc|xls|ppt)$/i.test(n.trim()));

/** A certainty score as a word a person understands (never the number): the same cut-offs everywhere. */
export const certaintyWord = (c: number): string => (c >= 0.9 ? uiText('High') : c >= 0.7 ? uiText('Medium') : uiText('Low'));
