// Writes the 4 synthetic corrected packing lists for MRS-4448 (EV2b) to fixtures/synthetic-v2/wa-corrections/, the
// folder run-corpus.ts may send to a model (D-08, D-33). Same bytes on every run.
//   pnpm exec tsx fixtures/agent-cases/whatsapp/make-pdfs.ts
// Recording their extraction (4 model calls) is in fixtures/agent-cases/whatsapp/README.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORRECTED, packingListPdf } from './pdf.ts';

export const PDF_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../synthetic-v2/wa-corrections');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(PDF_DIR, { recursive: true });
  for (const c of Object.values(CORRECTED)) {
    fs.writeFileSync(path.join(PDF_DIR, c.file), packingListPdf(c.spec));
    console.log(`wrote ${path.relative(process.cwd(), path.join(PDF_DIR, c.file))}`);
  }
}
