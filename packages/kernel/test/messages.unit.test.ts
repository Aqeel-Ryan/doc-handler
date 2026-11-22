import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs tool without types
import { catalog } from '../../../tools/dev/message-catalog.mjs';
import { MESSAGE_TEMPLATES } from '../src/message-catalog.ts';
import { codify } from '../src/messages.ts';

describe('message codes', () => {
  it('recognise a composed message by its template and return the pieces', () => {
    const t = MESSAGE_TEMPLATES.find((x) => /\{[a-z]/i.test(x) && x.length > 25)!;
    const filled = t.replace(/\{([A-Za-z0-9_]+)\}/g, (_m, n) => `<${n}>`);
    const c = codify(filled)!;
    expect(c.code).toBe(t);
    expect(Object.keys(c.params).length).toBeGreaterThan(0);
  });
  it('a message with no template is not coded', () => {
    expect(codify('No such thing was ever written in this system, honestly.')).toBeNull();
    expect(codify('')).toBeNull();
  });
  it('the catalogue is exactly what the source composes (run pnpm messages:generate after adding or changing a message)', () => {
    expect([...catalog().keys()].sort()).toEqual([...MESSAGE_TEMPLATES]);
  });
});
