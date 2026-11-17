import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The row's helpers sit behind the app's @/ alias, which vitest doesn't resolve: the client is never called while
// rendering, and format is the real module.
vi.mock('@/lib/client', () => ({ apiFetch: vi.fn(), errorText: vi.fn() }));
vi.mock('@/lib/format', async () => await import('../lib/format'));
import { UnfiledRow } from '../components/features/account/UnfiledFiles';
import {
  displayName, filedText, isSpreadsheet, SHEET_EXT, SHEET_MIME, sizeLabel, SPREADSHEET_NOTE, typeLabel, type UnfiledFile,
} from '../components/features/account/unfiled-view';

// Unfiled WhatsApp files (/mail/unfiled): what the page shows and sends, without a browser.
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(web, '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

const file = (over: Partial<UnfiledFile> = {}): UnfiledFile => ({
  id: '00000000-0000-4000-8000-0000000000f1', filename: 'PL-4448.pdf', mime_type: 'application/pdf', size_bytes: 245_760,
  caption: 'packing list', received_at: '2026-11-16T07:04:00Z', ...over,
});
const shipments = [{ id: '00000000-0000-4000-8000-0000000000a1', reference: 'MRS-4448' }, { id: '00000000-0000-4000-8000-0000000000a2', reference: 'MRS-4468' }];

describe('which files are spreadsheets: the same rule as the chat', () => {
  it('the same endings and types as fileKind in packages/agent/src/intake.ts', () => {
    const src = read('packages/agent/src/intake.ts');
    const ext = /const SHEET_EXT = new Set\(\[([^\]]*)\]\)/.exec(src)?.[1] ?? '';
    const mime = /const SHEET_MIME: Record<string, string> = \{([\s\S]*?)\};/.exec(src)?.[1] ?? '';
    expect([...ext.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual([...SHEET_EXT].sort());
    expect([...mime.matchAll(/'([^']+)':/g)].map((m) => m[1]).sort()).toEqual([...SHEET_MIME].sort());
  });

  it('the ending decides; with no ending or .bin, the type', () => {
    expect(isSpreadsheet({ filename: 'rates.xlsx', mime_type: null })).toBe(true);
    expect(isSpreadsheet({ filename: 'RATES.CSV', mime_type: 'application/octet-stream' })).toBe(true);
    expect(isSpreadsheet({ filename: null, mime_type: 'application/vnd.ms-excel' })).toBe(true);
    expect(isSpreadsheet({ filename: 'export.bin', mime_type: 'text/csv; charset=utf-8' })).toBe(true);
    expect(isSpreadsheet({ filename: 'PL-4448.pdf', mime_type: 'text/csv' })).toBe(false);
    expect(isSpreadsheet({ filename: 'notes.txt', mime_type: 'text/csv' })).toBe(false);
    expect(isSpreadsheet({ filename: 'PL-4448.pdf', mime_type: 'application/pdf' })).toBe(false);
  });
});

describe('labels', () => {
  it('size, type and name in plain words', () => {
    expect(sizeLabel(245_760)).toBe('240 KB');
    expect(sizeLabel(300)).toBe('1 KB');
    expect(sizeLabel(3 * 1024 * 1024 + 200_000)).toBe('3.2 MB');
    expect(sizeLabel(null)).toBeNull();
    expect(typeLabel(file())).toBe('PDF');
    expect(typeLabel(file({ filename: 'IMG_0412.jpg', mime_type: 'image/jpeg' }))).toBe('Photo');
    expect(typeLabel(file({ filename: 'rates.xlsx', mime_type: null }))).toBe('Spreadsheet');
    expect(typeLabel(file({ filename: 'notes.docx', mime_type: null }))).toBe('File');
    expect(displayName(file({ filename: '  ' }))).toBe('Untitled file');
    expect(filedText('MRS-4448')).toBe('Filed on MRS-4448.');
  });
});

describe('a row', () => {
  it("shows the file and offers the person's shipments with a File button", () => {
    const html = renderToStaticMarkup(createElement(UnfiledRow, { f: file(), shipments, tz: 'Asia/Qatar' }));
    expect(html).toContain('<b>PL-4448.pdf</b>');
    expect(html).toContain('“packing list”');
    expect(html).toContain('PDF · 240 KB · received 16 Nov 2026, 10:04');
    expect(html).toContain('<option value="00000000-0000-4000-8000-0000000000a1">MRS-4448</option>');
    expect(html).toMatch(/<button type="button" class="button" disabled="">File<\/button>/); // until a shipment is chosen
    expect(html).toContain('<label class="visually-hidden" for="file-00000000-0000-4000-8000-0000000000f1">Shipment for PL-4448.pdf</label>');
  });

  it('a spreadsheet says it is stored, and has no File button or picker', () => {
    const html = renderToStaticMarkup(createElement(UnfiledRow, { f: file({ filename: 'rates.xlsx', mime_type: null, caption: null }), shipments, tz: 'Asia/Qatar' }));
    expect(html).toContain(SPREADSHEET_NOTE.replace("'", '&#x27;'));
    expect(html).not.toContain('>File<');
    expect(html).not.toContain('<select');
  });

  it('files through the CH5 route and shows the API message as is', () => {
    const src = fs.readFileSync(path.join(web, 'components/features/account/UnfiledFiles.tsx'), 'utf8');
    expect(src).toContain('apiFetch(`/whatsapp/unfiled/${f.id}/file`');
    expect(src).toContain('JSON.stringify({ shipment_id: ship.id })');
    expect(src).toContain('setErr(await errorText(r))');
  });
});

describe('the page', () => {
  it('lives at /mail/unfiled (the chat links there) and reads the CH5 list and the visible shipments', () => {
    const src = fs.readFileSync(path.join(web, 'app/(app)/mail/unfiled/page.tsx'), 'utf8');
    expect(src).toContain("api<{ files: UnfiledFile[] }>('/whatsapp/unfiled')");
    expect(src).toContain("api<Array<{ id: string; reference: string }>>('/shipments')");
  });

  it('is linked from the Account page and from Unmatched mail', () => {
    expect(fs.readFileSync(path.join(web, 'app/(app)/account/page.tsx'), 'utf8')).toContain('href="/mail/unfiled"');
    expect(fs.readFileSync(path.join(web, 'app/(app)/mail/unmatched/page.tsx'), 'utf8')).toContain('href="/mail/unfiled"');
  });
});
