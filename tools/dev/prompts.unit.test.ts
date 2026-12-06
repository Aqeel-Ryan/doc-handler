import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROMPTS } from './prompt-registry.ts';

// A prompt in code must equal its versioned file (prompts/<id>/v<N>.md, N the latest in prompts/MANIFEST.json). Cassettes are keyed on the exact text, so a drift here is also a drift of every recording.
const root = path.resolve(import.meta.dirname, '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'prompts/MANIFEST.json'), 'utf8')) as Array<{ id: string; task: string; version: number; sha256: string; file: string; current: boolean }>;
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('versioned prompts', () => {
  it('every prompt sent to a model is in the registry, and every registry entry is in the manifest', () => {
    expect(new Set(PROMPTS.map((p) => p.id)).size).toBe(PROMPTS.length);
    expect(manifest.filter((m) => m.current).map((m) => m.id).sort()).toEqual(PROMPTS.map((p) => p.id).sort());
  });
  it.each(PROMPTS.map((p) => [p.id, p] as const))('%s: the text in code equals the latest versioned file', (id, p) => {
    const cur = manifest.find((m) => m.id === id && m.current)!;
    const file = fs.readFileSync(path.join(root, cur.file), 'utf8');
    expect(p.text === file, `${id}: code differs from ${cur.file}. If the change is on purpose run "pnpm prompts:export" (a new version file), then re-record.`).toBe(true);
    expect(cur.sha256).toBe(sha(p.text));
    expect(cur.task).toBe(p.task);
  });
  it('every manifest row matches its file (old versions are kept intact)', () => {
    for (const m of manifest) expect(sha(fs.readFileSync(path.join(root, m.file), 'utf8')), m.file).toBe(m.sha256);
  });
  it('every model call site uses a registered instruction (no inline prompt in a readJson call)', () => {
    const src = ['packages/intake/src/read/enquiry.ts', 'packages/sourcing/src/quote/read.ts', 'packages/signals/src/read/mood.ts', 'packages/vision/src/read.ts', 'packages/vision/src/enquiry.ts', 'packages/aqeel/src/plan.ts', 'packages/aqeel/src/polish.ts', 'packages/aqeel/src/present.ts'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
    expect(src).not.toMatch(/instructions:\s*['"`]/);
  });
});
