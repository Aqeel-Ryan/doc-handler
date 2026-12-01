// Finds every piece of interface text the web app asks to translate: the text inside <T>…</T> and the first argument of tr('…') (useTr / getTr), in apps/web outside the operator console.
// The English text is the key. Used by the parity test (apps/web/test/i18n-parity.unit.test.ts), `pnpm i18n:export` and `pnpm i18n:todo`.
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', middot: '·', times: '×', rarr: '→', larr: '←' };
export const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m)));
export const norm = (s) => s.replace(/\s+/g, ' ').trim();

export function webFiles(root = 'apps/web') {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.next', 'test'].includes(e.name) || (e.name === 'operator' && d.endsWith('/app'))) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(p) && !p.includes('/features/operator/') && !p.endsWith('lib/i18n.ts') && !p.endsWith('lib/ar-strings.ts') && !p.endsWith('lib/tr.ts') && !p.includes('/lib/tools/') && !p.includes('/features/tools/')) out.push(p);
    }
  })(root);
  return out;
}

/** { keys: Map<english text, [{file, line}]>, problems: [string] } over the given files. */
export function scan(files = webFiles()) {
  const keys = new Map(); const problems = [];
  const add = (key, file, line) => { if (!key) return; (keys.get(key) ?? keys.set(key, []).get(key)).push({ file, line }); };
  for (const f of files) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    (function visit(n) {
      if (ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'T') {
        const parts = n.children;
        if (parts.every((c) => ts.isJsxText(c))) add(norm(decode(parts.map((c) => c.text).join(''))), f, line(n));
        else if (parts.length === 1 && ts.isJsxExpression(n) === false && ts.isJsxExpression(parts[0]) && parts[0].expression && ts.isStringLiteralLike(parts[0].expression)) add(norm(parts[0].expression.text), f, line(n));
        else problems.push(`${f}:${line(n)} <T> must hold plain text only`);
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'uiText') {
        const a = n.arguments[0];
        if (a && ts.isStringLiteralLike(a)) add(norm(a.text), f, line(n)); else problems.push(`${f}:${line(n)} uiText() needs a string literal`);
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'tr') {
        const a = n.arguments[0];
        if (a && ts.isStringLiteralLike(a)) add(norm(a.text), f, line(n));
        else problems.push(`${f}:${line(n)} tr() needs a string literal (so it can be translated and checked)`);
      }
      ts.forEachChild(n, visit);
    })(sf);
  }
  // The messages the server composes (errors and timeline entries): the API sends their template as the code, so each is a key too (D-63).
  const cat = fs.readFileSync('packages/kernel/src/message-catalog.ts', 'utf8');
  for (const line of cat.split('\n')) { const m = /^ {2}(".*"),$/.exec(line); if (m) add(norm(JSON.parse(m[1])), 'packages/kernel/src/message-catalog.ts', 0); }
  return { keys, problems };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { keys, problems } = scan();
  for (const p of problems) console.error(p);
  console.log(`${keys.size} distinct interface strings in ${webFiles().length} files`);
}
