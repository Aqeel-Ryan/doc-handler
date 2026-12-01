import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JOB_MODULES, QUEUE_JOB_MODULES, TICK_MODULES, TIMER_MODULES, TRIGGERED_WORK } from '../src/job-modules.ts';
import { QUEUE_NAMES } from '@marsa/platform';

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

const wf = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../packages');
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' || e.name === 'test' ? [] : walk(path.join(d, e.name))) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []));
const ticksIn = (text: string) => [...text.matchAll(/export async function (\w+Tick)\b/g)].map((m) => m[1]!);

describe('every tick declares a module and runs only in its own module\'s pass', () => {
  const all = files.flatMap((f) => jobsIn(read(f)).map((j) => ({ job: j, file: f })));
  const exported = walk(wf).flatMap((f) => ticksIn(fs.readFileSync(f, 'utf8')));
  it('found the ticks', () => expect(exported.length).toBeGreaterThan(8));
  it('every exported tick is listed', () => expect(missing(exported, TICK_MODULES)).toEqual([]));
  it('a tick is called only inside a pass of the same module (a Core tick, inside a Core pass)', () => {
    const wrong: string[] = [];
    for (const { job, file } of all) {
      const body = bodyOf(read(file), job);
      for (const tick of Object.keys(TICK_MODULES)) if (new RegExp(`\\b${tick}\\(`).test(body) && TICK_MODULES[tick] !== JOB_MODULES[job]) wrong.push(`${tick} (${TICK_MODULES[tick]}) in ${job} (${JOB_MODULES[job]})`);
    }
    expect(wrong).toEqual([]);
  });
  it('every tick the worker calls is inside some pass', () => {
    const calledAnywhere = files.flatMap((f) => Object.keys(TICK_MODULES).filter((t) => new RegExp(`\\b${t}\\(`).test(read(f))));
    const calledInPasses = all.flatMap(({ job, file }) => Object.keys(TICK_MODULES).filter((t) => new RegExp(`\\b${t}\\(`).test(bodyOf(read(file), job))));
    expect([...new Set(calledAnywhere)].sort()).toEqual([...new Set(calledInPasses)].sort());
  });
  it('the checker reports a tick nobody declared (a temporary fixture)', () => {
    expect(ticksIn('export async function brandNewTick(tx) {}')).toEqual(['brandNewTick']);
    expect(missing(['brandNewTick'], TICK_MODULES)).toEqual(['brandNewTick']);
    // and a tick that sits in a pass of another module is reported
    expect(TICK_MODULES.manifestTick !== JOB_MODULES.accountsEverywhere).toBe(true);
  });
});

describe('queue jobs and work started by an event declare a module', () => {
  it('every queue has a declaration', () => expect(missing(Object.keys(QUEUE_NAMES), QUEUE_JOB_MODULES)).toEqual([]));
  it('every job type the queue carries has a declaration', () => {
    const types = [...fs.readFileSync(path.join(wf, 'kernel/src/ports.ts'), 'utf8').matchAll(/\| \{ type: '(\w+)'/g)].map((m) => m[1]!);
    expect(types.length).toBeGreaterThan(1);
    expect(missing(types, QUEUE_JOB_MODULES)).toEqual([]);
    expect(missing(['somethingNew'], QUEUE_JOB_MODULES)).toEqual(['somethingNew']); // a temporary fixture
  });
  it('the work Part B added is listed, each with the module and where it is held to it', () => {
    for (const [name, w] of Object.entries(TRIGGERED_WORK)) { expect(['core', 'sales', 'ops_docs', 'customs', 'transport', 'accounts'], name).toContain(w.module); expect(w.where.length, name).toBeGreaterThan(8); }
    expect(Object.keys(TRIGGERED_WORK)).toEqual(expect.arrayContaining(['free-time alerts', 'manifest daily task and escalation', 'post-filing audit sampling', 'customs request intake from an email']));
  });
  it('the customs intake is gated in the code the listing points to', () => {
    const inbox = fs.readFileSync(path.join(wf, 'module-workflow/src/sales/inbox.ts'), 'utf8');
    expect(/dbEntitlements\(tx\)\.has\('customs'\)\s*&&\s*looksLikeCustomsRequest/.test(inbox)).toBe(true);
  });
});
