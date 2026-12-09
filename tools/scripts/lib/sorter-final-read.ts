// The cargo-facts read of the final sorter set (round 5.4): a mail through the PRODUCT's enquiry reader (readEnquiry, with the model), as evals/cargo.eval.ts productCargoReading does for the cargo
// blind set, and the scoring of what it shows against the truth's cargoFacts (mapped by cargoExpected / RIGHT_FINAL in final-sets.ts). Used by run-sorter-final.ts and record-sorter-final.ts.
import { readEnquiry } from '../../../packages/intake/src/read/enquiry.ts';
import { ROWS } from '../../../packages/intake/test/fixtures/ports.ts';
import { PortResolver, type JsonReader, type JsonTask } from '../../../packages/kernel/src/index.ts';
import type { CargoChecks, CargoFacts } from '../../../packages/kernel/src/cargo.ts';
import { CassetteMissing } from '../../../packages/llm/src/index.ts';
import { SORT_RULES, type SortResult } from '../../../packages/intake/src/sort/index.ts';
import { CARGO_KEYS, cargoExpected, FINAL_TODAY, RIGHT_FINAL, type SorterCase } from './final-sets.ts';

type A = Record<string, any>;
const RESOLVER = new PortResolver(ROWS).withHome('QA');
const DOC_FILE = /\.(?:pdf|docx?|xlsx?|xlsm|csv|txt)$/i;   // as the intake's (service/inbound.ts)

/** The mail as the intake gives it to the enquiry reader: the customer's own text; when the rules find no shipping words and a document with text came with it, the text of the documents is added, as the intake does. */
export async function readFinalMail(f: SorterCase, reader: JsonReader): Promise<{ facts: CargoFacts; checks: CargoChecks; pending: boolean; asked: boolean; status: string }> {
  let missing = false, asked = false;
  const spy = { id: 'replay', get failures() { return reader.failures; }, readJson: async (t: JsonTask) => { asked = true; try { return await reader.readJson(t); } catch (e) { if (e instanceof CassetteMissing) missing = true; throw e; } } } as unknown as JsonReader;
  const ctx = { reader: spy, resolver: RESOLVER, companyCountry: 'QA', today: FINAL_TODAY };
  const m = f.mail;
  const base = { from: m.from.address, fromName: m.from.name, subject: m.subject };
  let res = await readEnquiry({ ...base, body: m.text }, ctx);
  const docs = m.attachments.filter((a) => DOC_FILE.test(a.filename) && a.text?.trim()).slice(0, 5);
  if (res.status === 'not_enquiry' && res.by === 'rules' && docs.length) {
    const body = `${m.text}\n\n${docs.map((a) => a.filename).join(' ')}\n${docs.map((a) => `[${a.filename}]\n${a.text!.slice(0, 20000)}`).join('\n\n')}`;
    const r2 = await readEnquiry({ ...base, body }, ctx);
    if (r2.status !== 'not_enquiry') res = r2;
  }
  return res.status === 'read' ? { facts: res.read.cargoFacts, checks: res.read.cargoChecks, pending: missing, asked, status: res.status } : { facts: {}, checks: {}, pending: missing, asked, status: res.status === 'not_enquiry' ? `not_enquiry (${res.by})` : res.status };
}

export interface CargoScore { id: string; status: string; pending: boolean; stated: number; right: number; shown: number; shownWrong: number; toPerson: number; details: string[] }
/** Per stated fact: right = shown and right, or put to the person with a right reading among the candidates. A fact SHOWN that is wrong (or shown where nothing is stated) is "shown wrong": a hard stop. */
export function scoreCargo(f: SorterCase, r: { facts: CargoFacts; checks: CargoChecks; pending: boolean; status: string }): CargoScore {
  const out: CargoScore = { id: f.id, status: r.status, pending: r.pending, stated: 0, right: 0, shown: 0, shownWrong: 0, toPerson: 0, details: [] };
  const exp = cargoExpected(f) as A;
  for (const k of CARGO_KEYS) {
    const x = exp[k], fact = (r.facts as A)[k], c = (r.checks as A)[k];
    if (fact) { out.shown++; if (x == null || !RIGHT_FINAL[k]!(fact, x)) { out.shownWrong++; out.details.push(`${f.id} ${k}: SHOWN WRONG ${JSON.stringify(fact.value ?? fact).slice(0, 120)} (expected ${JSON.stringify(x)})`); } }
    if (x == null) continue;
    out.stated++;
    if (fact && RIGHT_FINAL[k]!(fact, x)) out.right++;
    else if (c) { out.toPerson++; if ([c.model, c.rules].some((y: A | undefined) => y && RIGHT_FINAL[k]!(y, x))) out.right++; else out.details.push(`${f.id} ${k}: to a person, no right reading among the candidates (expected ${JSON.stringify(x)})`); }
    else out.details.push(`${f.id} ${k}: MISSED (expected ${JSON.stringify(x)})`);
  }
  return out;
}

/** The sorter's own words for the rule that settled a mail. */
export const ruleSays = (r: SortResult): string => SORT_RULES.find((x) => x.id === r.rule)?.says ?? r.rule;
