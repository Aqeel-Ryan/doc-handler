// Writes tmp/i18n-review.csv: every Arabic string in the web app next to its English, for a native speaker to correct (END-CHECKLIST N).
//   pnpm i18n:export
// Columns: source (components, dictionary or server text), where (the first place it is used, or the dictionary key), english, arabic, corrected (blank: for the reviewer).
import fs from 'node:fs';
import { AR } from '../../apps/web/lib/ar-strings.ts';
import { dict } from '../../apps/web/lib/i18n.ts';
// @ts-expect-error a plain .mjs tool without types
import { scan } from './i18n-scan.mjs';

const q = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
const rows: string[] = ['source,where,english,arabic,corrected'];
const { keys } = scan() as { keys: Map<string, Array<{ file: string; line: number }>> };
for (const [en, where] of [...keys].sort((a, b) => a[0].localeCompare(b[0]))) rows.push([q('components'), q(`${where[0]!.file.replace('apps/web/', '')}:${where[0]!.line}`), q(en), q(AR[en] ?? ''), q('')].join(','));
for (const k of Object.keys(dict.en)) rows.push([q('dictionary'), q(k), q((dict.en as Record<string, string>)[k]!), q((dict.ar as Record<string, string>)[k] ?? ''), q('')].join(','));
// Arabic written on the server (draft and notice templates, the stage and status words): every quoted string with Arabic letters in packages and apps outside tests and the web app's own tables,
// with where it is, so the reviewer sees the e-mail and notice wording too (D-63, D-64).
let server = 0;
const walk = (d: string) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.next', 'test', 'tests', 'migrations', 'rollback'].includes(e.name)) continue;
    const p = `${d}/${e.name}`;
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(e.name) && !p.startsWith('apps/web/')) {
      fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
        for (const m of line.matchAll(/(['"`])((?:\\.|(?!\1).)*[\u0600-\u06FF](?:\\.|(?!\1).)*)\1/g)) { rows.push([q('server text'), q(`${p}:${i + 1}`), q(''), q(m[2]!), q('')].join(',')); server++; }
      });
    }
  }
};
for (const d of ['packages', 'apps']) walk(d);
fs.mkdirSync('tmp', { recursive: true });
fs.writeFileSync('tmp/i18n-review.csv', `\ufeff${rows.join('\n')}\n`);   // a byte-order mark so Excel reads the Arabic as UTF-8
console.log(`${rows.length - 1} strings written to tmp/i18n-review.csv (${keys.size} in components and the server message catalogue, ${Object.keys(dict.en).length} in the dictionary, ${server} Arabic texts written on the server: draft, notice and message templates)`);
