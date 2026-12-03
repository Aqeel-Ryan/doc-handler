import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/** Finds every piece of interface text the web app asks to translate: the text inside <T>…</T>, uiText('…') and the first argument of tr('…'). The English text is the key. */
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', mdash: '—', ndash: '–', hellip: '…', middot: '·' };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m)));
export const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

export function webFiles(root: string): string[] {
  const out: string[] = [];
  (function walk(d: string) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.next', 'test'].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(p) && !/lib\/(i18n|ar-strings|tr)\.ts$/.test(p)) out.push(p);
    }
  })(root);
  return out;
}

export function scan(root: string): { keys: Map<string, string[]>; problems: string[] } {
  const keys = new Map<string, string[]>(); const problems: string[] = [];
  const add = (k: string, f: string) => { if (k) (keys.get(k) ?? keys.set(k, []).get(k)!).push(f); };
  for (const f of webFiles(root)) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    (function visit(n: ts.Node) {
      if (ts.isJsxElement(n) && ['T', 'TD'].includes(n.openingElement.tagName.getText()) && n.openingElement.tagName.getText() === 'T') {
        const parts = n.children;
        if (parts.every((c) => ts.isJsxText(c))) add(norm(decode(parts.map((c) => (c as ts.JsxText).text).join(''))), f);
        else if (parts.length === 1 && ts.isJsxExpression(parts[0]!) && (parts[0] as ts.JsxExpression).expression && ts.isStringLiteralLike((parts[0] as ts.JsxExpression).expression!)) add(norm(((parts[0] as ts.JsxExpression).expression as ts.StringLiteral).text), f);
        else problems.push(`${f}:${line(n)} <T> must hold plain text only`);
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['uiText', 'tr'].includes(n.expression.text)) {
        const a = n.arguments[0];
        if (a && ts.isStringLiteralLike(a)) add(norm(a.text), f); else problems.push(`${f}:${line(n)} ${n.expression.text}() needs a string literal`);
      }
      ts.forEachChild(n, visit);
    })(sf);
  }
  return { keys, problems };
}

if (process.argv[1]?.endsWith('i18n-scan.ts')) {
  const { keys, problems } = scan('apps/web');
  for (const p of problems) console.error(p);
  console.log(JSON.stringify([...keys.keys()], null, 1));
}
