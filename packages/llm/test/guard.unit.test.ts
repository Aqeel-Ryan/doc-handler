import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Nothing outside packages/llm reaches the Anthropic SDK or a model API, so no model call can bypass the usage log and the cassettes. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const walk = (d: string, out: string[] = []): string[] => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', '.results', '.report', '.logs'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.(ts|tsx|mts|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
};
const files = ['packages', 'apps', 'tools', 'e2e'].filter((d) => fs.existsSync(path.join(root, d))).flatMap((d) => walk(path.join(root, d)));
const rel = (f: string) => path.relative(root, f);
const outside = (f: string) => !rel(f).startsWith('packages/llm/');
const read = (f: string) => fs.readFileSync(f, 'utf8');

describe('nothing outside packages/llm reaches a model', () => {
  it('no file outside packages/llm imports @anthropic-ai/sdk', () => {
    expect(files.filter((f) => outside(f) && /(?:from|import)\s*\(?\s*['"]@anthropic-ai\//.test(read(f))).map(rel)).toEqual([]);
  });
  it('no one outside packages/llm builds a client or calls messages.create', () => {
    expect(files.filter((f) => outside(f) && /new Anthropic\(|\.messages\.create\(/.test(read(f))).map(rel)).toEqual([]);
  });
  it('no one outside packages/llm names a model API host', () => {
    expect(files.filter((f) => outside(f) && /api\.anthropic\.com/.test(read(f)) && !f.endsWith('.test.ts')).map(rel)).toEqual([]);
  });
});
