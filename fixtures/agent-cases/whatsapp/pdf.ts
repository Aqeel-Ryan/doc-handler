/**
 * A tiny PDF writer for the WhatsApp correction fixtures (EV2b): one A4 page, Helvetica and Helvetica-Bold, a real
 * text layer, no timestamps or ids, so the same input always gives the same bytes. The same bytes give the same text
 * layer, so the extraction recording for a document stays valid.
 */

export interface TextRun { x: number; y: number; text: string; size?: number; bold?: boolean }

/** PDF string literal: printable ASCII only, with ( ) \ escaped. */
function literal(s: string): string {
  if (/[^\x20-\x7e]/.test(s)) throw new Error(`pdf.ts writes ASCII only: ${JSON.stringify(s)}`);
  return `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;
}

/** One A4 page (595 x 842 pt, origin bottom left) with these text runs. */
export function pdfPage(runs: TextRun[]): Uint8Array {
  const content = runs.map((r) => `BT /${r.bold ? 'F2' : 'F1'} ${r.size ?? 10} Tf 1 0 0 1 ${r.x} ${r.y} Tm ${literal(r.text)} Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

// ───────────────────────── the corrected packing lists for MRS-4448 ─────────────────────────

/** What one packing list prints. Made-up parties, no person, no bank details. */
export interface PackingListSpec {
  documentNo: string; issueDate: string; consignee: string;
  packages: string; netKg: string; grossKg: string; volumeCbm: string;
}

/** The original as the correction cases seed it (correction-*.json, document "pl"). */
export const ORIGINAL: PackingListSpec = {
  documentNo: 'NSH-PL-4448', issueDate: '02 Nov 2026', consignee: 'DOHA SAMPLE TRADING W.L.L',
  packages: '1,200', netKg: '26,100.00', grossKg: '27,240.00', volumeCbm: '54.200',
};

/** The 4 corrected versions, by the correction case each one belongs to. */
export const CORRECTED: Record<string, { file: string; case: string; spec: PackingListSpec; changes: string[] }> = {
  'one-change': {
    file: 'pl-v2-one-change.pdf', case: 'correction-one-change',
    spec: { ...ORIGINAL, grossKg: '27,800.00' },
    changes: ['cargo.gross_weight_kg'],
  },
  'five-changes': {
    file: 'pl-v2-five-changes.pdf', case: 'correction-five-changes',
    spec: { ...ORIGINAL, grossKg: '27,800.00', netKg: '26,400.00', volumeCbm: '55.100', issueDate: '09 Nov 2026', documentNo: 'NSH-PL-4448-R1' },
    changes: ['cargo.gross_weight_kg', 'cargo.net_weight_kg', 'cargo.volume_cbm', 'dates.issue_date', 'refs.document_no'],
  },
  consignee: {
    file: 'pl-v2-consignee.pdf', case: 'correction-consignee',
    spec: { ...ORIGINAL, grossKg: '27,800.00', consignee: 'DOHA SAMPLE LOGISTICS W.L.L' },
    changes: ['cargo.gross_weight_kg', 'parties.consignee_name'],
  },
  'still-wrong': {
    file: 'pl-v2-still-wrong.pdf', case: 'correction-still-wrong',
    spec: { ...ORIGINAL, issueDate: '09 Nov 2026' },
    changes: ['dates.issue_date'],
  },
};

/** A plain one-page packing list, laid out like the synthetic corpus: title, parties, references, one goods line, totals. */
export function packingListPdf(p: PackingListSpec): Uint8Array {
  const runs: TextRun[] = [
    { x: 50, y: 790, text: 'PACKING LIST', size: 18, bold: true },
    { x: 50, y: 770, text: 'Corrected copy', size: 9 },
    { x: 50, y: 740, text: 'Exporter', bold: true },
    { x: 50, y: 726, text: 'NINGBO SAMPLE HARDWARE CO., LTD.' },
    { x: 50, y: 712, text: 'No. 1 Sample Road, Ningbo, China' },
    { x: 320, y: 740, text: 'Consignee', bold: true },
    { x: 320, y: 726, text: p.consignee },
    { x: 320, y: 712, text: 'P.O. Box 0000, Doha, Qatar' },
    { x: 50, y: 680, text: `Packing list no.: ${p.documentNo}` },
    { x: 50, y: 666, text: `Date: ${p.issueDate}` },
    { x: 320, y: 680, text: 'Shipment: MRS-4448' },
    { x: 320, y: 666, text: 'Port of discharge: Hamad, Qatar' },
    { x: 50, y: 630, text: 'Description', bold: true },
    { x: 250, y: 630, text: 'Packages', bold: true },
    { x: 320, y: 630, text: 'Net weight', bold: true },
    { x: 410, y: 630, text: 'Gross weight', bold: true },
    { x: 500, y: 630, text: 'Volume', bold: true },
    { x: 50, y: 614, text: 'HARDWARE FITTINGS (SAMPLE GOODS)' },
    { x: 250, y: 614, text: `${p.packages} CTNS` },
    { x: 320, y: 614, text: `${p.netKg} KGS` },
    { x: 410, y: 614, text: `${p.grossKg} KGS` },
    { x: 500, y: 614, text: `${p.volumeCbm} CBM` },
    { x: 50, y: 580, text: `Total packages: ${p.packages} CTNS` },
    { x: 50, y: 566, text: `Total net weight: ${p.netKg} KGS` },
    { x: 50, y: 552, text: `Total gross weight: ${p.grossKg} KGS` },
    { x: 50, y: 538, text: `Total volume: ${p.volumeCbm} CBM` },
    { x: 50, y: 500, text: 'Synthetic document for MARSA tests. Not a real shipment.', size: 8 },
  ];
  return pdfPage(runs);
}
