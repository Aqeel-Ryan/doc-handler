// Writes prompts/<id>/v<N>.md (the exact prompt text, no added newline) and prompts/MANIFEST.json (task, version, sha256, file).
//   pnpm prompts:export     a prompt whose text is new gets the next version number; an unchanged one is left alone; older versions stay.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PROMPTS } from '../dev/prompt-registry.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const dir = path.join(root, 'prompts');
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
interface Row { id: string; task: string; version: number; sha256: string; file: string; current: boolean }
const manifest: Row[] = [];
for (const p of PROMPTS) {
  const d = path.join(dir, p.id);
  fs.mkdirSync(d, { recursive: true });
  const have = fs.readdirSync(d).map((f) => /^v(\d+)\.md$/.exec(f)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
  for (const v of have) manifest.push({ id: p.id, task: p.task, version: v, sha256: sha(fs.readFileSync(path.join(d, `v${v}.md`), 'utf8')), file: `prompts/${p.id}/v${v}.md`, current: false });
  const latest = have.at(-1);
  if (latest === undefined || sha(fs.readFileSync(path.join(d, `v${latest}.md`), 'utf8')) !== sha(p.text)) {
    const v = (latest ?? 0) + 1;
    fs.writeFileSync(path.join(d, `v${v}.md`), p.text);
    manifest.push({ id: p.id, task: p.task, version: v, sha256: sha(p.text), file: `prompts/${p.id}/v${v}.md`, current: false });
    console.log(`${p.id}: wrote v${v}`);
  }
}
for (const r of manifest) r.current = r.version === Math.max(...manifest.filter((x) => x.id === r.id).map((x) => x.version));
manifest.sort((a, b) => a.id.localeCompare(b.id) || a.version - b.version);
fs.writeFileSync(path.join(dir, 'MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${manifest.filter((r) => r.current).length} prompts, ${manifest.length} versions`);
