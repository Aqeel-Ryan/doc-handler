/** What the Review screen can show of a stored file, and what to say when it cannot. */
export type PreviewKind = 'pdf' | 'image' | 'unsupported';

const BROWSER_IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function previewKind(mime: string | null | undefined, filename?: string | null): PreviewKind {
  const m = (mime ?? '').toLowerCase();
  if (m === 'application/pdf') return 'pdf';
  if (BROWSER_IMAGES.has(m)) return 'image';
  if (!m) {
    const ext = /\.([a-z0-9]+)$/i.exec(filename ?? '')?.[1]?.toLowerCase();
    if (ext === 'pdf') return 'pdf';
    if (ext && ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return 'image';
    if (!ext) return 'pdf'; // nothing to go on: try it as a PDF, as before
  }
  return 'unsupported';
}

/** Plain words for why a preview is not shown. `name` is the pdf.js exception name or an HTTP status such as "404". */
export function previewProblem(kind: PreviewKind, name: string | null | undefined, message?: string | null, mime?: string | null): string {
  if (kind === 'unsupported') {
    const t = (mime ?? '').split('/')[1]?.toUpperCase();
    return `${t ? `${t} files` : 'This kind of file'} cannot be shown in the browser.`;
  }
  const n = `${name ?? ''} ${message ?? ''}`;
  if (/MissingPDF|404|not ?found|Missing PDF/i.test(n)) return 'The stored file for this document could not be found, so there is nothing to show.';
  if (/InvalidPDF|Invalid PDF|FormatError/i.test(n)) return 'This file is not a valid PDF, or it is damaged.';
  if (/Password/i.test(n)) return 'This PDF is password protected, so it cannot be shown here.';
  if (/401|403|Unexpected/i.test(n)) return 'You may not open this file, or your session ended. Sign in again, then try again.';
  if (kind === 'image') return 'The image could not be loaded.';
  return 'The preview could not be drawn.';
}
