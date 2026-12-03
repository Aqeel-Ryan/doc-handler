import { describe, expect, it } from 'vitest';
import { entryHash, parseListFile, parseCsv } from '../src/formats.ts';
import { parseXml, stripDoctype, XmlError, XML_LIMITS } from '../src/xml.ts';

const enc = (s: string) => new TextEncoder().encode(s);

describe('CSV', () => {
  const csv = [
    'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks',
    'A-1,individual,Mohammed Al Rashid,محمد الراشد,Abu Rashid|M. Rashid,QA,1970-01-01,P1234567;P7654321,"Said, in a note"',
    'A-2,vessel,Ocean Phantom,,,XX,,IMO9999990,',
    'A-3,company,"Zephyr ""Meridian"" Trading",,,,,,',
    ',,,,,,,,',
    'A-4,spaceship,Odd One,,,,,,',
    'A-1,individual,Duplicate Ref,,,,,,',
  ].join('\n');
  it('reads the columns, maps types, reports what it cannot use', () => {
    const r = parseListFile('csv', enc(csv));
    expect(r.entries.map((e) => [e.ref, e.type, e.name])).toEqual([['A-1', 'person', 'Mohammed Al Rashid'], ['A-2', 'vessel', 'Ocean Phantom'], ['A-3', 'organisation', 'Zephyr "Meridian" Trading'], ['A-4', 'other', 'Odd One']]);
    expect(r.entries[0]).toMatchObject({ nameAr: 'محمد الراشد', aliases: ['Abu Rashid', 'M. Rashid'], idNumbers: ['P1234567', 'P7654321'], remarks: 'Said, in a note', country: 'QA', dob: '1970-01-01' });
    expect(r.problems.map((p) => p.line)).toEqual([6, 7]);
  });
  it('no name column is refused with a plain sentence', () => {
    expect(parseListFile('csv', enc('a,b\n1,2')).problems[0]!.message).toMatch(/No name column/);
  });
  it('quoted fields and CRLF', () => { expect(parseCsv('a,"b\r\nc",d\r\n1,2,3')).toEqual([['a', 'b\r\nc', 'd'], ['1', '2', '3']]); });
});

describe('JSON', () => {
  it('an array, or { list_date, entries }, with arrays for aliases', () => {
    const r = parseListFile('json', enc(JSON.stringify({ list_date: '2026-11-01', entries: [{ ref: 'J1', type: 'entity', name: 'Acme Gulf', aliases: ['Acme', 'AG'], id_numbers: ['CR-100200'] }] })));
    expect(r.entries[0]).toMatchObject({ ref: 'J1', type: 'organisation', aliases: ['Acme', 'AG'], idNumbers: ['CR-100200'] });
    expect(r.detected.listDate).toBe('2026-11-01');
    expect(parseListFile('json', enc('not json')).problems[0]!.message).toMatch(/not valid JSON/);
  });
});

const UN = `<?xml version="1.0"?><CONSOLIDATED_LIST dateGenerated="2026-11-10T08:00:00.000Z"><INDIVIDUALS>
<INDIVIDUAL><DATAID>1</DATAID><REFERENCE_NUMBER>UN-1</REFERENCE_NUMBER><FIRST_NAME>Khalid</FIRST_NAME><SECOND_NAME>Hussein</SECOND_NAME><THIRD_NAME>Farouk</THIRD_NAME>
<INDIVIDUAL_ALIAS><ALIAS_NAME>K. Farouk</ALIAS_NAME></INDIVIDUAL_ALIAS><NATIONALITY><VALUE>Egypt</VALUE></NATIONALITY><INDIVIDUAL_DOCUMENT><NUMBER>X99887</NUMBER></INDIVIDUAL_DOCUMENT><COMMENTS1>Synthetic</COMMENTS1></INDIVIDUAL>
</INDIVIDUALS><ENTITIES><ENTITY><DATAID>2</DATAID><REFERENCE_NUMBER>UN-2</REFERENCE_NUMBER><FIRST_NAME>Northern Star Shipping</FIRST_NAME><ENTITY_ALIAS><ALIAS_NAME>Northstar</ALIAS_NAME></ENTITY_ALIAS></ENTITY></ENTITIES></CONSOLIDATED_LIST>`;
const SDN = `<sdnList xmlns="urn:x"><publshInformation><Publish_Date>11/12/2026</Publish_Date><Record_Count>2</Record_Count></publshInformation>
<sdnEntry><uid>501</uid><lastName>PHANTOM</lastName><firstName>OCEAN</firstName><sdnType>Vessel</sdnType><programList><program>TEST</program></programList><remarks>IMO 9999990</remarks><akaList><aka><lastName>GHOST</lastName></aka></akaList></sdnEntry>
<sdnEntry><uid>502</uid><lastName>NOBODY</lastName><sdnType>Individual</sdnType></sdnEntry><sdnEntry><uid>503</uid><sdnType>Entity</sdnType></sdnEntry></sdnList>`;

