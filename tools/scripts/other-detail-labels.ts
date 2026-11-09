// Which "other details" keep turning up, per document type: the evidence for promoting one to a catalogue field.
//   pnpm details:labels                      every document type, labels seen on at least 2 documents
//   pnpm details:labels --type quotation     one type
//   pnpm details:labels --min 1              every label, even ones seen once
//   pnpm details:labels --tenant <uuid>      another tenant (default: the dev tenant)
// Read-only. Counts the newest version of each document. A label printed on most documents of a type is a field
// the catalogue is missing: add it to DOC_FIELDS / the catalogue (packages/kernel) and bump the schema version.
import { createPool, withTenant } from '@marsa/db';
import { DOC_TYPE_LABEL, type DocType } from '@marsa/kernel';
import { loadEnv } from '../../packages/db/src/env.ts';
import { DEV_TENANT_ID } from './seed.ts';

loadEnv();
const args = process.argv.slice(2);
const arg = (k: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : undefined);
const tenantId = arg('tenant') ?? DEV_TENANT_ID;
const onlyType = arg('type') ?? null;
const min = Number(arg('min') ?? 2);
/** Share of a type's documents at which a label is worth a field. */
const CANDIDATE_SHARE = 0.5;

const db = createPool();
const { totals, labels } = await withTenant(db, tenantId, async (tx) => {
  const latest = `SELECT DISTINCT ON (v.document_id) v.document_id, v.other_details, d.doc_type
                  FROM document_version v JOIN document d ON d.id = v.document_id
                  WHERE v.other_details IS NOT NULL AND d.doc_type IS NOT NULL AND ($1::text IS NULL OR d.doc_type = $1)
                  ORDER BY v.document_id, v.version_no DESC`;
  const totals = (await tx.query<{ doc_type: string; documents: number }>(
    `SELECT doc_type, count(*)::int AS documents FROM (${latest}) l GROUP BY 1`, [onlyType])).rows;
  const labels = (await tx.query<{ doc_type: string; label: string; documents: number; example: string }>(
    `SELECT l.doc_type, lower(regexp_replace(e->>'label', '\\s+', ' ', 'g')) AS label,
            count(DISTINCT l.document_id)::int AS documents, (array_agg(e->>'value'))[1] AS example
     FROM (${latest}) l CROSS JOIN LATERAL jsonb_array_elements(l.other_details) e
     GROUP BY 1, 2 HAVING count(DISTINCT l.document_id) >= $2
     ORDER BY 1, 3 DESC, 2`, [onlyType, min])).rows;
  return { totals, labels };
});
await db.end();

if (!totals.length) {
  console.log('No document has other details yet. They are read from documents extracted after migration 0024 (re-read older ones from Review).');
} else {
  for (const t of totals.sort((a, b) => b.documents - a.documents)) {
    const mine = labels.filter((l) => l.doc_type === t.doc_type);
    console.log(`\n${DOC_TYPE_LABEL[t.doc_type as DocType] ?? t.doc_type} · ${t.documents} document(s) read`);
    if (!mine.length) console.log(`  (no label on ${min}+ documents)`);
    for (const l of mine) {
      const share = l.documents / t.documents;
      const flag = t.documents >= 2 && share >= CANDIDATE_SHARE ? '  ← field candidate' : '';
      console.log(`  ${String(l.documents).padStart(4)}  ${`${Math.round(share * 100)}%`.padStart(4)}  ${l.label.padEnd(40)} e.g. ${JSON.stringify(l.example).slice(0, 50)}${flag}`);
    }
  }
}
