/**
 * Unfiled WhatsApp files (/mail/unfiled): the pure parts, unit-tested in test/unfiled.unit.test.ts.
 * A file the person forwarded to the chat and chose "File it later on the web" for, as GET whatsapp/unfiled
 * returns it (packages/channels unfiledView): names and types only, never an object key.
 */
export interface UnfiledFile { id: string; filename: string | null; mime_type: string | null; size_bytes: number | null; caption: string | null; received_at: string }

/**
 * Spreadsheets are stored but not read anywhere yet, so they can't be filed. The same rule as fileKind in
 * packages/agent/src/intake.ts (the test compares the lists): the ending decides; with no ending (or .bin), the type.
 */
export const SHEET_EXT = ['.xlsx', '.xls', '.xlsm', '.csv', '.ods'] as const;
export const SHEET_MIME = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
  'application/vnd.ms-excel.sheet.macroenabled.12', 'text/csv', 'application/vnd.oasis.opendocument.spreadsheet',
] as const;

const extOf = (name: string | null) => (name && /\.[a-z0-9]{1,5}$/i.exec(name)?.[0]?.toLowerCase()) || null;

export function isSpreadsheet(f: Pick<UnfiledFile, 'filename' | 'mime_type'>): boolean {
  const ext = extOf(f.filename);
  if (ext && (SHEET_EXT as readonly string[]).includes(ext)) return true;
  if (ext && ext !== '.bin') return false;
  const mime = f.mime_type?.toLowerCase().split(';')[0]?.trim() ?? null;
  return !!mime && (SHEET_MIME as readonly string[]).includes(mime);
}

export const SPREADSHEET_NOTE = "Stored. Spreadsheets aren't read yet.";

/** "1.2 MB", "340 KB", or nothing when the size is unknown. */
export function sizeLabel(n: number | null): string | null {
  if (n === null || !Number.isFinite(n) || n < 0) return null;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** What kind of file it is, in plain words. */
export function typeLabel(f: Pick<UnfiledFile, 'filename' | 'mime_type'>): string {
  if (isSpreadsheet(f)) return 'Spreadsheet';
  const mime = f.mime_type?.toLowerCase() ?? '';
  const ext = extOf(f.filename);
  if (mime === 'application/pdf' || ext === '.pdf') return 'PDF';
  if (mime.startsWith('image/') || (ext && ['.png', '.jpg', '.jpeg', '.tif', '.tiff'].includes(ext))) return 'Photo';
  return 'File';
}

export const displayName = (f: Pick<UnfiledFile, 'filename'>) => f.filename?.trim() || 'Untitled file';

/** The row's line once it is filed. */
export const filedText = (reference: string) => `Filed on ${reference}.`;
