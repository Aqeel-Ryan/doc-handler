import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Real scans never reach a model (D-08, D-33): the model-allowed list excludes them, git ignores them, and the tool only talks to a local OCR. */
const read = (f: string) => fs.readFileSync(f, 'utf8');
describe('real scans stay private', () => {
  it('are not on the list of corpora a model may read', () => {
    const allowed = /MODEL_ALLOWED = \[([^\]]*)\]/.exec(read('tools/scripts/run-corpus.ts'))?.[1] ?? '';
    expect(allowed).toBeTruthy();
    expect(allowed).not.toMatch(/real-scans/);
  });
  it('are ignored by git', () => expect(read('.gitignore')).toMatch(/^fixtures\/real-scans\/$/m));
  it('the intake tool calls no model, and reads only through an OCR on this machine', () => {
    const t = read('tools/scripts/real-scans.ts');
    expect(t).not.toMatch(/anthropic|ClaudeLlm|llmFromEnv|visionFromEnv/i);
    expect(t).toMatch(/Refusing: OCR_URL points at/);
    expect(t).toMatch(/localhost.*127\.0\.0\.1/);
  });
});
