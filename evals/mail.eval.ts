// The mail readers on the 'mail-cases' fixtures (synthetic mails, rules + recorded model): whole flow replayed from cassettes; a case is right when it does what it did when recorded
// (fixtures/mail-cases/observed.json), the same check as packages/intake/test/mail-cases.unit.test.ts. Tasks: enquiry (all cases), mail-classify (cases where the classifier was asked), plain-request (cases read as a colleague's request).
import fs from 'node:fs';
import path from 'node:path';
import { PortResolver, type PortRow } from '../packages/kernel/src/index.ts';
import { CASES } from '../fixtures/mail-cases/index.ts';
import { runCase } from '../fixtures/mail-cases/run.ts';
import { ROWS } from '../packages/intake/test/fixtures/ports.ts';
import { pendingNote, replayReader, type Eval, type EvalResult } from './lib.ts';

type Obs = Record<string, { rules: { outcome: string }; withModel: { outcome: string; label: string | null; kind: string | null } | null }>;
const observed = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../fixtures/mail-cases/observed.json'), 'utf8')) as Obs;
const extra = (code: string, name: string, f = '12345---'): PortRow => ({ code, country: code.slice(0, 2), name, nameAscii: name, functions: f, iata: null, source: 'test' });
const resolver = new PortResolver([...ROWS, extra('CNNGB', 'Ningbo'), extra('PKKHI', 'Karachi'), extra('DEFRA', 'Frankfurt', '--345---'), extra('AEJEA', 'Jebel Ali')]).withHome('QA');

let cache: Promise<Array<{ id: string; ok: boolean; pending: boolean; tasks: string[]; classifierAsked: boolean; plain: boolean }>> | null = null;
const results = () => (cache ??= (async () => {
  const { spy } = replayReader();
  const out = [];
  for (const c of CASES) {
    const o = observed[c.id]!;
    const t = spy as unknown as { tasks: Set<string>; reset(): void; missing: number };
    t.reset();
    let ok = false, tasks: string[] = [], classifierAsked = false;
    try {
      const rules = await runCase(c, { reader: null, resolver });
      ok = rules.outcome === o.rules.outcome;
      if (o.withModel) {
        const full = await runCase(c, { reader: spy, resolver });
        classifierAsked = full.classifierAsked;
        ok = ok && full.outcome === o.withModel.outcome && full.label === o.withModel.label && full.kind === o.withModel.kind && !(full.classifierAsked && !full.classifierFailed && full.outcome === 'noise');
      }
      tasks = [...t.tasks];
    } catch { ok = false; }
    out.push({ id: c.id, ok, pending: t.missing > 0, tasks, classifierAsked, plain: tasks.includes('plain-request') });
  }
  return out;
})());
// a case whose model flow has no cassette for its shielded text is pending re-record: out of the total, named in the note
const of = (f: (r: Awaited<ReturnType<typeof results>>[number]) => boolean) => async (): Promise<EvalResult> => { const all = (await results()).filter(f), rs = all.filter((r) => !r.pending); return { passed: rs.filter((r) => r.ok).length, total: rs.length, note: pendingNote(all.length - rs.length) }; };

export const evals: Eval[] = [
  { name: 'enquiry', task: 'enquiry', what: 'every mail case, whole flow (rules, then the enquiry reader)', run: of(() => true) },
  { name: 'mail-classify', task: 'mail-classify', what: 'cases where the classifier was asked', run: of((r) => r.tasks.includes('mail-classify') || r.classifierAsked) },
  { name: 'plain-request', task: 'plain-request', what: 'cases read as a colleague\'s pasted request', run: of((r) => r.plain) },
];
