// cargo-facts: the RULES (readCargoFacts, no model, no recording) run over the blind set of 30 English enquiries (fixtures/cargo-blind/cargo-facts-blind-30.json, written without sight of the rules; docs/records/CARGO-BLIND-30.md).
// right = a fact the mail states that the rules caught correctly; total = facts stated (81). `limit` 57 is a REGRESSION FLOOR (pinned 55 on 7 Dec 2026; raised to 57 on 8 Dec 2026 after the round 3.0 negation fix), not a target: it must not fall. Known misses are listed in evals/README.md.
import fs from 'node:fs';
import path from 'node:path';
import { readCargoFacts } from '../packages/intake/src/read/cargo-facts.ts';
import { readEnquiry } from '../packages/intake/src/read/enquiry.ts';
import { askModel, ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText, parseModel } from '../packages/intake/src/read/index.ts';
import { groundModelCargo } from '../packages/intake/src/read/cargo-model.ts';
import { mergeCargoFacts } from '../packages/intake/src/read/cargo-merge.ts';
import { ROWS } from '../packages/intake/test/fixtures/ports.ts';
import { PortResolver, type JsonReader, type JsonTask } from '../packages/kernel/src/index.ts';
import type { CargoChecks, CargoFacts } from '../packages/kernel/src/cargo.ts';
import { CassetteMissing } from '../packages/llm/src/index.ts';
import { replayReader, type Eval } from './lib.ts';

type A = Record<string, any>;
const near = (a: any, b: any) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) / Math.max(1, Math.abs(b)) < 0.02;
const toM = (v: number, u: string) => v * ({ mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 } as Record<string, number>)[u]!;
const toKg = (v: number, u: string) => v * ({ kg: 1, t: 1000, lb: 0.45359237 } as Record<string, number>)[u]!;
export const PINNED_CAUGHT = 57;
/** The blind set (also read by tools/scripts/record-cargo-blind.ts and shield-compare.ts). */
export const BLIND = () => JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../fixtures/cargo-blind/cargo-facts-blind-30.json'), 'utf8')) as Array<{ id: string; subject: string; body: string; expected: A }>;
/** The date line the enquiry reader sends with each blind mail: the recording run must use the same (the cassette key holds the whole text). */
export const CARGO_BLIND_TODAY = new Date('2026-12-08T00:00:00Z');
/** The blind mail as the enquiry reader sees it (no sender: the set has none). */
export const cargoBlindMail = (m: { subject: string; body: string }) => ({ from: null, fromName: null, subject: m.subject, body: m.body });

/** Is the fact `got` the stated fact `x` (the same comparison the rules eval has always used)? */
export const RIGHT: Record<string, (g: A, x: A) => boolean> = {
  piece_size: (g, x) => { const gv = g.value ?? g; return near(toM(gv.length, g.unit ?? x.unit), toM(x.length, x.unit)); },
  piece_weight: (g, x) => near(toKg(g.value, g.unit), toKg(x.value, x.unit)),
  stackable: (g, x) => (g.value ?? g) === x || g.value === x,
  dangerous_goods: (g, x) => { const v = g.value ?? g; return (x.un ?? []).every((u: string) => (v.un ?? []).map(String).some((y: string) => y.replace(/\D/g, '') === u.replace(/\D/g, ''))) && (x.classes ?? []).every((c: string) => (v.classes ?? []).map(String).includes(String(c))); },
  temperature: (g, x) => { const v = g.value ?? g; const lo = near(v.min, x.min), hi = near(v.max, x.max); return x.min != null || x.max != null ? lo || hi : v.mode === x.mode; },
};

/** REGRESSION FLOOR of cargo-facts-product (the product path): pinned at the score it gave when first scored through readEnquiry (W3 review of round 3.3). */
export const PINNED_PRODUCT = 50;
/** REGRESSION FLOOR of cargo-facts-merged (the model's own reading, cross-checked by the rules, before the product's enquiry gate): 77/81 when first scored (round 3.3). */
export const PINNED_MERGED = 77;
const RESOLVER = new PortResolver(ROWS).withHome('QA');
/**
 * One blind mail through the PRODUCT's enquiry reader (readEnquiry) with the given replay reader: the cargo facts it shows and the checks it puts to a person. `pending` = the request it made has no
 * recording (never a live call); `askedModel` = the reader asked the model at all (a mail the rules read completely is not asked).
 */
export async function productCargoReading(m: { subject: string; body: string }, reader: JsonReader): Promise<{ facts: CargoFacts; checks: CargoChecks; pending: boolean; askedModel: boolean; status: string }> {
  let missing = false, asked = false;
  const spy = { id: 'replay', get failures() { return reader.failures; }, readJson: async (t: JsonTask) => { asked = true; try { return await reader.readJson(t); } catch (e) { if (e instanceof CassetteMissing) missing = true; throw e; } } };
  const r = await readEnquiry(cargoBlindMail(m), { reader: spy as JsonReader, resolver: RESOLVER, companyCountry: 'QA', today: CARGO_BLIND_TODAY });
  return r.status === 'read' ? { facts: r.read.cargoFacts, checks: r.read.cargoChecks, pending: missing, askedModel: asked, status: r.status } : { facts: {}, checks: {}, pending: missing, askedModel: asked, status: r.status === 'not_enquiry' ? `not_enquiry (${r.by})` : r.status };
}

