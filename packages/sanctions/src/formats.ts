import { createHash } from 'node:crypto';
import { kid, kidText, kids, parseXml, txt, XmlError, type XNode } from './xml.ts';

/**
 * Reading a list file the company brings (Spot ships no list). Formats: CSV, JSON, the UN Security Council Consolidated List (XML) and the OFAC SDN list (XML).
 * Every reader returns the entries it could read and a per-entry report of the ones it could not (never a silent skip). The XML layouts also give the list date the file states.
 */
export const LIST_FORMATS = ['csv', 'json', 'un_xml', 'ofac_xml'] as const;
export type ListFormat = (typeof LIST_FORMATS)[number];
export const ENTRY_TYPES = ['person', 'organisation', 'vessel', 'other'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export interface EntryInput { ref: string; type: EntryType; name: string; nameAr: string | null; aliases: string[]; country: string | null; dob: string | null; idNumbers: string[]; remarks: string | null }
export interface ListProblem { line: number; message: string }
export interface ParsedList { format: ListFormat; entries: EntryInput[]; problems: ListProblem[]; detected: { listDate: string | null; version: string | null; records: number | null } }

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
const isoDate = (s: string): string | null => {
  const t = s.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t); // OFAC writes MM/DD/YYYY
  return m ? `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}` : null;
};

/** sha256 over the fields that identify the party: a change to any of them is a changed entry (so a decision made on the old entry is asked again). Remarks are not part of it. */
export function entryHash(e: Pick<EntryInput, 'type' | 'name' | 'nameAr' | 'aliases' | 'country' | 'dob' | 'idNumbers'>): string {
  const t = (s: string | null | undefined) => (s ?? '').normalize('NFKC').trim();
  const sorted = (xs: string[]) => uniq(xs.map(t)).sort();
  return createHash('sha256').update(JSON.stringify([e.type, t(e.name), t(e.nameAr), sorted(e.aliases), t(e.country), t(e.dob), sorted(e.idNumbers)])).digest('hex');
}

// ── CSV ──

/** RFC 4180-ish: quoted fields, doubled quotes, commas or semicolons inside quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

type Col = 'ref' | 'type' | 'name' | 'name_ar' | 'aliases' | 'country' | 'dob' | 'id_numbers' | 'remarks';
const HEADERS: Record<string, Col> = {
  ref: 'ref', reference: 'ref', id: 'ref', uid: 'ref', 'list id': 'ref', 'entry id': 'ref',
  name: 'name', 'full name': 'name', 'primary name': 'name', 'name en': 'name', 'name english': 'name',
  'name ar': 'name_ar', 'name arabic': 'name_ar', 'arabic name': 'name_ar',
  type: 'type', kind: 'type', 'entity type': 'type',
  alias: 'aliases', aliases: 'aliases', aka: 'aliases', 'also known as': 'aliases',
  country: 'country', nationality: 'country',
  dob: 'dob', 'date of birth': 'dob', birth: 'dob',
  'id numbers': 'id_numbers', 'id number': 'id_numbers', ids: 'id_numbers', identifiers: 'id_numbers', passport: 'id_numbers', 'registration number': 'id_numbers', imo: 'id_numbers',
  remarks: 'remarks', notes: 'remarks', programme: 'remarks', program: 'remarks',
};
const TYPES: Record<string, EntryType> = { individual: 'person', person: 'person', entity: 'organisation', company: 'organisation', organisation: 'organisation', organization: 'organisation', vessel: 'vessel', ship: 'vessel', other: 'other' };
const split = (v: string | undefined) => (v ?? '').split(/[|;]/).map((x) => x.trim()).filter(Boolean);
const hkey = (h: string) => h.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

export function parseListCsv(grid: string[][]): { entries: EntryInput[]; problems: ListProblem[] } {
  const problems: ListProblem[] = [];
  const entries: EntryInput[] = [];
  const header = grid[0];
  if (!header) return { entries, problems: [{ line: 1, message: 'The file is empty.' }] };
  const col: Partial<Record<Col, number>> = {};
  header.forEach((h, i) => { const k = HEADERS[hkey(h)]; if (k && col[k] === undefined) col[k] = i; });
  if (col.name === undefined && col.name_ar === undefined) return { entries, problems: [{ line: 1, message: 'No name column. Use a header called name (and optionally ref, type, name_ar, aliases, country, dob, id_numbers, remarks).' }] };
  const seen = new Set<string>();
  grid.slice(1).forEach((row, i) => {
    const line = i + 2;
    if (row.every((c) => !c.trim())) return;
    const cell = (k: Col) => (col[k] === undefined ? undefined : row[col[k]!]?.trim());
    const en = cell('name') ?? '', ar = cell('name_ar') ?? '';
    const name = en || ar;
    if (!name) return void problems.push({ line, message: 'No name.' });
    const rawType = (cell('type') ?? '').toLowerCase();
    if (rawType && !TYPES[rawType]) problems.push({ line, message: `Unknown type “${cell('type')}”: kept as other. Use individual, entity or vessel.` });
    const ref = cell('ref') || `row-${line}`;
    if (seen.has(ref)) return void problems.push({ line, message: `The reference ${ref} appears twice: the first was kept.` });
    seen.add(ref);
    entries.push({ ref, type: TYPES[rawType] ?? 'other', name, nameAr: ar || null, aliases: uniq(split(cell('aliases'))), country: cell('country') || null, dob: cell('dob') || null, idNumbers: uniq(split(cell('id_numbers'))), remarks: cell('remarks')?.slice(0, 500) || null });
  });
  if (!entries.length && !problems.length) problems.push({ line: 1, message: 'There are no rows.' });
  return { entries, problems };
}

/** JSON: an array of entries, or { list_date, entries: [...] }; the same fields as the CSV columns (aliases and id_numbers may be arrays). */
export function parseListJson(text: string): { entries: EntryInput[]; problems: ListProblem[]; listDate: string | null } {
  let j: unknown;
  try { j = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return { entries: [], problems: [{ line: 1, message: 'This is not valid JSON.' }], listDate: null }; }
  const obj = Array.isArray(j) ? null : (j as { entries?: unknown; list_date?: unknown } | null);
  const arr = Array.isArray(j) ? j : obj?.entries;
  if (!Array.isArray(arr)) return { entries: [], problems: [{ line: 1, message: 'Expected an array of entries (or { "entries": [...] }).' }], listDate: null };
  const keys = [...new Set(arr.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o as object) : [])))];
  const grid = [keys, ...arr.map((o: Record<string, unknown>) => keys.map((k) => { const v = o?.[k]; return Array.isArray(v) ? v.join('|') : v == null ? '' : String(v); }))];
  return { ...parseListCsv(grid), listDate: typeof obj?.list_date === 'string' ? isoDate(obj.list_date) : null };
}

