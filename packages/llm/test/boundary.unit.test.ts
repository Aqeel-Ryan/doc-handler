// The boundary of the name-shield gateway (decision 28; NAME-SHIELD.md 2.2 layers 3 and 4): tools/dev/check-boundaries.mjs (run by `pnpm lint`) refuses a file that builds the raw
// reader, imports its folder or the Anthropic SDK outside packages/llm, imports another provider's SDK, or writes the unshielded gateway outside a test/ folder, or (outside packages/llm/src and test code) calls createGateway( with options that are not a literal object free of rules and spreads.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const checker = path.join(root, 'tools/dev/check-boundaries.mjs');
const run = (env: Record<string, string> = {}): { ok: boolean; out: string } => {
  try { return { ok: true, out: execFileSync(process.execPath, [checker], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { const x = e as { stdout?: string; stderr?: string }; return { ok: false, out: `${x.stdout ?? ''}${x.stderr ?? ''}` }; }
};

describe('the gateway boundary', () => {
  it('the repository passes', () => { expect(run()).toMatchObject({ ok: true }); });
  it('each way around the gateway is refused, and test code may build the unshielded reader', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boundary-'));
    try {
      const put = (rel: string, src: string) => { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), src); };
      put('packages/intake/src/a.ts', "import { ClaudeJsonReader } from '../../llm/src/raw/claude-json.ts';\nexport const r = new ClaudeJsonReader({}, null as never);\n");
      put('apps/api/src/b.ts', "import Anthropic from '@anthropic-ai/sdk';\nexport const a = Anthropic;\n");
      const other = ['open', 'ai'].join('');   // spelled apart, so this file is not itself an import of it
      put('packages/sourcing/src/c.ts', `import OpenAI from '${other}';\nexport const o = OpenAI;\n`);
      put('tools/scripts/d.ts', "export const g = { rules: ['none'] };\n");
      put('packages/aqeel/test/e.unit.test.ts', "export const g = { rules: ['none'] };\nconst o = { rules: ['none'] };\nexport const h = createGateway(o);\n");
      // the literal-text check cannot see a rule list built elsewhere: outside packages/llm/src and test code, createGateway( takes a literal object with no rules and no spread
      put('tools/scripts/f.ts', "const none = ['none'];\nexport const g = createGateway({ mode: 'replay', rules: none });\n");
      put('apps/worker/src/g.ts', "const o = { mode: 'live' };\nexport const g = createGateway(o);\n");
      put('packages/intake/src/h.ts', "export const g = (o: object) => createGateway({ mode: 'live', ...o });\n");
      put('apps/api/src/i.ts', "// a plain call: createGateway({ mode: 'live' }) in a comment is fine too\nexport const g = createGateway({ mode: 'live', client, dictionary: dbDictionarySource(db), note: 'a } brace' });\n");
      put('packages/llm/src/gateway.ts', "import { ClaudeJsonReader } from './raw/claude-json.ts';\nexport const r = () => new ClaudeJsonReader({}, null as never);\n");
      // round 4.1: images sent without the local reading step, test code only
      put('apps/worker/src/j.ts', "export const g = { images: 'as-is' };\n");
      put('packages/vision/test/k.unit.test.ts', "export const g = { images: 'as-is' };\n");
      put('tools/scripts/l.ts', "export const g = createGateway({ mode: 'replay', images: 'local-step' });\n");
      put('packages/vision/src/m.ts', "import { imagesAsIsGateway } from '../../llm/test/images-as-is.ts';\nexport const g = imagesAsIsGateway;\n");
      put('tools/scripts/n.ts', "import { imagesAsIsGateway } from '../../packages/llm/test/images-as-is.ts';\nexport const g = imagesAsIsGateway;\n");
      put('apps/worker/src/o.ts', "export const g = createGateway({ mode: 'live', localStep: myStep });\n");
      put('apps/api/src/p.ts', "import { installLocalImageStep } from '@spot/kernel';\ninstallLocalImageStep(null);\n");
      put('packages/vision/src/local-step.ts', "import { installLocalImageStep } from '@spot/kernel';\ninstallLocalImageStep(step);\n");
      put('packages/vision/test/q.unit.test.ts', "installLocalImageStep(stub);\nexport const g = createGateway({ mode: 'live', localStep: stub });\n");
      const res = run({ BOUNDARY_ROOT: tmp });
      expect(res.ok).toBe(false);
      expect(res.out).toMatch(/apps\/worker\/src\/j\.ts: the gateway that sends images without the local reading step/);
      expect(res.out).not.toMatch(/k\.unit\.test\.ts/);
      expect(res.out).toMatch(/tools\/scripts\/l\.ts: createGateway\( options set images/);
      expect(res.out).toMatch(/packages\/vision\/src\/m\.ts: product code imports the llm test helpers/);
      expect(res.out).not.toMatch(/tools\/scripts\/n\.ts/);   // the measurement script may (as shield-compare does)
      expect(res.out).toMatch(/apps\/worker\/src\/o\.ts: createGateway\( options set localStep/);
      expect(res.out).toMatch(/apps\/api\/src\/p\.ts: installs a local image step/);
      expect(res.out).not.toMatch(/^ {2}packages\/vision\/src\/local-step\.ts:/m);
      expect(res.out).not.toMatch(/q\.unit\.test\.ts/);
      expect(res.out).toMatch(/packages\/intake\/src\/a\.ts: builds the raw model reader/);
      expect(res.out).toMatch(/packages\/intake\/src\/a\.ts: imports the raw model reader/);
      expect(res.out).toMatch(/apps\/api\/src\/b\.ts: imports the Anthropic SDK/);
      expect(res.out).toMatch(/packages\/sourcing\/src\/c\.ts: imports another model provider/);
      expect(res.out).toMatch(/tools\/scripts\/d\.ts: the unshielded gateway/);
      expect(res.out).toMatch(/tools\/scripts\/f\.ts: createGateway\( options set rules/);
      expect(res.out).toMatch(/apps\/worker\/src\/g\.ts: createGateway\( takes options that are not a literal object/);
      expect(res.out).toMatch(/packages\/intake\/src\/h\.ts: createGateway\( options set rules or spread/);
      expect(res.out).not.toMatch(/apps\/api\/src\/i\.ts/);
      expect(res.out).not.toMatch(/e\.unit\.test\.ts/);
      expect(res.out).not.toMatch(/packages\/llm\/src\/gateway\.ts/);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});
