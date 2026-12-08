#!/usr/bin/env node
// CI gate: nothing imports the old repo or an @marsa/* package; kernel and db import no app; the web app imports no server package.
// The name shield (decision 28, docs/plans/NAME-SHIELD.md 2.2): every model call goes through the gateway (createGateway, packages/llm/src/gateway.ts):
//   - no file outside packages/llm/src imports the raw reader folder (llm/src/raw) or the Anthropic SDK, and none builds the raw reader;
//   - no other model provider's SDK is imported anywhere;
//   - the UNSHIELDED gateway (its rule list holding 'none') is written only in test code (a test/ folder);
//   - outside packages/llm/src and test/ folders, every createGateway( call takes a LITERAL object with no `rules` key and no spread: the literal-text check above
//     cannot see a rule list built elsewhere (a variable, a spread, a helper), so such a call is refused rather than trusted. Rules other than the full default set
//     are therefore written only in the gateway itself or in test code.
//   By design: tools/scripts/shield-compare.ts imports packages/llm/test/unshielded.ts (the test-only unshielded gateway) for the owner's shielded-against-unshielded
//   comparison (docs/records/NAME-SHIELD-RECONCILE.md); it never runs in the product, and its own createGateway call (the shielded one) is a literal object.
//   Round 4.1: the same for images sent without the local reading step (`images: 'as-is'`): test code only; tools/scripts/local-read-measure.ts imports packages/llm/test/images-as-is.ts.
// BOUNDARY_ROOT names another tree (the checker's own unit test).
import fs from 'node:fs';
import path from 'node:path';

