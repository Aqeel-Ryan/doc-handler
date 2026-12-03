import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { safeFrom } from '../lib/words';

/** The page after sign-in is a path on this site, never another host. */
describe('safeFrom, as used after sign-in', () => {
  it('keeps real paths', () => { for (const p of ['/', '/rfqs', '/rfqs?scope=all&tab=all', '/rfqs/abc-123']) expect(safeFrom(p, '/')).toBe(p); });
  it('turns every way of writing another host into the fallback', () => {
    for (const bad of ['//evil.example', '/\\evil.example/login', '/\\/evil.example', '\\\\evil.example', 'https://evil.example', 'http:evil.example', 'javascript:alert(1)', '/\tevil', '/\nevil', '', null, undefined, ' /x'])
      expect(safeFrom(bad as string | null | undefined, '/'), String(bad)).toBe('/');
  });
  it('a percent-encoded backslash stays a path on this site', () => {
    expect(new URL(safeFrom('/%5Cevil.example/login', '/'), 'https://app.example').origin).toBe('https://app.example');
  });
  it('the sign-in form uses it', () => { expect(fs.readFileSync(path.resolve(import.meta.dirname, '../components/features/auth/SignInForm.tsx'), 'utf8')).toMatch(/safeFrom\(next/); });
});
