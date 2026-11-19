import type { LayoutDoc } from '@marsa/kernel';
import type { Tx } from '@marsa/db';

/**
 * Evidence for a read value: the text printed around it. The cited blocks' text, with the line before (often the label: "Gross weight") and
 * the line after for context, from the same page, in reading order. Kept short. Page and box are stored beside it.
 */
export const SNIPPET_MAX = 400;

export function snippetFor(layout: LayoutDoc, blockIds: readonly string[]): string | null {
  if (!blockIds.length) return null;
  const want = new Set(blockIds);
  const lines: string[] = [];
  for (const page of layout.pages) {
    const ordered = [...page.blocks].sort((a, b) => a.line - b.line);
    const cited = ordered.map((b, i) => (want.has(b.id) ? i : -1)).filter((i) => i >= 0);
    if (!cited.length) continue;
    const from = Math.max(0, cited[0]! - 1), to = Math.min(ordered.length - 1, cited[cited.length - 1]! + 1);
    for (let i = from; i <= to; i++) {
      const t = ordered[i]!.text.replace(/\s+/g, ' ').trim();
      if (t) lines.push(want.has(ordered[i]!.id) ? t : `(${t})`);
    }
    break; // a value is read from one page
  }
  const s = lines.join(' ⏎ ');
  return s ? (s.length > SNIPPET_MAX ? `${s.slice(0, SNIPPET_MAX - 1)}…` : s) : null;
}

export interface Example { read_value: string | null; correct_value: string; outcome: 'corrected' | 'confirmed'; snippet: string | null; created_at: Date }

/**
 * This company's own earlier corrections for a field of a document type, newest first: examples to show the reader next time. Row-level security
 * limits it to the company in the transaction, so another company's corrections can never come back.
 */
export async function examplesFor(tx: Tx, docType: string, path: string, limit = 5): Promise<Example[]> {
  return (await tx.query(
    `SELECT read_value, correct_value, outcome, snippet, created_at FROM extraction_example
     WHERE doc_type = $1 AND path = $2 AND outcome = 'corrected' ORDER BY created_at DESC LIMIT $3`, [docType, path, limit])).rows as Example[];
}

/** Records one confirmation or correction. A confirmation is only worth keeping when something was read (it shows what a right read looks like). */
export async function recordExample(tx: Tx, e: { versionId: string; docType: string; path: string; read: string | null; correct: string; snippet: string | null; page: number | null; bbox: unknown; by: string }): Promise<void> {
  const outcome = e.read !== null && e.read.trim() === e.correct.trim() ? 'confirmed' : 'corrected';
  await tx.query(
    `INSERT INTO extraction_example (tenant_id, document_version_id, doc_type, path, read_value, correct_value, outcome, snippet, page, bbox, created_by)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [e.versionId, e.docType, e.path, e.read, e.correct.slice(0, 500), outcome, e.snippet, e.page, e.bbox ? JSON.stringify(e.bbox) : null, e.by]);
}
