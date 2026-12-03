import { describe, expect, it } from 'vitest';
import { PortResolver, type PortRow } from '@spot/kernel';
import { PARTNER_TEMPLATE_CSV, parsePartnerCsv, readModes } from '../src/service/index.ts';

const ROWS: PortRow[] = [
  { code: 'CNSGH', country: 'CN', name: 'Shanghai', functions: '1-------' }, { code: 'QAHMD', country: 'QA', name: 'BGN/PCGN1956 - HAMAD', functions: '1-------' },
  { code: 'QADOH', country: 'QA', name: 'Doha', functions: '1--45---' }, { code: 'DEFRA', country: 'DE', name: 'Frankfurt', functions: '1--45---' },
  { code: 'USPOR', country: 'US', name: 'Portland', functions: '1-------' }, { code: 'USPRT', country: 'US', name: 'Portland', functions: '1-------' },
];
const ports = new PortResolver(ROWS);
const H = 'partner,email,kind,country,language,contact,origin_country,origin_port,destination_country,destination_port,mode';

describe('the partner CSV: read, never guessed, reported by line', () => {
  it('the template parses clean: every kind and every mode', () => {
    // the template names Busan and the airport DOH, which this tiny port list does not hold: they are written as codes here
    const noPorts = parsePartnerCsv(PARTNER_TEMPLATE_CSV.replace(/Busan/g, 'KRPUS').replace(/,DOH,/, ',QADOH,'));
    expect(noPorts.problems).toEqual([]);
    expect(new Set(noPorts.rows.map((x) => x.kind))).toEqual(new Set(['agent', 'shipping_line', 'airline', 'haulier', 'co_loader']));
    expect(new Set(noPorts.rows.map((x) => x.mode))).toEqual(new Set(['LCL', 'FCL', 'AIR', 'FTL', 'LTL']));
  });

  it('kind words and their synonyms', () => {
    const kinds = ['agent', 'overseas agent', 'Carrier', 'line', 'shipping line', 'nvocc', 'airline', 'GSA', 'trucker', 'haulage', 'haulier', 'consolidator', 'co-loader', 'co_loader'];
    const csv = [H, ...kinds.map((k, i) => `P${i},p${i}@x.example,${k},,,,,,,,`)].join('\n');
    const r = parsePartnerCsv(csv);
    expect(r.problems).toEqual([]);
    expect(r.rows.map((x) => x.kind)).toEqual(['agent', 'agent', 'shipping_line', 'shipping_line', 'shipping_line', 'nvocc', 'airline', 'airline', 'haulier', 'haulier', 'haulier', 'co_loader', 'co_loader', 'co_loader']);
  });

  it('modes: each of the five, blank/ALL/BOTH = every mode, lists make one route each, sea and road words', () => {
    expect(readModes('')).toEqual({ modes: null });
    expect(readModes('ALL')).toEqual({ modes: null });
    expect(readModes('both')).toEqual({ modes: null });
    expect(readModes('FCL/LCL')).toEqual({ modes: ['FCL', 'LCL'] });
    expect(readModes('sea')).toEqual({ modes: ['FCL', 'LCL'] });
    expect(readModes('road')).toEqual({ modes: ['FTL', 'LTL'] });
    expect(readModes('AIR')).toEqual({ modes: ['AIR'] });
    expect('error' in readModes('rail')).toBe(true);
    const r = parsePartnerCsv([H, 'Han,h@x.example,agent,KR,en,,KR,,QA,,FCL/LCL', 'Han,h@x.example,agent,KR,en,,KR,,QA,,'].join('\n'));
    expect(r.rows.map((x) => x.mode)).toEqual(['FCL', 'LCL', null]);
  });

  it('countries by ISO-2 or by name; a port by UN/LOCODE or by an unambiguous name; the language and the contact are kept', () => {
    const r = parsePartnerCsv([H, 'Sino Lines,a@sino.example;b@sino.example,shipping line,China,ar,Mr Li,cn,Shanghai,Qatar,QAHMD,FCL'].join('\n'), ports);
    expect(r.problems).toEqual([]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'Sino Lines', kind: 'shipping_line', country: 'CN', language: 'ar', contact: 'Mr Li', emails: ['a@sino.example', 'b@sino.example'], origin_country: 'CN', origin_locode: 'CNSGH', destination_country: 'QA', destination_locode: 'QAHMD', mode: 'FCL' });
  });

  it('an AIR route reads an airport by its code', () => {
    const r = parsePartnerCsv([H, 'Sky,s@sky.example,airline,DE,en,,DE,FRA,QA,DOH,AIR'].join('\n'), ports);
    expect(r.problems).toEqual([]);
    expect(r.rows[0]).toMatchObject({ origin_locode: 'DEFRA', destination_locode: 'QADOH', mode: 'AIR' });
  });

  it('a port that is unknown, ambiguous, or in the wrong country is a problem for that line, never a silent country-wide route', () => {
    const csv = [H,
      'A,a@x.example,agent,,,,CN,Atlantis,QA,,FCL',           // line 2: unknown name
      'B,b@x.example,agent,,,,US,Portland,QA,,FCL',            // line 3: two Portlands
      'C,c@x.example,agent,,,,CN,QAHMD,QA,,FCL',               // line 4: a Qatari port as a Chinese origin
      'D,d@x.example,agent,,,,CN,CNSGH,QA,QAHMD,FCL'].join('\n'); // line 5: fine
    const r = parsePartnerCsv(csv, ports);
    expect(r.rows.map((x) => x.name)).toEqual(['D']);
    expect(r.problems.map((p) => p.line)).toEqual([2, 3, 4]);
    expect(r.problems[0]!.message).toMatch(/Atlantis.*not a place we know/);
    expect(r.problems[1]!.message).toMatch(/Portland.*more than one place.*UN\/LOCODE/);
    expect(r.problems[2]!.message).toMatch(/in QA, not in CN|QA, not CN|QA, not in CN/);
  });

  it('without a port directory only a UN/LOCODE is accepted as a port', () => {
    const r = parsePartnerCsv([H, 'A,a@x.example,agent,,,,CN,Shanghai,QA,,FCL', 'B,b@x.example,agent,,,,CN,CNSGH,QA,,FCL'].join('\n'));
    expect(r.rows.map((x) => x.name)).toEqual(['B']);
    expect(r.problems).toHaveLength(1);
  });

  it('bad rows are reported by the line of the file (blank lines counted) and the rest still reads', () => {
    const csv = [H, '', 'NoMail,,agent,,,,CN,,QA,,FCL', 'BadMail,nope,agent,,,,CN,,QA,,FCL', ',x@x.example,agent,,,,CN,,QA,,FCL', 'BadKind,k@x.example,spaceship,,,,CN,,QA,,FCL', 'BadLang,l@x.example,agent,,fr,,CN,,QA,,FCL',
      'BadCountry,c@x.example,agent,,,,Narnia,,QA,,FCL', 'BadMode,m@x.example,agent,,,,CN,,QA,,rail', 'OnlyOrigin,o@x.example,agent,,,,CN,,,,FCL', 'Good,g@x.example,agent,,,,CN,,QA,,FCL'].join('\n');
    const r = parsePartnerCsv(csv);
    expect(r.rows.map((x) => x.name)).toEqual(['Good']);
    expect(r.problems.map((p) => p.line)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('a partner with no route columns filled is a partner only; the header must have partner and email', () => {
    const r = parsePartnerCsv([H, 'Plain Partner,p@x.example,agent,,,,,,,,'].join('\n'));
    expect(r.rows[0]).toMatchObject({ name: 'Plain Partner', origin_country: null, destination_country: null, mode: null });
    expect(parsePartnerCsv('name,kind\nA,agent').problems[0]!.message).toMatch(/email/);
    expect(parsePartnerCsv('').problems[0]!.line).toBe(1);
  });

  it('semicolon files, quoted cells, a BOM and the Arabic header names', () => {
    const csv = '﻿الشريك;البريد;النوع;الدولة;اللغة;دولة المنشأ;دولة الوصول;الوضع\n"Al Noor; Agency";noor@x.example;وكيل;QA;عربي;AE;QA;FCL';
    const r = parsePartnerCsv(csv);
    expect(r.problems).toEqual([]);
    expect(r.rows[0]).toMatchObject({ name: 'Al Noor; Agency', kind: 'agent', language: 'ar', origin_country: 'AE', destination_country: 'QA', mode: 'FCL' });
  });
});
