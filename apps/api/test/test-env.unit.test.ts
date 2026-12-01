import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEV_ONLY_ENV, devOnlyLeaks } from '@marsa/access';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('dev-only variables cannot change a test result', () => {
  it('the leak check sees a variable that is set, and ignores an empty one (so the probe can fail)', () => {
    expect(devOnlyLeaks({ COOKIE_INSECURE_DEV: '1' })).toEqual(['COOKIE_INSECURE_DEV']);
    expect(devOnlyLeaks({ API_TOKENS: 'x', MAIL_DEBUG: '1', ALLOW_DEV_PASSWORD_RESET: 'yes' })).toEqual(['ALLOW_DEV_PASSWORD_RESET', 'API_TOKENS', 'MAIL_DEBUG']);
    expect(devOnlyLeaks({ COOKIE_INSECURE_DEV: '' })).toEqual([]);
    expect(devOnlyLeaks({})).toEqual([]);
  });

  it('a shell with every dev-only variable exported does not reach the tests: the probe passes under it (unit project)', () => {
    const polluted = Object.fromEntries(DEV_ONLY_ENV.map((k) => [k, '1']));
    const r = spawnSync(process.execPath, [path.join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--project', 'unit', 'apps/api/test/test-env-probe.unit.test.ts'], { cwd: root, env: { ...process.env, ...polluted }, encoding: 'utf8', timeout: 120_000 });
    expect(r.stdout + r.stderr).toMatch(/2 passed/);
    expect(r.status).toBe(0);
  });
});
