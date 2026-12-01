import { describe, expect, it } from 'vitest';
import { devOnlyLeaks } from '@marsa/access';

/** Runs in the normal suite, and again (by test-env.unit.test.ts) inside a shell that has every dev-only variable exported. It fails when one of them is set in the test environment. */
describe('the test environment', () => {
  it('has no dev-only variable set (COOKIE_INSECURE_DEV and the others in packages/access/src/dev-env.ts)', () => {
    expect(devOnlyLeaks(process.env)).toEqual([]);
  });
  it('is a test: NODE_ENV test, a *_test database, replay model mode and cassette OCR mode', () => {
    expect(process.env.NODE_ENV).toBe('test');
    expect(new URL(process.env.DATABASE_URL!).pathname).toMatch(/_test$/);
    if (process.env.MARSA_RECORD !== '1') { expect(process.env.LLM_MODE).toBe('replay'); expect(process.env.OCR_MODE).toBe('cassette'); }
  });
});
