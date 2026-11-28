import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { registerLimitPerHour, signInLimitPer10Min } from '../src/common/limits.ts';

/** The sign-in and sign-up limits are the same in production whatever the environment says; they are relaxed only where the variables are set on purpose (tests, the E2E stack). */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
describe('production values', () => {
  const prod = { NODE_ENV: 'production' };
  it('20 sign-in attempts per 10 minutes and 5 sign-ups per hour', () => {
    expect(signInLimitPer10Min(prod)).toBe(20);
    expect(registerLimitPerHour(prod)).toBe(5);
  });
  it('the variables that relax them are ignored in production', () => {
    const relaxed = { ...prod, SIGNIN_LIMIT_PER_10_MIN: '100000', REGISTER_LIMIT_PER_HOUR: '100000' };
    expect(signInLimitPer10Min(relaxed)).toBe(20);
    expect(registerLimitPerHour(relaxed)).toBe(5);
  });
  it('outside production they can be raised, and a broken value falls back to the production one', () => {
    expect(signInLimitPer10Min({ SIGNIN_LIMIT_PER_10_MIN: '80' })).toBe(80);
    expect(signInLimitPer10Min({})).toBe(20);
    expect(signInLimitPer10Min({ SIGNIN_LIMIT_PER_10_MIN: 'many' })).toBe(20);
    expect(registerLimitPerHour({ REGISTER_LIMIT_PER_HOUR: '1000' })).toBe(1000);
  });
});
describe('where the limits are relaxed', () => {
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (['node_modules', '.next', '.git', '.report', '.results', 'dist'].includes(e.name) ? [] : e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  it('only test setups and the E2E stack set them; no deploy or example file does', () => {
    const setters = files(root).filter((f) => /\.(ts|tsx|js|json|ya?ml|env|example|md)$/.test(f) && !f.includes('docs/')).filter((f) => /^(?!\s*(#|\/\/|\*)).*(SIGNIN_LIMIT_PER_10_MIN|REGISTER_LIMIT_PER_HOUR)\s*[:=]/m.test(fs.readFileSync(f, 'utf8')));
    const rel = setters.map((f) => path.relative(root, f)).filter((f) => !f.includes('/test/') && !f.endsWith('.test.ts'));
    expect(rel.sort()).toEqual(['e2e/run.ts', 'tools/dev/vitest.setup.ts']);
  });
});
