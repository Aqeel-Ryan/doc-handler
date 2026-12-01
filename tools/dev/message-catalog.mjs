// Builds the catalogue of messages the server composes in English for people to read: the text of API exceptions, workflow errors and timeline event summaries. Each becomes a TEMPLATE
// ("Quote {ref} was not found") with its parameters named after the expression they come from, so the API can send {code: template, params} beside the English, and the web can show it in the
// reader's language from the same Arabic table as the rest of the interface (D-63).
//   node tools/dev/message-catalog.mjs            prints the count
//   import { catalog } from './message-catalog.mjs'
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const ROOTS = ['apps/api/src', 'packages'];
const EXC = new Set(['BadRequestException', 'NotFoundException', 'ForbiddenException', 'ConflictException', 'UnauthorizedException', 'HttpException', 'WorkflowError', 'AuthError']);
const words = (s) => /[A-Za-z]{3,}.* [A-Za-z]{2,}|[A-Za-z]{4,}/.test(s.replace(/\{[A-Za-z0-9_]+\}/g, ''));

function files() {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', 'dist', '.next', 'test', 'tests', 'migrations', 'rollback'].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (p.endsWith('.ts') && !p.endsWith('.d.ts') && !p.includes('/scripts/') && !p.endsWith('/openapi.ts')) out.push(p);
    }
  })('.');
  return out.filter((f) => ROOTS.some((r) => f.startsWith(`${r}/`)));
}

function nameOf(e, used, i) {
  let b = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : ts.isNonNullExpression(e) ? nameOf(e.expression, used, i) : ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) ? e.expression.name.text : `v${i}`;
  b = b.replace(/[^A-Za-z0-9_]/g, '') || `v${i}`;
  let k = b, j = 2; while (used.has(k)) k = b + j++; used.add(k); return k;
}
/** { template, params: [name] } for a string or template literal; null when it has no words. */
export function templateOf(node) {
  if (ts.isStringLiteralLike(node) && !ts.isTemplateExpression(node)) return words(node.text) ? { template: node.text, params: [] } : null;
  if (ts.isTemplateExpression(node)) {
    const used = new Set(); let t = node.head.text; const params = [];
    node.templateSpans.forEach((s, i) => { const n = nameOf(s.expression, used, i); params.push(n); t += `{${n}}${s.literal.text}`; });
    return words(t) ? { template: t, params } : null;
  }
  return null;
}

export function catalog() {
  const found = new Map(); // template -> { params, where }
  for (const f of files()) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
    const add = (n, kind) => { const t = templateOf(n); if (t && !found.has(t.template)) found.set(t.template, { params: t.params, kind, where: `${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}` }); };
    (function visit(n) {
      // A subclass of WorkflowError passes its message to super('code', message).
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.SuperKeyword && n.arguments.length >= 2 && ts.isStringLiteralLike(n.arguments[0]) && /^(invalid|forbidden|conflict|not_found)$/.test(n.arguments[0].text)) {
        (function lits(x) {
          if (ts.isParenthesizedExpression(x)) return lits(x.expression);
          if (ts.isConditionalExpression(x)) { lits(x.whenTrue); lits(x.whenFalse); return; }
          add(x, 'error');
        })(n.arguments[1]);
      }
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && EXC.has(n.expression.text)) {
        const a = n.expression.text === 'WorkflowError' || n.expression.text === 'AuthError' ? n.arguments?.[1] : n.arguments?.[0];
        if (a) (function lits(x) {
          if (ts.isParenthesizedExpression(x)) return lits(x.expression);
          if (ts.isConditionalExpression(x)) { lits(x.whenTrue); lits(x.whenFalse); return; }
          add(x, 'error');
        })(a);
      }
      if (ts.isPropertyAssignment(n) && n.name.getText() === 'summary' && (ts.isTemplateExpression(n.initializer) || ts.isStringLiteralLike(n.initializer))) add(n.initializer, 'event');
      // Task titles and explanations are chosen between sentences with ?: and ??: every literal on the way is a template (the task list is built in tasks.controller.ts).
      if (ts.isPropertyAssignment(n) && f.endsWith('tasks.controller.ts') && ['title', 'explanation'].includes(n.name.getText())) {
        (function lits(x) {
          if (ts.isParenthesizedExpression(x)) return lits(x.expression);
          if (ts.isConditionalExpression(x)) { lits(x.whenTrue); lits(x.whenFalse); return; }
          if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(x.operatorToken.kind)) { lits(x.left); lits(x.right); return; }
          if (ts.isStringLiteralLike(x) || ts.isTemplateExpression(x)) add(x, 'task');
        })(n.initializer);
      }
      ts.forEachChild(n, visit);
    })(sf);
  }
  return found;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const c = catalog();
  const kinds = {}; for (const v of c.values()) kinds[v.kind] = (kinds[v.kind] ?? 0) + 1;
  console.log(c.size, 'templates', kinds);
}
