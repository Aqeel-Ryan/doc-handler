import { uiText } from '@/lib/tr';

/** What the sanctions API sends (see apps/api/src/modules/sanctions). The check is a name check against the lists the company loaded, not clearance. */
export interface SanctionsHit {
  id: string; status: 'open' | 'not_same' | 'confirmed' | 'closed'; partyRole: string; partyName: string; entryName: string; entryRef: string | null; entryCountry: string | null;
  remarks: string | null; listName: string; listDate: string | null; score: number; note: string | null; rfqId: string | null;
}
export interface SanctionsStatusData {
  blocked: boolean; openHits: SanctionsHit[]; confirmedHits: SanctionsHit[]; noLists: boolean; staleLists: Array<{ id: string; name: string; ageDays: number }>;
  notScreenedLine: string | null; confirmedMatch: boolean; canDecide: boolean; /** Nobody is named a sanctions reviewer yet: the page says to ask the Owner. */ noReviewer?: boolean; rfqStatus: string; lastScreening: { at: string; result: string } | null;
}
export interface SanctionsListRow { id: string; name: string; format: string; listDate: string | null; importedAt: string; importedBy: string; entryCount: number; ageDays: number; stale: boolean }
export interface SanctionsListsData {
  noLists: boolean; maxAgeDays: number; lists: SanctionsListRow[]; superseded: SanctionsListRow[]; staleLists: SanctionsListRow[]; blockedCountries: string[]; /** No reviewer is named. */ noReviewer?: boolean; /** Lists are loaded and no reviewer is named: the Owner's policy page warns. */ reviewerWarning?: boolean; canImport: boolean; maxBytes: number;
}
export interface ImportResultData {
  listId: string; name: string; entries: number; listDate: string | null; supersedes: string | null; problems: Array<{ line: number; message: string }>;
  rescreened: { rfqs: number; customers: number; partners: number; newHits: number };
}

export const PARTY_ROLE_WORDS: Record<string, string> = {
  customer: uiText('Customer'), contact: uiText('Contact'), partner: uiText('Freight partner'), country: uiText('Country on your blocked list'),
  consignee: uiText('Consignee'), shipper: uiText('Shipper'), notify: uiText('Notify party'),
  consignee_country: uiText('Consignee country, on your blocked list'), shipper_country: uiText('Shipper country, on your blocked list'), notify_country: uiText('Notify party country, on your blocked list'),
};
export const FORMAT_WORDS: Record<string, string> = {
  csv: uiText('CSV file'), json: uiText('JSON file'), un_xml: uiText('UN consolidated list (XML)'), ofac_xml: uiText('OFAC SDN list (XML)'),
};

/** A file's bytes as base64, in slices so a large file does not overflow the call stack. */
export function toBase64(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Which format a file probably is, from its name and its first characters; the person can change it. */
export function guessFormat(name: string, head: string): 'csv' | 'json' | 'un_xml' | 'ofac_xml' {
  if (/CONSOLIDATED_LIST/.test(head)) return 'un_xml';
  if (/sdnList/.test(head)) return 'ofac_xml';
  if (/\.json$/i.test(name) || /^\s*[[{]/.test(head)) return 'json';
  return 'csv';
}
