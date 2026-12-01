import { describe, expect, it } from 'vitest';
import { ERROR_CODES, errorCodeFor, STATUS_ERROR_CODES } from '../src/error-codes.ts';

describe('the stable error identifier', () => {
  it('uses the error\'s own plain reason or code first', () => {
    expect(errorCodeFor(402, { reason: 'plan_cancelled' })).toBe('plan_cancelled');
    expect(errorCodeFor(409, { code: 'incomplete', gaps: [] })).toBe('incomplete');
    expect(errorCodeFor(403, { reason: 'module_not_licensed', code: 'Some sentence.' })).toBe('module_not_licensed');
  });
  it('never takes a sentence (the message template) or an odd value as the identifier', () => {
    expect(errorCodeFor(400, { code: 'That email and password do not match.' })).toBe('bad_request');
    expect(errorCodeFor(404, { reason: 'Has Capitals' })).toBe('not_found');
    expect(errorCodeFor(403, { reason: 42 })).toBe('forbidden');
  });
  it('otherwise the status decides, and an unlisted status is bad_request (4xx) or server_error (5xx)', () => {
    expect(errorCodeFor(401, null)).toBe('unauthenticated');
    expect(errorCodeFor(429, {})).toBe('rate_limited');
    expect(errorCodeFor(418, {})).toBe('bad_request');
    expect(errorCodeFor(599, {})).toBe('server_error');
  });
  it('every documented identifier is a plain snake_case word, does not shadow a status default, and has a meaning', () => {
    for (const [k, v] of Object.entries(ERROR_CODES)) {
      expect(k).toMatch(/^[a-z][a-z0-9_]+$/);
      expect(Object.values(STATUS_ERROR_CODES)).not.toContain(k);
      expect(v.meaning.length).toBeGreaterThan(10);
      expect(errorCodeFor(v.status, { reason: k })).toBe(k);
    }
  });
});

describe('the integrator note lists exactly the documented identifiers', () => {
  it('docs/reference/API-ERRORS.md has a row for every code in ERROR_CODES and none that does not exist', async () => {
    const fs = await import('node:fs');
    const doc = fs.readFileSync(new URL('../../../docs/reference/API-ERRORS.md', import.meta.url), 'utf8');
    const listed = [...doc.matchAll(/^\| `([a-z0-9_]+)` \| (\d{3}) \|/gm)].map((m) => [m[1], Number(m[2])] as const);
    expect(listed.map(([k]) => k).sort()).toEqual(Object.keys(ERROR_CODES).sort());
    for (const [k, status] of listed) expect(ERROR_CODES[k!]!.status).toBe(status);
  });
});
