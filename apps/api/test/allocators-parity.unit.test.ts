import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALLOCATORS } from '@marsa/module-workflow';

/**
 * The web asks GET /sales/managers only of people the server will answer (apps/web/lib/roles.ts, mayAllocateEnquiry), so a page view of a Sales job by anyone
 * else does not make the server write a refusal to the audit log. The two role lists must not drift. The web file is read as text because the API's compiler
 * settings cannot import the web's source (it uses bundler-style imports).
 */
describe('who may allocate an enquiry', () => {
  it('the web list is the server list', () => {
    const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/lib/roles.ts'), 'utf8');
    const body = /ALLOCATOR_ROLES: readonly string\[\] = \[([^\]]*)\]/.exec(src)?.[1];
    expect(body, 'ALLOCATOR_ROLES not found in apps/web/lib/roles.ts').toBeTruthy();
    const web = [...body!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
    expect(web).toEqual([...ALLOCATORS].sort());
  });
});
