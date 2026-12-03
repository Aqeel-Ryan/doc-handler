import { unzipEntries } from './zip.ts';

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const strip = (xml: string) => decode(xml.replace(/<[^>]+>/g, ''));

/** A Word document as lines: paragraphs are lines, a table row is a line with cells apart (three spaces). Throws ZipRefused on a bad archive. */
export function docxToText(bytes: Uint8Array): string {
  const xml = unzipEntries(bytes, (n) => n === 'word/document.xml').get('word/document.xml')?.toString('utf8');
  if (!xml) return '';
  const lines = xml
    .replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, (tc) => tc.replace(/<\/w:p>/g, ' '))
    .replace(/<w:tab\/>/g, ' ').replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, '').replace(/<\/w:tr>/g, '\n').replace(/<\/w:p>/g, '\n')
    .replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g, (_, t) => `${t}`)
    .replace(/<[^>]+>/g, '');
  return decode(lines.replace(//g, '').replace(//g, ''))
    .split('\n').map((l) => l.split('').map((c) => c.trim()).filter(Boolean).join('   ')).filter((l) => l.trim()).join('\n');
}

/** An Excel workbook as lines: the first 5 sheets, rows with cells apart, empty cells left out. Stops once `maxChars` is reached. */
export function xlsxToText(bytes: Uint8Array, maxChars: number): string {
  const files = unzipEntries(bytes, (n) => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => strip(m[1]!));
  const out: string[] = [];
  let size = 0;
  const sheets = [...files.keys()].filter((n) => n.startsWith('xl/worksheets/')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).slice(0, 5);
  for (const name of sheets) {
    for (const row of files.get(name)!.toString('utf8').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const inner = c[2] ?? '';
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        const text = /t="s"/.test(c[1]!) ? shared[Number(v)] ?? '' : /t="inlineStr"/.test(c[1]!) ? strip(inner) : decode(v ?? '');
        if (text.trim()) cells.push(text.trim());
      }
      if (cells.length) {
        const line = cells.join('   ');
        out.push(line);
        size += line.length + 1;
        if (size > maxChars) return out.join('\n');
      }
    }
  }
  return out.join('\n');
}
