// Structural proofs, as a source scan (the pattern of apps/api/test/no-auto-send.unit.test.ts): this package sends nothing, changes no mail, and asks the model only through readMood,
// which refuses without an RFQ id. The one wiring is apps/worker/src/mood.ts (built into the intake as a hook, packages/intake/src/service/inbound.ts linkMail).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const files: string[] = [];
(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'reference', '.git', '.results', '.report', '.logs'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|mjs)$/.test(e.name)) files.push(p);
  }
})(root);
const rel = (f: string) => path.relative(root, f);
const text = (f: string) => fs.readFileSync(f, 'utf8');
const mine = files.filter((f) => rel(f).startsWith('packages/signals/src/'));
const isTest = (f: string) => /[\\/]test[\\/]|\.test\.ts$/.test(f);
const code = (f: string) => text(f).replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');

describe('packages/signals', () => {
  it('has source files', () => { expect(mine.length).toBeGreaterThanOrEqual(5); });
  it('sends nothing and changes no mailbox: no send door, transport, manage door or write verb', () => {
    for (const f of mine) expect(/\.sendRaw\(|\.sendMail\(|createTransport\(|nodemailer|@spot\/mail\/send|@spot\/mail\/manage|manageMessage|\.manage\(|UID STORE|\+FLAGS/.test(code(f)), rel(f)).toBe(false);
  });
  it('the only model call is the one in readMood, which returns before it without an RFQ id', () => {
    const callers = mine.filter((f) => /\.readJson\(/.test(code(f))).map(rel);
    expect(callers).toEqual(['packages/signals/src/read/mood.ts']);
    const src = code(path.join(root, callers[0]!));
    expect(src.indexOf('input.rfqId')).toBeGreaterThan(-1);
    expect(src.indexOf('input.rfqId')).toBeLessThan(src.indexOf('.readJson('));
  });
  it('builds no model client of its own (the reader is handed in) and reads no key or environment', () => {
    for (const f of mine) expect(/ClaudeJsonReader|jsonReaderFromEnv|anthropicClient|@anthropic-ai|process\.env|ANTHROPIC/.test(code(f)), rel(f)).toBe(false);
  });
  it('the service writes only rfq_signal, never deletes or updates, and holds no mail text or address column', () => {
    const sql = code(path.join(root, 'packages/signals/src/service/mood.ts'));
    expect(/\b(UPDATE|DELETE)\b/.test(sql)).toBe(false);
    expect([...sql.matchAll(/INSERT INTO (\w+)/g)].map((m) => m[1])).toEqual(['rfq_signal']);
    for (const q of sql.matchAll(/`([^`]*(?:INSERT|SELECT)[^`]*)`/g)) expect(q[1]).not.toMatch(/subject|from_addr|sender|body/i);
  });
  it('packages/intake imports nothing of this package; the worker imports it in ONE file (apps/worker/src/mood.ts), the one place readMood is called', () => {
    for (const f of files.filter((f) => /^packages\/intake\//.test(rel(f)) && !isTest(f))) expect(/@spot\/signals|packages\/signals/.test(text(f)), rel(f)).toBe(false);
    const workerImports = files.filter((f) => /^apps\/worker\//.test(rel(f)) && !isTest(f) && /@spot\/signals|packages\/signals/.test(text(f))).map(rel);
    expect(workerImports).toEqual(['apps/worker/src/mood.ts']);
  });
  it('readMood has exactly one caller outside this package, the recording script and tests: the worker\'s mood hook, and it is only built for a CUSTOMER mail linked to an RFQ', () => {
    const callers = files.filter((f) => !isTest(f) && !rel(f).startsWith('packages/signals/') && !(/^(tools\/scripts|fixtures)\//.test(rel(f)) || /^evals\/(lib|run|[a-z]+\.eval)\.ts$/.test(rel(f))) && /\breadMood\(/.test(code(f))).map(rel);
    expect(callers).toEqual(['apps/worker/src/mood.ts']);
    // the intake calls the hook in one function (linkMail), only for role 'customer' and a mail it has just linked
    const inbound = code(path.join(root, 'packages/intake/src/service/inbound.ts'));
    expect((inbound.match(/\bmood\(tx,/g) ?? []).length).toBe(1);
    expect(inbound).toMatch(/role !== 'customer'\) return/);
  });
});
