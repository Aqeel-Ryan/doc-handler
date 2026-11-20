import { kid, kidText, kids, parseXml, txt, XmlError, type XNode } from './xml.ts';
import type { EntryInput, ListProblem } from './lists.ts';

/**
 * Importers for two published layouts, so a company that chooses these lists can load the publisher's own file. MARSA chooses and ships no list: these only READ a file a person
 * brings. Both give the list date the file states (a suggestion; the person confirms it) and a per-entry report.
 *   un-consolidated  the UN Security Council Consolidated List (CONSOLIDATED_LIST: INDIVIDUALS and ENTITIES)
 *   ofac-sdn         the OFAC Specially Designated Nationals list (sdnList / sdnEntry)
 * Layouts are read as documented; fields a file does not carry are left empty and the entry kept. An entry with no name is reported and skipped.
 */
export type ListFormat = 'csv' | 'json' | 'un-consolidated' | 'ofac-sdn';
export interface ParsedList { format: ListFormat; entries: EntryInput[]; problems: ListProblem[]; detected: { listDate: string | null; version: string | null; records: number | null } }

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
const isoDate = (s: string): string | null => {
  const t = s.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t); // OFAC writes MM/DD/YYYY
  return m ? `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}` : null;
};

export function parseUnConsolidated(root: XNode): ParsedList {
  const entries: EntryInput[] = [], problems: ListProblem[] = [];
  const seen = new Set<string>();
  let n = 0;
  const add = (e: XNode, kind: EntryInput['kind']) => {
    n++;
    const dataId = kidText(e, 'DATAID');
    const ref = kidText(e, 'REFERENCE_NUMBER') || dataId || `entry-${n}`;
    const name = kind === 'individual' ? uniq(['FIRST_NAME', 'SECOND_NAME', 'THIRD_NAME', 'FOURTH_NAME'].map((k) => kidText(e, k))).join(' ') : kidText(e, 'FIRST_NAME');
    if (!name) return void problems.push({ line: n, message: `Entry ${n} (${ref}) has no name: skipped.` });
    if (seen.has(ref)) return void problems.push({ line: n, message: `Entry ${n}: the reference ${ref} appears twice: the first was kept.` });
    seen.add(ref);
    const aliases = uniq(kids(e, kind === 'individual' ? 'INDIVIDUAL_ALIAS' : 'ENTITY_ALIAS').map((a) => kidText(a, 'ALIAS_NAME')));
    const docs = kids(e, 'INDIVIDUAL_DOCUMENT').map((d) => kidText(d, 'NUMBER'));
    const dob = kids(e, 'INDIVIDUAL_DATE_OF_BIRTH').map((d) => kidText(d, 'DATE') || kidText(d, 'YEAR'))[0] ?? '';
    const country = kind === 'individual' ? txt(kid(kid(e, 'NATIONALITY') ?? e, 'VALUE')) : txt(kid(kid(e, 'ENTITY_ADDRESS') ?? e, 'COUNTRY'));
    entries.push({ ref, kind, name, aliases: aliases.filter((a) => a.toLowerCase() !== name.toLowerCase()), country: country || null, dob: dob || null, idNumbers: uniq(docs), remarks: kidText(e, 'COMMENTS1').slice(0, 500) || null });
  };
  for (const e of kids(kid(root, 'INDIVIDUALS') ?? root, 'INDIVIDUAL')) add(e, 'individual');
  for (const e of kids(kid(root, 'ENTITIES') ?? root, 'ENTITY')) add(e, 'entity');
  if (!entries.length && !problems.length) problems.push({ line: 1, message: 'There are no INDIVIDUAL or ENTITY entries in this file.' });
  const gen = root.attrs.dateGenerated ?? '';
  return { format: 'un-consolidated', entries, problems, detected: { listDate: isoDate(gen), version: gen ? `generated ${gen.slice(0, 10)}` : null, records: n } };
}

const SDN_KIND: Record<string, EntryInput['kind']> = { individual: 'individual', entity: 'entity', vessel: 'vessel', aircraft: 'other' };
export function parseOfacSdn(root: XNode): ParsedList {
  const entries: EntryInput[] = [], problems: ListProblem[] = [];
  const seen = new Set<string>();
  let n = 0;
  for (const e of kids(root, 'sdnEntry')) {
    n++;
    const uid = kidText(e, 'uid');
    const ref = uid || `entry-${n}`;
    const type = kidText(e, 'sdnType').toLowerCase();
    const kind = SDN_KIND[type] ?? 'other';
    const full = (x: XNode) => uniq([kidText(x, 'firstName'), kidText(x, 'lastName')]).join(' ');
    const name = full(e);
    if (!name) { problems.push({ line: n, message: `Entry ${n} (${ref}) has no name: skipped.` }); continue; }
    if (seen.has(ref)) { problems.push({ line: n, message: `Entry ${n}: the uid ${ref} appears twice: the first was kept.` }); continue; }
    seen.add(ref);
    if (!SDN_KIND[type]) problems.push({ line: n, message: `Entry ${n} (${ref}) has type “${kidText(e, 'sdnType')}”: kept as other.` });
    const aliases = uniq(kids(kid(e, 'akaList') ?? e, 'aka').map(full)).filter((a) => a.toLowerCase() !== name.toLowerCase());
    const remarks = kidText(e, 'remarks');
    const ids = kids(kid(e, 'idList') ?? e, 'id').map((i) => kidText(i, 'idNumber'));
    const imo = /\bIMO\s*(\d{7})\b/i.exec(remarks)?.[1];
    const country = txt(kid(kid(kid(e, 'addressList') ?? e, 'address') ?? e, 'country')) || txt(kid(kid(kid(e, 'nationalityList') ?? e, 'nationality') ?? e, 'country')) || kidText(kid(e, 'vesselInfo') ?? e, 'vesselFlag');
    const dob = kidText(kid(kid(e, 'dateOfBirthList') ?? e, 'dateOfBirthItem') ?? e, 'dateOfBirth');
    const program = kids(kid(e, 'programList') ?? e, 'program').map(txt).join(', ');
    entries.push({ ref, kind, name, aliases, country: country || null, dob: dob || null, idNumbers: uniq([...ids, ...(imo ? [`IMO${imo}`] : [])]), remarks: [program && `Programs: ${program}`, remarks].filter(Boolean).join(' | ').slice(0, 500) || null });
  }
  if (!entries.length && !problems.length) problems.push({ line: 1, message: 'There are no sdnEntry entries in this file.' });
  const info = kid(root, 'publshInformation') ?? kid(root, 'publishInformation');
  const pub = info ? kidText(info, 'Publish_Date') : '';
  const count = info ? Number(kidText(info, 'Record_Count')) : NaN;
  return { format: 'ofac-sdn', entries, problems, detected: { listDate: isoDate(pub), version: pub ? `published ${pub}` : null, records: Number.isFinite(count) ? count : n } };
}

/** Is this text one of the XML layouts? Returns its parsed list, null if it is not XML, and throws XmlError for broken XML. */
export function parseXmlList(text: string): ParsedList | null {
  if (!text.trimStart().startsWith('<')) return null;
  const root = parseXml(text);
  if (root.name === 'CONSOLIDATED_LIST') return parseUnConsolidated(root);
  if (root.name === 'sdnList') return parseOfacSdn(root);
  throw new XmlError(`This XML is not a layout MARSA reads (the top element is <${root.name}>). Supported: the UN consolidated list (CONSOLIDATED_LIST) and the OFAC SDN list (sdnList).`);
}
