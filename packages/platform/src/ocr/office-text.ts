import zlib from 'node:zlib';

/**
 * The text of Word (.docx) and Excel (.xlsx) files, for the readers of partner mail: a forwarder's quotation often arrives as one of them. Both are zip files of XML, read here with
 * Node's own zlib (no library). Tables keep their shape: a row is a line, its cells separated by three spaces, the same as a PDF's layout, so the price and date patterns that read
 * a PDF read these too. Limits on every size keep a hostile file from using memory; anything unreadable gives ''.
 */
const MAX_ENTRY = 8 * 1024 * 1024;
const MAX_ENTRIES = 400;

/** The named files of a zip, by name. Only the ones asked for are inflated. */
export function unzipEntries(bytes: Uint8Array, want: (name: string) => boolean): Map<string, Buffer> {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Map<string, Buffer>();
  // The end-of-central-directory record is within the last 64 KB.
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_536); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) return out;
  const count = Math.min(buf.readUInt16LE(end + 10), MAX_ENTRIES);
  let p = buf.readUInt32LE(end + 16);
  for (let n = 0; n < count && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (!want(name) || usize > MAX_ENTRY || local + 30 > buf.length) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    try {
      const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY }) : null;
      if (data) out.set(name, data);
    } catch { /* a damaged entry is skipped */ }
  }
  return out;
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const strip = (xml: string) => decode(xml.replace(/<[^>]+>/g, ''));

/** A Word document as lines of text: paragraphs are lines, a table row is a line with its cells apart. */
export function docxToText(bytes: Uint8Array): string {
  const xml = unzipEntries(bytes, (n) => n === 'word/document.xml').get('word/document.xml')?.toString('utf8');
  if (!xml) return '';
  const lines = xml
    // Inside a table cell a paragraph break is only a space: the cell is one piece of a row.
    .replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, (tc) => tc.replace(/<\/w:p>/g, ' '))
    .replace(/<w:tab\/>/g, ' ').replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, '\uE001').replace(/<\/w:tr>/g, '\n').replace(/<\/w:p>/g, '\n')
    .replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g, (_, t) => `\uE002${t}\uE003`)
    .replace(/<[^>]+>/g, '');
  return decode(lines.replace(/\uE002/g, '').replace(/\uE003/g, ''))
    .split('\n').map((l) => l.split('\uE001').map((c) => c.trim()).filter(Boolean).join('   ')).filter((l) => l.trim()).join('\n');
}

/** An Excel workbook as lines: each sheet's rows, cells apart, empty cells left out. */
export function xlsxToText(bytes: Uint8Array): string {
  const files = unzipEntries(bytes, (n) => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => strip(m[1]!));
  const out: string[] = [];
  for (const name of [...files.keys()].filter((n) => n.startsWith('xl/worksheets/')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).slice(0, 5)) {
    for (const row of files.get(name)!.toString('utf8').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const inner = c[2] ?? '';
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        const text = /t="s"/.test(c[1]!) ? shared[Number(v)] ?? '' : /t="inlineStr"/.test(c[1]!) ? strip(inner) : decode(v ?? '');
        if (text.trim()) cells.push(text.trim());
      }
      if (cells.length) out.push(cells.join('   '));
    }
  }
  return out.join('\n');
}