const root = process.env.BOUNDARY_ROOT ? path.resolve(process.env.BOUNDARY_ROOT) : path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OTHER_PROVIDERS = /^(?:openai|@openai\/|@google\/generative-ai|@google\/genai|@mistralai\/|mistralai|cohere-ai|cohere|ollama|@langchain\/|langchain)/;
const violations = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', '.results', '.report', '.logs'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|mts|mjs)$/.test(e.name)) check(p);
  }
}
function ownerOf(file) {
  const rel = path.relative(root, file).split(path.sep);
  return rel[0] === 'packages' ? rel[1] : rel[0] === 'apps' ? `app:${rel[1]}` : rel[0];
}
/** The text of each createGateway( call's first argument when it is a literal object, or null when it is not one. Strings and comments are skipped while matching braces. */
function gatewayCalls(src) {
  const out = [];
  for (const m of src.matchAll(/\bcreateGateway\s*\(/g)) {
    let i = m.index + m[0].length;
    while (/\s/.test(src[i] ?? '')) i++;
    if (src[i] !== '{') { out.push(null); continue; }
    let depth = 0, j = i, q = null;
    for (; j < src.length; j++) {
      const ch = src[j];
      if (q) { if (ch === '\\') j++; else if (ch === q) q = null; continue; }
      if (ch === '/' && src[j + 1] === '/') { j = src.indexOf('\n', j); if (j < 0) j = src.length; continue; }
      if (ch === '/' && src[j + 1] === '*') { j = src.indexOf('*/', j + 2) + 1; if (j <= 0) j = src.length; continue; }
      if (ch === '"' || ch === "'" || ch === '`') q = ch;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) break;
    }
    out.push(src.slice(i, j + 1));
  }
  return out;
}
function check(file) {
  const owner = ownerOf(file);
  const src = fs.readFileSync(file, 'utf8');
  const rel = path.relative(root, file).split(path.sep).join('/');
  const inLlmSrc = rel.startsWith('packages/llm/');   // the gateway, its raw reader, and their own tests
  const inTest = /(^|\/)test\//.test(rel);
  if (!inLlmSrc && /new\s+ClaudeJsonReader\s*\(/.test(src)) violations.push(`${rel}: builds the raw model reader; use createGateway (@spot/llm): every model call goes through the name shield`);
  if (!inTest && /\brules\s*:\s*\[\s*['"]none['"]/.test(src)) violations.push(`${rel}: the unshielded gateway (the rule 'none') is for test code only`);
  // round 4.1 (decision 70): the gateway that sends images as they were before the local reading step is for test code only (packages/llm/test/images-as-is.ts, used by the measurement script)
  if (!inTest && !rel.startsWith('packages/llm/src/') && rel !== 'tools/dev/check-boundaries.mjs' && /\bimages\s*:\s*['"]as-is['"]/.test(src)) violations.push(`${rel}: the gateway that sends images without the local reading step ('as-is') is for test code only`);
  if (!inTest && !rel.startsWith('packages/llm/src/') && rel !== 'tools/dev/check-boundaries.mjs') {   // the checker names the call in its own comments
    for (const arg of gatewayCalls(src)) {
      // the object's own top-level keys only would need a parser; any `rules` word or spread anywhere in the literal is refused (stricter, and none is written today)
      if (arg === null) violations.push(`${rel}: createGateway( takes options that are not a literal object; write them inline with no rules, so the shield's rules can be checked`);
      else if (/\brules\b/.test(arg) || /\.\.\./.test(arg)) violations.push(`${rel}: createGateway( options set rules or spread other options; outside packages/llm/src the gateway keeps its full rules (test code excepted)`);
      else if (/\bimages\s*:/.test(arg)) violations.push(`${rel}: createGateway( options set images; outside packages/llm/src every image goes through the local reading step (test code excepted)`);
      else if (/\blocalStep\b/.test(arg)) violations.push(`${rel}: createGateway( options set localStep; outside packages/llm/src the gateway uses the installed local reading step (test code excepted)`);
    }
  }
  for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const spec = m[1] ?? m[2];
    if (/NewGenOS|^@marsa\//.test(spec)) violations.push(`${path.relative(root, file)}: imports the old system ("${spec}")`);
    if ((owner === 'kernel' || owner === 'db') && /^@spot\/(api|web|worker|access|mail)/.test(spec)) violations.push(`${path.relative(root, file)}: ${owner} imports "${spec}"`);
    if (owner === 'app:web' && /^@spot\/(db|access|mail|kernel|signals)/.test(spec) && !/\/test\//.test(file)) violations.push(`${path.relative(root, file)}: the web app talks to the API only, not "${spec}"`);
    if (!inLlmSrc && (/(^|\/)llm\/src\/raw(\/|$)/.test(spec) || /^@spot\/llm\/.*raw/.test(spec))) violations.push(`${rel}: imports the raw model reader ("${spec}"); use createGateway (@spot/llm)`);
    // round 4.1: the local reading step is installed in one place only (the Tesseract step); a test may install its own
  }
  if (!inTest && /\binstallLocalImageStep\s*\(/.test(src) && !['packages/vision/src/local-step.ts', 'packages/kernel/src/local-image.ts'].includes(rel)) violations.push(`${rel}: installs a local image step; only packages/vision/src/local-step.ts does (test code excepted)`);
  for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const spec = m[1] ?? m[2];
    // round 4.1: the test-only gateways (unshielded, images as-is) are never reachable from product code
    if (/^(apps|packages)\/[^/]+\/src\//.test(rel) && (/(^|\/)llm\/test(\/|$)/.test(spec) || /^@spot\/llm\/test/.test(spec))) violations.push(`${rel}: product code imports the llm test helpers ("${spec}")`);
    if (!rel.startsWith('packages/llm/') && /^@anthropic-ai\//.test(spec)) violations.push(`${rel}: imports the Anthropic SDK ("${spec}"); every model call goes through @spot/llm's gateway`);
    if (OTHER_PROVIDERS.test(spec)) violations.push(`${rel}: imports another model provider's SDK ("${spec}"); a new model call is a decision (name shield, decision 28)`);
  }
}
for (const d of ['packages', 'apps', 'tools', 'e2e']) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
if (violations.length) { console.error(`Boundary violations (${violations.length}):\n  ${violations.join('\n  ')}`); process.exit(1); }
console.log('boundaries: ok');
