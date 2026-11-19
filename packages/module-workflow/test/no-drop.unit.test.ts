import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('no mail is ignored without a reason', () => {
  it('every place the inbound flow ignores a mail says why (the type requires it; this keeps it that way)', () => {
    const src = readFileSync(new URL('../src/sales/inbox.ts', import.meta.url), 'utf8');
    const all = [...src.matchAll(/kind: 'ignored'/g)];
    expect(all.length).toBeGreaterThan(8);
    for (const m of all) expect(src.slice(m.index!, m.index! + 40), 'an ignored outcome with no reason').toMatch(/^kind: 'ignored'[,;] reason/);
  });
});
