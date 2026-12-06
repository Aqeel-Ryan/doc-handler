// The structural proofs of learning (docs/plans/LEARNING.md section 8, tests 1 and 12; decision 46): a source scan, like the no-auto-send scan.
//  1. An entry is made and changed in ONE place (packages/kernel/src/learning/entries.ts), reached ONLY from recordReview. No reader, mail, vision, model or Aqeel module can reach it.
//  2. Learned entries NEVER go into a model prompt: nothing under the learning code imports a model client, and no file that calls a model (or builds a prompt) touches learning.
//  3. Send, a sanctions decision and a manager's approval never consult an entry.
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
    else if (/\.(ts|tsx|mjs)$/.test(e.name) && !/[\\/]test[\\/]/.test(p) && !/\.test\.ts$/.test(p)) files.push(p);
  }
})(root);
const rel = (f: string) => path.relative(root, f);
const code = (f: string) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');
const text = new Map(files.map((f) => [f, code(f)]));
const where = (re: RegExp, within: (f: string) => boolean = () => true) => files.filter((f) => within(rel(f)) && re.test(text.get(f)!)).map(rel).sort();
const LEARNING = 'packages/kernel/src/learning/';

describe('an entry is made in one place, reached only from recordReview', () => {
  it('the writer module is imported by recordReview and by nothing else', () => {
    expect(where(/from\s+['"][^'"]*\/entries(\.ts)?['"]/, (f) => /^packages\/kernel\/src\//.test(f))).toEqual(['packages/kernel/src/review-log.ts']);
    expect(where(/prepareLearning/)).toEqual([`${LEARNING}entries.ts`, 'packages/kernel/src/review-log.ts']);
    expect(where(/from\s+['"][^'"]*learning\/entries/)).toEqual(['packages/kernel/src/review-log.ts']);
  });
  it('the package index does not export the writer', () => {
    const idx = text.get(path.join(root, `${LEARNING}index.ts`))! + text.get(path.join(root, 'packages/kernel/src/index.ts'))!;
    expect(/entries\.ts/.test(idx)).toBe(false);
  });
  it('INSERT INTO learned_entry is in the writer alone; UPDATE learned_entry only in the learning code', () => {
    expect(where(/INSERT INTO learned_entry/)).toEqual([`${LEARNING}entries.ts`]);
    expect(where(/UPDATE learned_entry/)).toEqual([`${LEARNING}admin.ts`, `${LEARNING}apply.ts`, `${LEARNING}entries.ts`, `${LEARNING}graduation.ts`]);
    // the screens' read-only request writes nothing: the API module that builds suggestions has no INSERT or UPDATE of learning tables except through suggestionFor('show')
    expect(where(/(INSERT INTO|UPDATE)\s+(entry_use|learned_entry|learning_secret|entry_review)/, (f) => f.startsWith('apps/'))).toEqual([]);
    expect(where(/(?:DELETE FROM|TRUNCATE)\s+(?:TABLE\s+)?(?:learned_entry|entry_review|entry_use)/)).toEqual([]);
  });
  it('only the services that do a person\'s review pass what to learn (`learn:`), and none of them is a reader, a mail module, a model call or Aqeel', () => {
    const passes = where(/\blearn\s*[:=]|\.\.\.\(learn\b|\blearn\?\s*:/, (f) => !f.startsWith(LEARNING));
    expect(passes).toEqual([
      'packages/intake/src/service/customer-name.ts', 'packages/intake/src/service/image-rfq.ts', 'packages/kernel/src/ports/port-aliases.ts', 'packages/kernel/src/review-log.ts',
    ].sort());
    for (const f of passes) expect(/^packages\/(mail|llm|vision|signals|aqeel|whatsapp)\//.test(f) || /\/read\//.test(f) || /\/sort\//.test(f), f).toBe(false);
  });
  it('no reader, mail, vision, model, signals, sorter or Aqeel module touches the learning code, the entry tables or the review writer\'s learn option', () => {
    const quarantined = (f: string) => /^packages\/(mail|llm|vision|signals|aqeel|whatsapp|storage)\//.test(f) || /^packages\/intake\/src\/(read|sort|inbox)\//.test(f) || /^packages\/sourcing\/src\/quote\//.test(f) || /^apps\/worker\//.test(f);
    expect(where(/learned_entry|entry_review|entry_use|suggestionFor|prepareLearning|LearnInput|noteAppliedEdit|learning\/(apply|entries|admin)/, quarantined)).toEqual([]);
    // the worker may run the daily idle pass (it creates and changes nothing but state), and nothing else of learning
    const w = where(/@spot\/kernel/, (f) => /^apps\/worker\//.test(f));
    for (const f of w) expect(/\b(recordReview|suggestionFor|prepareLearning|setKindTrusted|revokeEntry)\b/.test(text.get(path.join(root, f))!), f).toBe(false);
  });
});

describe('learned entries never go into a model prompt', () => {
  it('nothing under the learning code imports a model client, a vision reader, the network or a prompt', () => {
    const own = files.filter((f) => rel(f).startsWith(LEARNING));
    expect(own.length).toBeGreaterThanOrEqual(7);
    for (const f of own) {
      const t = text.get(f)!;
      expect(/@spot\/(llm|vision|signals|aqeel)|from\s+['"](?:anthropic|openai|@anthropic-ai)|readJson|JsonReader|\bfetch\(|prompts\//.test(t), rel(f)).toBe(false);
    }
  });
  it('a file that calls a model or builds a prompt does not mention learning at all', () => {
    const callers = files.filter((f) => /\.readJson\(/.test(text.get(f)!) && !rel(f).startsWith(LEARNING) && !/^(packages\/kernel\/src\/json-reader|packages\/llm\/)/.test(rel(f)));
    expect(callers.length).toBeGreaterThan(5);
    for (const f of callers) expect(/suggestionFor|learned_entry|entry_use|LearnInput|KIND_RULES|learning\//.test(text.get(f)!), rel(f)).toBe(false);
  });
  it('no package imports the API module that builds the suggestions (the web asks the API; the model never does)', () => {
    expect(where(/modules\/learning\//, (f) => !f.startsWith('apps/api/src/'))).toEqual([]);
  });
});

describe('Send, a sanctions decision and a manager\'s approval never consult an entry', () => {
  it('the send, sanctions and approval code does not read learning', () => {
    const guarded = (f: string) => /^apps\/api\/src\/modules\/(send|sanctions|approvals)\//.test(f) || /^packages\/(sanctions|quoting\/src\/(send|approval))\//.test(f);
    const list = files.map(rel).filter(guarded);
    expect(list.length).toBeGreaterThan(8);
    expect(where(/suggestionFor|learned_entry|entry_use|LearnInput|learning\/|KIND_RULES|guardEntry/, guarded)).toEqual([]);
  });
});
