import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The eval gate (evals/run.ts) must fail when a score falls, when a score disappears, when the number of cases shrinks, and when a recording is removed. Each case runs the real runner
// against a COPY of the baseline (EVALS_BASELINE) and the scoreboard in a temporary folder; nothing in evals/ is changed. No model, no network.
const root = path.resolve(import.meta.dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
type B = { scores: Record<string, { passed: number; total: number; score: number | null }> } & Record<string, unknown>;
const base = JSON.parse(fs.readFileSync(path.join(root, 'evals/BASELINE.json'), 'utf8')) as B;
const run = (mut: (b: B) => void, env: Record<string, string> = {}, args: string[] = []) => {
  const b = structuredClone(base); mut(b);
  const f = path.join(tmp, `b-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify(b));
  return spawnSync('pnpm', ['exec', 'tsx', 'evals/run.ts', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, EVALS_NO_GIT: '1', EVALS_BASELINE: f, EVALS_SCOREBOARD: path.join(tmp, 'board.json'), ...env } });
};
const out = (r: ReturnType<typeof run>) => `${r.stdout}\n${r.stderr}`;

describe('the eval gate', () => {
  it('passes on the real baseline', () => { const r = run(() => undefined); expect(r.status, out(r)).toBe(0); }, 60_000);
  it('fails when a score is lower than the baseline', () => {
    const r = run((b) => { b.scores['aqeel-answer'] = { passed: 122, total: 122, score: 1 }; });   // aqeel-answer replays 120/122 (round 3.3)
    expect(r.status).toBe(1); expect(out(r)).toMatch(/aqeel-answer: score fell/);
  }, 60_000);
  it('fails when the number of cases shrinks even if the fraction is the same', () => {
    const r = run((b) => { b.scores['customer-answer'] = { passed: 41, total: 41, score: 1 }; });
    expect(r.status).toBe(1); expect(out(r)).toMatch(/customer-answer: the number of cases fell from 41 to 40/);
  }, 60_000);
  it('fails when a score disappears (an eval that had one now has none)', () => {
    // since round 3.3 every eval has a score: remove the held-out recordings so its score disappears (every partner-quote recording; the held-out set has no rules-only pass)
    const r = run(() => undefined, { LLM_CASSETTE_DIR: copyWithout('partner-quote-') });
    expect(r.status).toBe(1); expect(out(r)).toMatch(/partner-quote-heldout: had \d+\/25 and now has no score/);
  }, 60_000);
  it('fails when an eval of the baseline no longer runs', () => {
    const r = run((b) => { b.scores['an-eval-that-was-removed'] = { passed: 3, total: 3, score: 1 }; });
    expect(r.status).toBe(1); expect(out(r)).toMatch(/an-eval-that-was-removed: is in the baseline and no longer runs/);
  }, 60_000);
  it('every eval of the baseline has a score since the round 3.3 re-recording (no "pending" is allowed in the gate)', () => { for (const [k, v] of Object.entries(base.scores)) expect(v.score, k).not.toBeNull(); });
  const cassettes = path.join(root, 'fixtures/llm-cassettes');
  const copyWithout = (prefix: string) => {
    const d = fs.mkdtempSync(path.join(tmp, 'cass-'));
    const files = fs.readdirSync(cassettes).filter((f) => f.endsWith('.json'));
    for (const f of files) fs.copyFileSync(path.join(cassettes, f), path.join(d, f));
    const gone = files.filter((f) => f.startsWith(prefix));
    expect(gone.length).toBeGreaterThan(0);
    for (const f of gone) fs.rmSync(path.join(d, f));   // every recording of the task: at least one case that needed one is certain to miss
    return d;
  };
  it('fails when a recording is removed (every customer-answer recording: its cases can no longer be replayed)', () => {
    const r = run(() => undefined, { LLM_CASSETTE_DIR: copyWithout('customer-answer-') });
    // since the name shield (round 3.3) a case with no recording is pending re-record (out of the total), so the gate says the cases fell, or the score is gone
    expect(r.status, out(r)).toBe(1); expect(out(r)).toMatch(/customer-answer: (score fell|the number of cases fell|had \d+\/\d+ and now has no score)/);
  }, 60_000);
  it('fails when a recording is removed (every partner-quote recording: the cases drop out of the total)', () => {
    const r = run(() => undefined, { LLM_CASSETTE_DIR: copyWithout('partner-quote-') });
    expect(r.status, out(r)).toBe(1); expect(out(r)).toMatch(/partner-quote(-fresh)?: (the number of cases fell|score fell|had \d+\/\d+ and now has no score)/);
  }, 60_000);
  it('--accept needs a reason, and stores it', () => {
    expect(run(() => undefined, {}, ['--accept']).status).toBe(2);
    const f = path.join(tmp, 'accepted.json');
    const r = spawnSync('pnpm', ['exec', 'tsx', 'evals/run.ts', '--accept', '--reason', 'gate test'], { cwd: root, encoding: 'utf8', env: { ...process.env, EVALS_NO_GIT: '1', EVALS_BASELINE: f, EVALS_SCOREBOARD: path.join(tmp, 'board2.json') } });
    expect(r.status, out(r)).toBe(0);
    expect((JSON.parse(fs.readFileSync(f, 'utf8')) as { reason: string }).reason).toBe('gate test');
  }, 60_000);
});

describe('evals/ stays a replay', () => {
  const dir = path.join(root, 'evals');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'));
  it('nothing imports a database, mail, send or live-model module; "live"/"record" modes and the key name appear only in run.ts (which forces replay)', () => {
    for (const f of files) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');
      const imports = [...t.matchAll(/from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2] ?? '');
      for (const i of imports) expect(i, `${f} imports ${i}`).not.toMatch(/packages\/(db|mail|access|storage)\/|@spot\/(db|mail|access|storage)|imap|smtp|nodemailer|\/send|anthropic|record\.ts|capped|from-env/i);
      if (f !== 'run.ts') { expect(t, f).not.toMatch(/ANTHROPIC_API_KEY|SPOT_RECORD|mode:\s*['"](live|record|fill|fallback)['"]/); }
    }
  });
});
