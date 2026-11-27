import { CATALOGUE, GROUPS_V2, v2Label, type CatalogueKey } from './catalogue.ts';
import { DOC_TYPE_LABEL, type DocType } from './doc-types.ts';

const KEYS: CatalogueKey[] = [
  'commercial_invoice', 'packing_list', 'bill_of_lading_house', 'bill_of_lading_master', 'arrival_notice', 'delivery_order', 'certificate_of_origin', 'booking_confirmation',
  'shipping_instruction', 'cfs_cargo_receipt', 'vgm_declaration', 'customs_declaration', 'forwarder_invoice', 'proof_of_delivery', 'quotation',
  ...(['cmr', 'air_waybill', 'sea_waybill', 'dg_declaration', 'phytosanitary_certificate', 'health_certificate', 'supplier_invoice', 'saber_shipment_certificate', 'saber_product_certificate'] as CatalogueKey[]),
];
const name = (k: CatalogueKey) => k === 'bill_of_lading_house' ? 'Bill of lading (house)' : k === 'bill_of_lading_master' ? 'Bill of lading (master)' : DOC_TYPE_LABEL[k as DocType];

/** The text of docs/reference/DOCUMENT-FIELDS.md, generated from the catalogue. */
export function documentFieldsMarkdown(): string {
  const out = [
    '---',
    'type: reference',
    'status: current',
    'summary: "Generated field catalogue: expected and optional fields per document type. Edit packages/kernel/src/catalogue.ts, then pnpm docs:fields."',
    'aliases: [Field catalogue]',
    'tags: [marsa/extraction, marsa/spec]',
    '---',
    '# Document field catalogue',
    '',
    '**For the owner to review.** Generated from `packages/kernel/src/catalogue.ts` (`pnpm docs:fields`); do not edit by hand. Edit the catalogue, then regenerate.',
    '',
    'This is general knowledge of what each kind of document normally carries. It is **not** a list of customs requirements. For each document type a field is:',
    '',
    '- **Expected**: a normal copy of this document has it. If the extraction does not find it, Review shows "Not on document".',
    '- **Optional**: it may be there. Shown when found, hidden when not.',
    '- **Not on this document** (everything else): never asked for and never shown.',
    '',
    'Types marked *not reviewed* keep their current field list as Optional only; nothing is called missing on them until you review them.',
    '',
    '## Repeating groups',
    '',
    ...Object.values(GROUPS_V2).flatMap((g) => [`**${g.label}** (\`${g.path}\`, matched by \`${g.key}\`): ${Object.values(g.fields).map((f) => f.label).join(', ')}`, '']),
  ];
  for (const k of KEYS) {
    const e = CATALOGUE[k];
    out.push(`## ${name(k)}${e.reviewed ? '' : ' (not reviewed)'}`, '');
    out.push(`- Expected: ${e.expected.length ? e.expected.map((p) => v2Label(p) ?? p).join(', ') : 'none set'}`);
    out.push(`- Optional: ${e.optional.map((p) => v2Label(p) ?? p).join(', ')}`, '');
  }
  return out.join('\n');
}
