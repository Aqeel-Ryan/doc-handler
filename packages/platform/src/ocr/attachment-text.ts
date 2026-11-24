import type { LayoutDoc, OcrProvider } from '@marsa/kernel';
import { docxToText, xlsxToText } from './office-text.ts';

/**
 * The plain text of mail attachments (a partner's rate sheet or quotation as PDF, Word, Excel, CSV or a photo), for the Sales readers. PDFs use the
 * text layer, photos go through the configured image OCR, CSV and text are decoded. Lines are kept (a rate table is read row by
 * row). Anything unreadable is skipped, never an error: a mail with a bad attachment is still read from its body.
 */
export interface AttachmentLike { filename: string; mimeType: string; bytes: Uint8Array; inline?: boolean }

const MAX_FILES = 3;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_CHARS = 20_000;

/** Page text with the line structure the extractor found, one line per row, columns separated by spaces. */
export function layoutToText(layout: LayoutDoc): string {
  const out: string[] = [];
  for (const pg of layout.pages) {
    const byLine = new Map<number, string[]>();
    for (const b of pg.blocks) (byLine.get(b.line) ?? byLine.set(b.line, []).get(b.line)!).push(b.text);
    for (const [, texts] of [...byLine.entries()].sort((a, b) => a[0] - b[0])) out.push(texts.join('   '));
  }
  return out.join('\n');
}

export async function attachmentsToText(ocr: OcrProvider, attachments: AttachmentLike[]): Promise<string> {
  const parts: string[] = [];
  let used = 0;
  for (const a of attachments) {
    if (used >= MAX_FILES || a.inline || a.bytes.length > MAX_BYTES || a.bytes.length < 200) continue;
    const name = a.filename.toLowerCase();
    try {
      let text = '';
      if (/\.(csv|tsv|txt)$/.test(name) || a.mimeType === 'text/csv' || a.mimeType === 'text/plain') text = new TextDecoder().decode(a.bytes);
      else if (/\.docx$/.test(name) || a.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') text = docxToText(a.bytes);
      else if (/\.xlsx$/.test(name) || a.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') text = xlsxToText(a.bytes);
      else if (a.mimeType === 'application/pdf' || name.endsWith('.pdf') || /^image\/(png|jpeg|tiff)$/.test(a.mimeType)) {
        text = layoutToText(await ocr.extract(a.bytes, a.mimeType === 'application/octet-stream' && name.endsWith('.pdf') ? 'application/pdf' : a.mimeType, { languages: ['en'] }));
      } else continue;
      used++;
      if (text.trim()) parts.push(`[${a.filename}]\n${text.trim()}`);
    } catch {
      /* an unreadable attachment is skipped */
    }
  }
  return parts.join('\n\n').slice(0, MAX_CHARS);
}