export const evals: Eval[] = [{
  name: 'cargo-facts-blind', task: 'cargo-facts (rules)', what: 'cargo facts read by rules: caught / stated, blind set of 30 mails',
  async run() {
    const set = BLIND();
    let stated = 0, caught = 0, wrong = 0, falsePos = 0;
    for (const m of set) {
      const got = readCargoFacts(`${m.subject}\n${m.body}`) as A;
      const e = m.expected;
      const check = (k: string, ok: (g: A, x: A) => boolean) => {
        if (e[k] == null) { if (got[k] != null) falsePos++; return; }
        stated++;
        if (got[k] == null) return;
        if (ok(got[k], e[k])) caught++; else wrong++;
      };
      for (const [k, ok] of Object.entries(RIGHT)) check(k, ok);
    }
    return { passed: caught, total: stated, limit: PINNED_CAUGHT, note: `${wrong} wrong, ${falsePos} false positives (known)` };
  },
}, {
  // Round 3.3: the enquiry model reads the five facts too and the rules cross-check (agree: shown; differ or one source: a person checks). Scored on the PRODUCT path (W3 review of round 3.3): each
  // blind mail goes through readEnquiry with the replay reader, the same request key the recording used (task enquiry, date line CARGO_BLIND_TODAY, no sender). A mail the rules read completely
  // never reaches the model there: it is scored by the product's own reading (every rules fact to the person, 'rules_only'). Per stated fact: right = shown and right, or put to the person with
  // a right reading among the candidates. A mail the product does not read as an enquiry (the rules' gate, or the model) shows and checks nothing: its stated facts are misses. A wrong fact SHOWN
  // as a fact fails the eval outright (shownWrong must stay 0). A mail whose request has no recording is "pending re-record" (left out). Floor PINNED_PRODUCT: 50/81 when first scored this way
  // (round 3.3 review fix). The model's own reading keeps its own eval, cargo-facts-merged (below), unchanged at 77/81: the two measure different things and neither replaces the other.
  name: 'cargo-facts-product', task: 'enquiry (cargo facts)', what: 'cargo facts on the product path (readEnquiry: model cross-checked by the rules): right (shown or to a person) / stated, blind set of 30 mails',
  async run() {
    const { reader } = replayReader();
    let stated = 0, right = 0, shown = 0, shownWrong = 0, toPerson = 0, pending = 0, noModel = 0;
    const unread: Record<string, number> = {};
    const wrongShown: string[] = [];
    for (const m of BLIND()) {
      const r = await productCargoReading(m, reader);
      if (r.pending) { pending++; continue; }
      if (!r.askedModel && r.status === 'read') noModel++;
      if (r.status !== 'read') unread[r.status] = (unread[r.status] ?? 0) + 1;
      for (const k of Object.keys(RIGHT)) {
        const x = m.expected[k], f = (r.facts as A)[k], c = (r.checks as A)[k];
        if (f) { shown++; if (x == null || !RIGHT[k]!(f, x)) { shownWrong++; wrongShown.push(`${m.id}.${k}`); } }
        if (x == null) continue;
        stated++;
        if (f && RIGHT[k]!(f, x)) right++;
        else if (c) { toPerson++; if ([c.model, c.rules].some((y) => y && RIGHT[k]!(y, x))) right++; }
      }
    }
    if (shownWrong > 0) throw new Error(`a wrong cargo fact was SHOWN as a fact (${wrongShown.join(', ')}): never allowed`);
    return { passed: right, total: stated, limit: PINNED_PRODUCT, note: `${pending ? `${pending} pending re-record; ` : ''}${shown} shown (${shownWrong} wrong), ${toPerson} to a person; ${noModel} mails read by the rules alone (no model call)${Object.keys(unread).length ? `; not read, so nothing shown or checked: ${Object.entries(unread).map(([k, n]) => `${n} ${k}`).join(', ')}` : ''}` };
  },
}, {
  // The MODEL's own reading of the five facts (the enquiry request of each blind mail, as recorded), grounded by code and merged with the rules exactly as the product merges them; scored on every
  // blind mail, before the product's enquiry gate (which mails count as an enquiry is cargo-facts-product's business). Right = shown and right, or put to the person with a right reading; a wrong
  // fact SHOWN fails the eval outright. Floor PINNED_MERGED 77/81 (round 3.3).
  name: 'cargo-facts-merged', task: 'enquiry (cargo facts)', what: 'cargo facts: the model\'s reading merged with the rules (agree: shown; otherwise to a person), blind set of 30 mails',
  async run() {
    const { reader } = replayReader();
    let stated = 0, right = 0, shown = 0, shownWrong = 0, toPerson = 0, pending = 0;
    const wrongShown: string[] = [];
    for (const m of BLIND()) {
      let data: any = null;
      try { ({ data } = await askModel('enquiry', ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText(cargoBlindMail(m)), { reader, today: CARGO_BLIND_TODAY }, parseModel)); } catch (e) { if (e instanceof CassetteMissing) { pending++; continue; } throw e; }
      const text = `${m.subject}\n${m.body.slice(0, 8000)}`;
      const model = data?.cargo ? groundModelCargo(data.cargo, text) : null;
      const { facts, checks } = mergeCargoFacts(readCargoFacts(text), model);
      for (const k of Object.keys(RIGHT)) {
        const x = m.expected[k], f = (facts as A)[k], c = (checks as A)[k];
        if (f) { shown++; if (x == null || !RIGHT[k]!(f, x)) { shownWrong++; wrongShown.push(`${m.id}.${k}`); } }
        if (x == null) continue;
        stated++;
        if (f && RIGHT[k]!(f, x)) right++;
        else if (c) { toPerson++; if ([c.model, c.rules].some((y) => y && RIGHT[k]!(y, x))) right++; }
      }
    }
    if (shownWrong > 0) throw new Error(`a wrong cargo fact was SHOWN as a fact (${wrongShown.join(', ')}): never allowed`);
    return { passed: right, total: stated, limit: PINNED_MERGED, note: `${pending ? `${pending} pending re-record; ` : ''}${shown} shown (${shownWrong} wrong), ${toPerson} to a person` };
  },
}];
