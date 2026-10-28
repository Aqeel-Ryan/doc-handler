import { describe, expect, it } from 'vitest';
import { dedupe, fmtBytes, isEmail, splitAddresses } from '../lib/addresses';

describe('address chips', () => {
  it('splits commas, semicolons and new lines, and keeps the address from "Name <address>"', () => {
    expect(splitAddresses('a@x.com, b@y.co; Ana Lopez <ana@z.org>\nc@d.ae')).toEqual(['a@x.com', 'b@y.co', 'ana@z.org', 'c@d.ae']);
    expect(splitAddresses('  ,, ')).toEqual([]);
  });
  it('validates', () => {
    for (const ok of ['a@b.co', 'first.last+tag@sub.example.com']) expect(isEmail(ok)).toBe(true);
    for (const bad of ['a', 'a@b', 'a@b.', '@b.com', 'a b@c.com', 'a@b.c', 'a@@b.com']) expect(isEmail(bad)).toBe(false);
  });
  it('drops repeats regardless of case; sizes read plainly', () => {
    expect(dedupe(['A@x.com', 'a@x.com', 'b@x.com'])).toEqual(['A@x.com', 'b@x.com']);
    expect(fmtBytes(500)).toBe('1 KB');
    expect(fmtBytes(2 * 1048576)).toBe('2.0 MB');
  });
});