// ── UN consolidated list ──

export function parseUnConsolidated(root: XNode): ParsedList {
  const entries: EntryInput[] = [], problems: ListProblem[] = [];
  const seen = new Set<string>();
  let n = 0;
  const add = (e: XNode, type: EntryType) => {
    n++;
    const dataId = kidText(e, 'DATAID');
    const ref = kidText(e, 'REFERENCE_NUMBER') || dataId || `entry-${n}`;
    const name = type === 'person' ? uniq(['FIRST_NAME', 'SECOND_NAME', 'THIRD_NAME', 'FOURTH_NAME'].map((k) => kidText(e, k))).join(' ') : kidText(e, 'FIRST_NAME');
    if (!name) return void problems.push({ line: n, message: `Entry ${n} (${ref}) has no name: skipped.` });
    if (seen.has(ref)) return void problems.push({ line: n, message: `Entry ${n}: the reference ${ref} appears twice: the first was kept.` });
    seen.add(ref);
    const aliases = uniq(kids(e, type === 'person' ? 'INDIVIDUAL_ALIAS' : 'ENTITY_ALIAS').map((a) => kidText(a, 'ALIAS_NAME')));
    const docs = kids(e, 'INDIVIDUAL_DOCUMENT').map((d) => kidText(d, 'NUMBER'));
    const dob = kids(e, 'INDIVIDUAL_DATE_OF_BIRTH').map((d) => kidText(d, 'DATE') || kidText(d, 'YEAR'))[0] ?? '';
    const country = type === 'person' ? txt(kid(kid(e, 'NATIONALITY') ?? e, 'VALUE')) : txt(kid(kid(e, 'ENTITY_ADDRESS') ?? e, 'COUNTRY'));
    entries.push({ ref, type, name, nameAr: null, aliases: aliases.filter((a) => a.toLowerCase() !== name.toLowerCase()), country: country || null, dob: dob || null, idNumbers: uniq(docs), remarks: kidText(e, 'COMMENTS1').slice(0, 500) || null });
  };
  for (const e of kids(kid(root, 'INDIVIDUALS') ?? root, 'INDIVIDUAL')) add(e, 'person');
  for (const e of kids(kid(root, 'ENTITIES') ?? root, 'ENTITY')) add(e, 'organisation');
  if (!entries.length && !problems.length) problems.push({ line: 1, message: 'There are no INDIVIDUAL or ENTITY entries in this file.' });
  const gen = root.attrs.dateGenerated ?? '';
  return { format: 'un_xml', entries, problems, detected: { listDate: isoDate(gen), version: gen ? `generated ${gen.slice(0, 10)}` : null, records: n } };
}

