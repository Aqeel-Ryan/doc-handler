import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchEntry, parseListFile, parseXml, XmlError } from '../src/sanctions/index.ts';

const fx = (f: string) => new Uint8Array(fs.readFileSync(path.resolve(import.meta.dirname, '../../../fixtures/sanctions', f)));

describe('the XML reader', () => {
  it('reads elements, attributes, CDATA, entities and namespaces; ignores comments; refuses broken XML', () => {
    const r = parseXml('<?xml version="1.0"?><!-- c --><a:root xmlns:a="u" id="1"><x>A &amp; B &#233; &#x41;</x><y><![CDATA[<raw & text>]]></y><z/></a:root>');
    expect(r.name).toBe('root'); expect(r.attrs.id).toBe('1');
    expect(r.children.map((c) => c.name)).toEqual(['x', 'y', 'z']);
    expect(r.children[0]!.text).toBe('A & B é A');
    expect(r.children[1]!.text).toBe('<raw & text>');
    for (const bad of ['<a><b></a>', '<a>', 'just text', '<a></a><', '']) expect(() => parseXml(bad), bad).toThrow(XmlError);
  });
  it('does not expand entities or follow a DOCTYPE', () => {
    const r = parseXml('<!DOCTYPE a [<!ENTITY x "BOOM"><!ENTITY y "&x;&x;&x;">]><a>&y; &x;</a>');
    expect(r.text).toBe('&y; &x;');
  });
});

describe('the UN consolidated list layout', () => {
  const p = parseListFile('sample-un.xml', fx('sample-un.xml'));
  it('is recognised, and the file states its own date', () => { expect(p.format).toBe('un-consolidated'); expect(p.detected).toMatchObject({ listDate: '2026-11-03', records: 4 }); });
  it('reads individuals (joined names, aliases incl. Arabic, passport, date of birth, nationality, CDATA remarks) and entities', () => {
    expect(p.entries.map((e) => e.ref)).toEqual(['SYN-UN-I.001', 'SYN-UN-E.001']);
    expect(p.entries[0]).toMatchObject({ kind: 'individual', name: 'Quentin Vandermeer', aliases: ['Q. Vandermeer', 'كوينتن فاندرمير'], idNumbers: ['SYN-PP-445566'], dob: '1975-03-04', country: 'Synthetica', remarks: 'SYNTHETIC TEST ENTRY & not a real person' });
    expect(p.entries[1]).toMatchObject({ kind: 'entity', name: 'Blue Meridian Shipping Company', aliases: ['Meridian Blue Marine'], country: 'Synthetica' });
  });
  it('reports a nameless entry and a repeated reference, row by row, and keeps the good ones', () => {
    expect(p.problems.map((x) => x.message)).toEqual([expect.stringMatching(/Entry 2 \(SYN-UN-I.002\) has no name/), expect.stringMatching(/Entry 3: the reference SYN-UN-I.001 appears twice/)]);
  });
  it('the Arabic alias lets an Arabic party name find the entry', () => {
    const e = { id: 'x', ref: p.entries[0]!.ref, kind: 'individual', name: p.entries[0]!.name, aliases: p.entries[0]!.aliases, idNumbers: p.entries[0]!.idNumbers, country: null };
    expect(matchEntry({ role: 'customer', name: 'كوينتن فاندرمير' }, e, 0.88)).toMatchObject({ matchedOn: 'alias', score: 1 });
  });
});

describe('the OFAC SDN layout', () => {
  const p = parseListFile('sdn.xml', fx('sample-ofac.xml'));
  it('is recognised, and the publish date (written MM/DD/YYYY) becomes a date', () => { expect(p.format).toBe('ofac-sdn'); expect(p.detected).toMatchObject({ listDate: '2026-11-04', records: 4 }); });
  it('reads individuals (first + last, aka), entities (lastName only), vessels (IMO from the remarks) and flags the aircraft with no name', () => {
    expect(p.entries.map((e) => `${e.ref}:${e.kind}`)).toEqual(['70001:individual', '70002:entity', '70003:vessel']);
    expect(p.entries[0]).toMatchObject({ name: 'Zephyr Meridian', aliases: ['Zafir Meridian', 'Z. Meridian'], idNumbers: ['SYN-OF-778899'], dob: '1981', country: 'Synthetica' });
    expect(p.entries[0]!.remarks).toMatch(/Programs: SYNTHETIC-PROGRAM \| SYNTHETIC TEST ENTRY & not a real person/);
    expect(p.entries[1]).toMatchObject({ name: 'NORTHERN HARBOUR TRADING FZE', idNumbers: ['SYN-REG-5501'] });
    expect(p.entries[2]).toMatchObject({ name: 'OCEAN PHANTOM II', idNumbers: ['IMO9876543'], country: 'Synthetica' });
    expect(p.problems.map((x) => x.message)).toEqual([expect.stringMatching(/Entry 4 \(70004\) has no name/)]);
  });
  it('a vessel is found by its IMO with or without the prefix, and an entity by a registration id', () => {
    const v = { id: 'v', ref: '70003', kind: 'vessel', name: p.entries[2]!.name, aliases: [], idNumbers: p.entries[2]!.idNumbers, country: null };
    expect(matchEntry({ role: 'vessel', name: 'MV Something Else', idNo: '9876543' }, v, 0.88)).toMatchObject({ matchedOn: 'id' });
    expect(matchEntry({ role: 'vessel', name: 'MV Something Else', idNo: 'IMO 9876543' }, v, 0.88)).toMatchObject({ matchedOn: 'id' });
    expect(matchEntry({ role: 'vessel', name: 'MV Something Else', idNo: '9876544' }, v, 0.88)).toBeNull();
  });
});

describe('files that are not a supported layout', () => {
  it('another XML, broken XML and an empty list say so plainly', () => {
    expect(parseListFile('x.xml', new TextEncoder().encode('<other><a/></other>')).problems[0]!.message).toMatch(/not a layout MARSA reads.*CONSOLIDATED_LIST.*sdnList/);
    expect(parseListFile('x.xml', new TextEncoder().encode('<sdnList><sdnEntry>')).problems[0]!.message).toMatch(/not well-formed/);
    expect(parseListFile('x.xml', new TextEncoder().encode('<CONSOLIDATED_LIST/>')).problems[0]!.message).toMatch(/no INDIVIDUAL or ENTITY/);
  });
  it('CSV and JSON still work and carry no detected date', () => {
    const csv = parseListFile('l.csv', new TextEncoder().encode('name\nSomeone Here\n'));
    expect(csv).toMatchObject({ format: 'csv', detected: { listDate: null } });
    expect(parseListFile('l.json', new TextEncoder().encode('[{"name":"A Person"}]')).format).toBe('json');
  });
});
