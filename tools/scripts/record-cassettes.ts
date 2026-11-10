// Records model output for synthetic corpus documents. Needs ANTHROPIC_API_KEY. Commit fixtures/llm-cassettes.
//   pnpm llm:record                                   every shipment in fixtures/corpora/synthetic/shipments
//   pnpm llm:record fixtures/corpora/synthetic/shipments/MRS-4471_ABC   one shipment
// Only synthetic corpora may be sent to a model (D-08, D-33); run-corpus.ts refuses anything else.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = 'fixtures/corpora/synthetic/shipments';
const dirs = process.argv[2] ? [process.argv[2]] : fs.readdirSync(root).sort().map((d) => path.join(root, d));
for (const dir of dirs) {
  const reference = `REC-${path.basename(dir).split('_')[0]}-${Date.now()}`;
  console.log(`\n=== ${dir}`);
  execFileSync('pnpm', ['exec', 'tsx', 'tools/scripts/run-corpus.ts', dir, reference, '--fresh-tenant'], {
    stdio: 'inherit', env: { ...process.env, LLM_MODE: 'record' },
  });
}
