import { describe, expect, it } from 'vitest';
import { checksumOf, verifyChecksums } from '../src/migrate.ts';

describe('migration checksums (applied migrations are never edited)', () => {
  const files = new Map([['0001_a.sql', 'CREATE TABLE a ();'], ['0002_b.sql', 'CREATE TABLE b ();']]);
  it('matching checksums pass', () => {
    const rec = new Map([['0001_a.sql', checksumOf('CREATE TABLE a ();')], ['0002_b.sql', checksumOf('CREATE TABLE b ();')]]);
    expect(verifyChecksums(rec, files)).toEqual({ changed: [], adopt: [] });
  });
  it('an applied migration whose text changed is reported', () => {
    const rec = new Map([['0001_a.sql', checksumOf('CREATE TABLE a ();')], ['0002_b.sql', checksumOf('CREATE TABLE b (x int);')]]);
    expect(verifyChecksums(rec, files).changed).toEqual(['0002_b.sql']);
  });
  it('one applied before checksums existed is adopted, not failed', () => {
    expect(verifyChecksums(new Map([['0001_a.sql', null]]), files)).toEqual({ changed: [], adopt: ['0001_a.sql'] });
  });
  it('a whitespace-only edit still counts as an edit', () => {
    expect(checksumOf('x ')).not.toBe(checksumOf('x'));
    expect(verifyChecksums(new Map([['0001_a.sql', checksumOf('CREATE TABLE a (); ')]]), files).changed).toEqual(['0001_a.sql']);
  });
  it('a file that is not on disk any more is left to a human', () => {
    expect(verifyChecksums(new Map([['0009_gone.sql', 'abc']]), files)).toEqual({ changed: [], adopt: [] });
  });
});
