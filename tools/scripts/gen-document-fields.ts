// Regenerates docs/reference/DOCUMENT-FIELDS.md from the field catalogue.   pnpm docs:fields
import fs from 'node:fs';
import { documentFieldsMarkdown } from '@marsa/kernel';

fs.writeFileSync('docs/reference/DOCUMENT-FIELDS.md', `${documentFieldsMarkdown()}\n`);
console.log('wrote docs/reference/DOCUMENT-FIELDS.md');
