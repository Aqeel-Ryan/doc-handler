// The FIXTURE name dictionary (decision 28; docs/plans/NAME-SHIELD.md 2.2 step 1, section 10): the synthetic names of fixtures/ as if they were one company's records, so the
// recording scripts, the evals and the replay tests shield the synthetic text exactly as the product shields a company's mail. Every name here is invented.
// Deterministic: the same fixtures give the same dictionary, so the shielded text, and the cassette key (the hash of the SHIELDED text), are the same on every run.
// Changing this file changes cassette keys (as a prompt change does): the affected recordings become "pending re-record".
import type { RecordKind } from '../../packages/kernel/src/index.ts';
import { buildDictionary, type Dictionary, type DictionaryRecords } from '../../packages/llm/src/index.ts';
import { ROWS } from '../../packages/intake/test/fixtures/ports.ts';
import { CASES as MAIL_CASES, INSIDE_DOMAIN } from '../mail-cases/index.ts';

const sorted = (xs: Iterable<string>): string[] => [...new Set(xs)].filter(Boolean).sort();
const ids = (prefix: string, names: string[]) => names.map((name, i) => ({ id: `${prefix}-${i + 1}`, name }));

/** Customers: the companies the mail cases name as the customer or sign with, and the Aqeel fixtures' customers. */
const CUSTOMERS = sorted([...MAIL_CASES.map((c) => c.truth.customer ?? ''), 'Argus Trading W.L.L.', 'Argus Group', 'Standard Trading', 'Najd Road Transport Co.', 'Test Trading', ...Array.from({ length: 10 }, (_, k) => `Test Trading ${k + 1}`)]);
/** Freight partners: the Aqeel fixtures' partners (fixtures/aqeel/index.ts PARTNERS and KNOWN) and the companies that sign the synthetic partner replies. */
const PARTNERS = sorted([
  'Gulf Lines', 'Blue Dune Logistics', 'Pearl Cargo', 'Falcon Freight', 'Harbour Link', 'Test Forwarding',
  'Seaway Lines', 'Poortlink Lines', 'Orient Bay Logistics Co.', 'Skyline Cargo', 'SeaPoint Shipping', 'Scheldt Group', 'Rhein Air Cargo', 'Peninsula Group', 'Pearl Air Cargo Agency Ltd',
  'Nusantara Freight', 'Nordsee Container Services GmbH', 'Nordhafen Seefracht GmbH', 'Merlion Air GSA Pte Ltd', 'Lombardia Air Logistics', 'Levant Groupage Co.', 'Konkan Air Cargo',
  'Gulf Arrow Haulage LLC', 'Eastgate Ocean Lines', 'Bluewave Logistics LLC', 'Bluewater Shipping', 'Atlantica Lines', 'Anatolia Cargo',
]);
/** Consignees, shippers and notify parties of earlier RFQs: the image cases' parties. */
const PARTIES = sorted(['Al Fanar Trading WLL', 'Gulf Clearing Services WLL', 'Zhejiang Linhai Ceramics Co., Ltd']);
/**
 * The kind of each mail-case sender's domain, as the company's records would give it (NAME-SHIELD.md 16): the inside domain is ours, the buyers are customers, Seaway Lines is a
 * partner. Any other sender (a newsletter, a vendor, a haulier's accounts desk, a stranger) is in no record: OUTSIDE, decided by the shield, so it is not listed here.
 */
const SENDER_KIND: Readonly<Record<string, RecordKind>> = {
  [INSIDE_DOMAIN]: 'COLLEAGUE', 'argus-trading.test': 'CUSTOMER', 'najd-trading.test': 'CUSTOMER', 'known-co.test': 'CUSTOMER', 'seaway-lines.test': 'PARTNER',
};
const kindOfSender = (from: string): RecordKind | undefined => SENDER_KIND[from.toLowerCase().split('@')[1] ?? ''];
/** People: the mail cases' senders with a known kind (a display name that is a company or a system is left out). */
const NOT_A_PERSON = new Set(['Shipping Weekly', 'Mail Delivery System', 'Chairs R Us', 'Seaway Lines Rates', 'Gulf Haulage Accounts', 'Seaway Billing', 'Someone']);
const SENDERS = [...new Map(MAIL_CASES.filter((c) => c.fromName && !NOT_A_PERSON.has(c.fromName) && kindOfSender(c.from)).map((c) => [c.fromName!, kindOfSender(c.from)!])).entries()]
  .sort(([a], [b]) => a.localeCompare(b));
/** Partner contacts: the people who sign the synthetic partner replies. */
const PARTNER_CONTACTS = sorted([
  'Yousef Barakat', 'Wei Lin', 'Sofie Peeters', 'Priya Nair', 'Ravi Menon', 'Rakesh Nair', 'Omar Al-Dossary', 'Neha Kapoor', 'Marta Silva', 'Luca Ferri', 'Li Mei Tan', 'Daniel Ortiz',
  'Katja Brandt', 'Jason Lau', 'Hany Fawzy', 'Hala Nasser', 'Faisal Al-Harbi', 'Fahad Al-Otaibi', 'Tariq Aziz', 'Lina Farouk',
]);
/** The company's own staff (the Aqeel fixtures' assignees), with their sign-in handles. */
const STAFF = [{ id: 'user-1', name: 'Sara Haddad', handle: 'sara', kind: 'COLLEAGUE' as const }, { id: 'user-2', name: 'Omar Khalil', handle: 'omar', kind: 'COLLEAGUE' as const }];
/** The company itself (synthetic): its name and mail domain. "MARSA Spot", the product, is never hidden. */
const OWN = [{ id: 'own-1', name: 'Marsa Logistics W.L.L.' }];

export const FIXTURE_RECORDS: DictionaryRecords = {
  customers: ids('customer', CUSTOMERS),
  partners: ids('partner', PARTNERS),
  parties: ids('party', PARTIES),
  persons: [
    ...SENDERS.map(([name, kind], i) => ({ id: `sender-${i + 1}`, name, kind })),
    ...ids('partner-contact', PARTNER_CONTACTS).map((p) => ({ ...p, kind: 'PARTNER' as const })),
    ...STAFF,
  ],
  ownCompany: OWN,
  emails: sorted(MAIL_CASES.map((c) => c.from.toLowerCase())).filter((a) => kindOfSender(a)).map((address) => ({ address, kind: kindOfSender(address)! })),
  ownDomains: [INSIDE_DOMAIN],
  phones: [],
  // the synthetic port table the tests read routes with, the extra places the mail cases name, and the company's own alias
  protectedNames: sorted([...ROWS.flatMap((r) => r.name.split('|')), 'Ningbo', 'Karachi', 'Frankfurt', 'Jebel Ali', 'Hamad', 'Hamad Port', 'Shanghai', 'Doha']),
};

export const FIXTURE_DICTIONARY: Dictionary = buildDictionary(FIXTURE_RECORDS);
