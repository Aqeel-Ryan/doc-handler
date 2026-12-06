import { describe, expect, it } from 'vitest';
import { domainOf, nameKey, nameSimilarity, similarNamePairs } from '../src/duplicates.ts';

describe('possible duplicates: names', () => {
  it('legal words and punctuation do not make a different company', () => {
    expect(nameKey('ABC Trading LLC')).toBe('abc');
    expect(nameSimilarity('ABC Trading', 'ABC Trading LLC')).toBe(1);
    expect(nameSimilarity('ABC Trdg', 'ABC Trading L.L.C.')).toBe(1);
    expect(nameSimilarity('Al-Noor Co.', 'Al Noor Company')).toBe(1);
  });
  it('one typo in a long name is flagged, a different name is not', () => {
    expect(nameSimilarity('Zebrafinch Imports', 'Zebrafinch Importz')).toBeGreaterThan(0);
    expect(nameSimilarity('Zebrafinch Imports', 'Zebrafinch Exports')).toBe(0);
    expect(nameSimilarity('Gulf Star', 'Gulf Moon')).toBe(0);
    expect(nameSimilarity('Han River', 'Seaway Lines')).toBe(0);
  });
  it('two or more words all inside the other name is a weaker flag', () => {
    expect(nameSimilarity('Han River Shipping', 'Han River')).toBe(0.8);
    expect(nameSimilarity('DHL', 'DHL Global Forwarding')).toBe(0);   // one word alone is not enough
  });
  it('pairs are found inside blocks and each pair once', () => {
    const p = similarNamePairs([{ id: '1', name: 'ABC Trading' }, { id: '2', name: 'ABC Trading LLC' }, { id: '3', name: 'Other Co' }]);
    expect(p).toEqual([{ a: '1', b: '2', score: 1 }]);
  });
  it('a domain is read from an address', () => {
    expect(domainOf('Ali@Acme.example')).toBe('acme.example');
    expect(domainOf('nope')).toBeNull();
  });
});