// ── OFAC SDN ──

const SDN_TYPE: Record<string, EntryType> = { individual: 'person', entity: 'organisation', vessel: 'vessel', aircraft: 'other' };
export function parseOfacSdn(root: XNode): ParsedList {
  const entries: EntryInput[] = [], problems: ListProblem[] = [];
  const seen = new Set<string>();
  let n = 0;
  for (const e of kids(root, 'sdnEntry')) {
    n++;
    const uid = kidText(e, 'uid');
    const ref = uid || `entry-${n}`;
    const sdnType = kidText(e, 'sdnType').toLowerCase();
    const type = SDN_TYPE[sdnType] ?? 'other';
    const full = (x: XNode) => uniq([kidText(x, 'firstName'), kidText(x, 'lastName')]).join(' ');
    const name = full(e);
    if (!name) { problems.push({ line: n, message: `Entry ${n} (${ref}) has no name: skipped.` }); continue; }
    if (seen.has(ref)) { problems.push({ line: n, message: `Entry ${n}: the uid ${ref} appears twice: the first was kept.` }); continue; }
    seen.add(ref);
    if (!SDN_TYPE[sdnType]) problems.push({ line: n, message: `Entry ${n} (${ref}) has type “${kidText(e, 'sdnType')}”: kept as other.` });
    const aliases = uniq(kids(kid(e, 'akaList') ?? e, 'aka').map(full)).filter((a) => a.toLowerCase() !== name.toLowerCase());
    const remarks = kidText(e, 'remarks');
    const ids = kids(kid(e, 'idList') ?? e, 'id').map((i) => kidText(i, 'idNumber'));
    const imo = /\bIMO\s*(\d{7})\b/i.exec(remarks)?.[1];
    const country = txt(kid(kid(kid(e, 'addressList') ?? e, 'address') ?? e, 'country')) || txt(kid(kid(kid(e, 'nationalityList') ?? e, 'nationality') ?? e, 'country')) || kidText(kid(e, 'vesselInfo') ?? e, 'vesselFlag');
    const dob = kidText(kid(kid(e, 'dateOfBirthList') ?? e, 'dateOfBirthItem') ?? e, 'dateOfBirth');
    const program = kids(kid(e, 'programList') ?? e, 'program').map(txt).join(', ');
    entries.push({ ref, type, name, nameAr: null, aliases, country: country || null, dob: dob || null, idNumbers: uniq([...ids, ...(imo ? [`IMO${imo}`] : [])]), remarks: [program && `Programs: ${program}`, remarks].filter(Boolean).join(' | ').slice(0, 500) || null });
  }
  if (!entries.length && !problems.length) problems.push({ line: 1, message: 'There are no sdnEntry entries in this file.' });
  const info = kid(root, 'publshInformation') ?? kid(root, 'publishInformation');
  const pub = info ? kidText(info, 'Publish_Date') : '';
  const count = info ? Number(kidText(info, 'Record_Count')) : NaN;
  return { format: 'ofac_xml', entries, problems, detected: { listDate: isoDate(pub), version: pub ? `published ${pub}` : null, records: Number.isFinite(count) ? count : n } };
}

/** Reads the file as the declared format. A file that is not that format gives no entries and a problem saying so; broken XML is reported the same way. */
export function parseListFile(format: ListFormat, bytes: Uint8Array): ParsedList {
  const text = new TextDecoder('utf-8').decode(bytes);
  const none = { listDate: null, version: null, records: null };
  const fail = (message: string): ParsedList => ({ format, entries: [], problems: [{ line: 1, message }], detected: none });
  if (format === 'csv') return { format, ...parseListCsv(parseCsv(text)), detected: none };
  if (format === 'json') { const r = parseListJson(text); return { format, entries: r.entries, problems: r.problems, detected: { ...none, listDate: r.listDate } }; }
  try {
    const root = parseXml(text);
    if (format === 'un_xml') return root.name === 'CONSOLIDATED_LIST' ? parseUnConsolidated(root) : fail(`This is not the UN consolidated list (the top element is <${root.name}>, expected <CONSOLIDATED_LIST>).`);
    return root.name === 'sdnList' ? parseOfacSdn(root) : fail(`This is not the OFAC SDN list (the top element is <${root.name}>, expected <sdnList>).`);
  } catch (e) {
    if (e instanceof XmlError) return fail(e.message);
    throw e;
  }
}