describe('the published XML layouts', () => {
  it('UN consolidated list', () => {
    const r = parseListFile('un_xml', enc(UN));
    expect(r.entries).toHaveLength(2);
    expect(r.entries[0]).toMatchObject({ ref: 'UN-1', type: 'person', name: 'Khalid Hussein Farouk', aliases: ['K. Farouk'], idNumbers: ['X99887'], country: 'Egypt' });
    expect(r.entries[1]).toMatchObject({ type: 'organisation', aliases: ['Northstar'] });
    expect(r.detected.listDate).toBe('2026-11-10');
  });
  it('OFAC SDN list', () => {
    const r = parseListFile('ofac_xml', enc(SDN));
    expect(r.entries.map((e) => [e.ref, e.type])).toEqual([['501', 'vessel'], ['502', 'person']]);
    expect(r.entries[0]).toMatchObject({ name: 'OCEAN PHANTOM', aliases: ['GHOST'], idNumbers: ['IMO9999990'] });
    expect(r.problems).toHaveLength(1);   // the nameless entry
    expect(r.detected.listDate).toBe('2026-11-12');
  });
  it('a file that is not the declared layout gives no entries and says what it is', () => {
    expect(parseListFile('ofac_xml', enc(UN)).problems[0]!.message).toMatch(/not the OFAC SDN list/);
    expect(parseListFile('un_xml', enc('<a><b></a>')).problems[0]!.message).toMatch(/well-formed/);
  });
});

describe('XML safety', () => {
  it('an entity-expansion ("billion laughs") payload expands nothing: the DOCTYPE is cut, the references stay as plain text', () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]><CONSOLIDATED_LIST><INDIVIDUALS><INDIVIDUAL><REFERENCE_NUMBER>1</REFERENCE_NUMBER><FIRST_NAME>&lol3;</FIRST_NAME></INDIVIDUAL></INDIVIDUALS></CONSOLIDATED_LIST>`;
    const r = parseListFile('un_xml', enc(bomb));
    expect(r.entries[0]!.name).toBe('&lol3;');
    expect(r.entries[0]!.name.length).toBeLessThan(20);
  });
  it('an external entity (XXE) reads no file and fetches nothing', () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd"><!ENTITY y SYSTEM "http://127.0.0.1:9/never">]><CONSOLIDATED_LIST><ENTITIES><ENTITY><REFERENCE_NUMBER>1</REFERENCE_NUMBER><FIRST_NAME>&x;&y;</FIRST_NAME></ENTITY></ENTITIES></CONSOLIDATED_LIST>`;
    const r = parseListFile('un_xml', enc(xxe));
    expect(r.entries[0]!.name).toBe('&x;&y;');
    expect(r.entries[0]!.name).not.toMatch(/root:/);
  });
  it('the DOCTYPE is removed whole, even with ">" and "]" inside a quoted value', () => {
    const s = stripDoctype(`<?xml version="1.0"?><!DOCTYPE a [<!ENTITY e "x]>y"> <!-- c -->]><a>t</a>`);
    expect(s).toBe('<?xml version="1.0"?><a>t</a>');
    expect(parseXml(`<!DOCTYPE a><a>1</a>`).text).toBe('1');
    expect(() => stripDoctype('<!DOCTYPE a [')).toThrow(XmlError);
  });
  it('only the standard entities and numeric references are decoded; CDATA is text', () => {
    expect(parseXml('<a>&amp;&lt;&#65;&#x42;&bogus;<![CDATA[<raw>]]></a>').text).toBe('&<AB&bogus;<raw>');
  });
  it('size caps: too many elements, too deep, too long are refused, not cut short', () => {
    expect(() => parseXml(`<a>${'<b/>'.repeat(XML_LIMITS.maxNodes + 1)}</a>`)).toThrow(/too many elements/);
    expect(() => parseXml('<a>'.repeat(XML_LIMITS.maxDepth + 2) + '</a>'.repeat(XML_LIMITS.maxDepth + 2))).toThrow(/too deeply/);
    expect(() => parseXml('x'.repeat(XML_LIMITS.maxChars + 1))).toThrow(/too large/);
  });
});

describe('entry hash', () => {
  const base = { type: 'person' as const, name: 'A B', nameAr: null, aliases: ['y', 'x'], country: 'QA', dob: null, idNumbers: ['2', '1'] };
  it('does not depend on the order of aliases or identifiers, and changes with any identifying field', () => {
    expect(entryHash(base)).toBe(entryHash({ ...base, aliases: ['x', 'y'], idNumbers: ['1', '2'] }));
    for (const change of [{ name: 'A C' }, { country: 'AE' }, { aliases: ['x'] }, { idNumbers: ['1'] }, { dob: '1970' }, { type: 'organisation' as const }, { nameAr: 'ب' }]) expect(entryHash({ ...base, ...change })).not.toBe(entryHash(base));
  });
});
