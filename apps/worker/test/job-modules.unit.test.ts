import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JOB_MODULES, TIMER_MODULES } from '../src/job-modules.ts';

/** Every scheduled job and timer of the worker declares a module (or Core), and a module's job only runs for companies that have it. */
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const read = (f: string) => fs.readFileSync(path.join(src, f), 'utf8');
const files = fs.readdirSync(src).filter((f) => f.endsWith('.ts'));
const jobsIn = (text: string) => [...text.matchAll(/export async function (\w+Everywhere)\b/g)].map((m) => m[1]!);
const bodyOf = (text: string, name: string) => { const i = text.indexOf(`export async function ${name}`); const j = text.indexOf('\n}\n', i); return text.slice(i, j); };

/** Pure: jobs found in the source that the registry does not list. */
export const missing = (found: string[], registry: Record<string, unknown>) => found.filter((j) => !(j in registry));

describe('worker jobs declare a module', () => {
  const all = files.flatMap((f) => jobsIn(read(f)).map((j) => ({ job: j, file: f })));
  it('found the jobs', () => expect(all.length).toBeGreaterThan(10));
  it('every pass over the companies is listed', () => expect(missing(all.map((x) => x.job), JOB_MODULES)).toEqual([]));
  it('every pass main.ts runs is listed', () => expect(missing([...read('main.ts').matchAll(/await (\w+Everywhere)\(/g)].map((m) => m[1]!), JOB_MODULES)).toEqual([]));
  it('every timer in main.ts is listed', () => expect(missing([...read('main.ts').matchAll(/const (\w+Timer)\b/g)].map((m) => m[1]!), TIMER_MODULES)).toEqual([]));
  it('a module job selects only the companies that have the module; a Core job selects every active company', () => {
    for (const { job, file } of all) {
      const body = bodyOf(read(file), job);
      const m = JOB_MODULES[job]!;
      if (m === 'core') expect(/entitledTenants\(/.test(body), `${job} is Core but filters by module`).toBe(false);
      else expect(body.includes(`entitledTenants(deps, '${m}')`), `${job} must run only for companies with ${m}`).toBe(true);
    }
  });
  it('the checker reports a job nobody declared (a temporary fixture)', () => {
    expect(missing(['fooEverywhere'], JOB_MODULES)).toEqual(['fooEverywhere']);
    expect(jobsIn('export async function fooEverywhere(deps) {}')).toEqual(['fooEverywhere']);
  });
});
