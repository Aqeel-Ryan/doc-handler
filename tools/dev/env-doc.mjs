// Builds docs/reference/ENVIRONMENT.md from .env.example. The file is generated: edit .env.example, run `pnpm docs:env`.
// `check-docs.mjs` fails when the committed note differs from this output.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
export const ENV_DOC = 'docs/reference/ENVIRONMENT.md';

export function buildEnvDoc() {
  const lines = fs.readFileSync(path.join(root, '.env.example'), 'utf8').split('\n');
  const vars = [];
  let section = [];
  let afterVar = true;
  for (const raw of lines) {
    const line = raw.trim();
    const v = line.match(/^(#\s*)?([A-Z][A-Z0-9_]{2,})=(.*)$/);
    if (v) {
      let [, off, name, rest] = v;
      let note = '';
      const hash = rest.search(/\s+#\s/);
      if (hash >= 0) { note = rest.slice(hash).replace(/^\s+#\s*/, ''); rest = rest.slice(0, hash); }
      vars.push({ name, value: rest.trim(), optional: Boolean(off), note, section: [...section] });
      afterVar = true;
    } else if (line.startsWith('#')) {
      if (afterVar) { section = []; afterVar = false; }
      section.push(line.replace(/^#\s?/, ''));
    } else if (line === '') { afterVar = true; section = afterVar ? section : section; }
  }
  const esc = (s) => s.replace(/\|/g, '\\|');
  const rows = vars.map((x) => {
    const parts = [x.note, x.section.join(' ')].filter(Boolean).join(' ');
    return `| \`${x.name}\` | ${x.optional ? 'commented out' : 'set'} | ${x.value ? `\`${esc(x.value)}\`` : ''} | ${esc(parts)} |`;
  });
  return [
    '---',
    'type: reference',
    'status: current',
    'summary: "Every environment variable in .env.example, with its example value and the comment written next to it. Generated: do not edit."',
    'aliases: ["Environment variables", "Env vars"]',
    'tags: [marsa/ops]',
    '---',
    '# Environment variables',
    '',
    '> [!info] Generated',
    '> Written by `pnpm docs:env` from `.env.example`. Edit `.env.example` and run it again; a check in `pnpm lint` fails when this note drifts. The meaning of a variable is the comment next to it there.',
    '',
    '| Variable | In `.env.example` | Example value | Notes |',
    '|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  fs.writeFileSync(path.join(root, ENV_DOC), buildEnvDoc());
  console.log(`wrote ${ENV_DOC}`);
}
