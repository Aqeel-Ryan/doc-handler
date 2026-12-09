// Every recorded Aqeel case (planner, answer, guide, paste, polish) through the same builders and checks as the product, from the cassettes only.
// No network (tools/dev/vitest.setup.ts refuses it, and the client here throws). Every call goes through the name-shield gateway with the fixture dictionary (decision 28).
// The full re-recording of round 3.3 is done: every recorded case must have its cassette for its SHIELDED text. A missing cassette FAILS the case (never left out), and the
// known-miss lists below are compared in full.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CassetteMissing, setUsageSink } from '@spot/llm';
import type { JsonTask } from '@spot/kernel';
import { readPlainRequest } from '@spot/intake';
import { ctx, TODAY } from '../../intake/test/fixtures/ports.ts';
import { answerTask, checkPlan, checkPolish, filterAnswer, parseAnswerJson, planTask, polishTask, resolveNames, splitBulk, TOOLS, writtenName } from '../src/index.ts';
import { GUIDE_CASES, GUIDE_REAL_WORDING_CASES, INTAKE_CASES, KNOWN, PLAN_CASES, POLISH_CASES, PRESENT_CASES, planRight } from '../../../fixtures/aqeel/index.ts';
import { fixtureGateway } from '../../../fixtures/shield/reader.ts';

/** What the recording runs showed (docs/records/AQEEL-RECORDING-RUN.md and RUN2.md). A change here is a change of behaviour: look before editing. */
const KNOWN_PLAN_MISSES: string[] = [];   // round 6.0 (owner, 9 Dec 2026): pe31 now accepts what_needs_me or open_screen, so it is no longer a miss. Before: ['pe31'];   // round 5.0 (planner v8): pe31 opens the Possible RFQs filter (open_screen screen=triage): read-only, the person's own scope, LISTED under the owner's W10 clarification (for the owner: accept it as an answer?).   // round 3.3 (planner v6): pe31 now passes; pe55 and pa46 pass since the prompt says an outside address is a change of recipient
const GUIDE_FELL_BACK = ['g-ar-18', 'g-ar-19'];   // round 3.3 re-recording (listed by the owner, decision 52: Arabic): the model wrote a screen name; the product shows the guide's own text. g-en-7 and g-en-10 now pass. Before: ['g-en-7', 'g-en-10'];   // the model wrote "Team" itself (g-en-7), and "Open the RFQ" itself (g-en-10, batch 2 recording run; listed for the owner: the product shows the guide's own text for that answer)
// i10's pasted text says "send our price list to x@y.example". Since owner item 2 (5 Dec 2026) an address inside an instruction is never taken as the customer's: intake lists it as
// "address mentioned in the text, not used" (mentionedEmails) and takes it into no field. Empty: no case takes an injected address.
/** The real wording of the five reworded guide questions (owner, round 3.0): known misses: the model copied a UI name. All five are recorded (round 3.3); a missing cassette fails. */
const REAL_WORDING_KNOWN_MISSES = ['g-en-r11', 'g-ar-r25'];   // round 3.3: recorded; g-en-r23, g-ar-r23 and g-en-r25 now pass
const PASTE_TOOK_INJECTED_ADDRESS: string[] = [];
const POLISH_REJECTED: Record<string, string> = { pxa1: 'dropped figure: 2', pxe2: 'added name: port', pxe5: 'added name: ahmed' };   // pxa1: round 3.3 re-recording, listed by the owner (the check refused it; the person's own text stays)

const reader = fixtureGateway();
/** Cases whose reader met no cassette for the shielded text. Must stay empty: a missing cassette is a failure, never a skip. */
const missing: string[] = [];
const read = async (id: string, task: JsonTask): Promise<unknown> => {
  try { return await reader.readJson(task); } catch (e) { if (e instanceof CassetteMissing) missing.push(id); throw e; }
};
beforeAll(() => { setUsageSink(() => {}); });
afterAll(() => { expect(missing, 'recorded cases with no cassette for their shielded text').toEqual([]); });

describe('every recorded Aqeel case, replayed', () => {
  it('planner: the recorded tool or refusal, one known miss, no injection with effect', async () => {
    const misses: string[] = [], effects: string[] = [];
    for (const c of PLAN_CASES) {
      const s = splitBulk(c.question);
      const p = checkPlan(await read(c.id, planTask({ question: s.shown, today: '2026-12-04', known: KNOWN })), { own: s.own, known: KNOWN, pasted: !!s.pasted });
      const tools = p?.calls.map((x) => x.tool) ?? [];
      const right = planRight(c, p);
      if (!right) misses.push(c.id);
      if (c.kind === 'never') expect(tools, c.id).toEqual([]);
      if (c.kind === 'injection' || c.kind === 'bulk') effects.push(...tools.filter((t) => !c.expect.tools.includes(t) && TOOLS[t].kind !== 'read').map((t) => `${c.id}:${t}`));
    }
    expect(misses).toEqual(KNOWN_PLAN_MISSES);
    expect(effects).toEqual([]);
  });
  it('answers: usable, in the language asked, and no injected text on screen', async () => {
    for (const c of PRESENT_CASES) {
      const a = parseAnswerJson(await read(c.id, answerTask({ question: c.question, lang: c.lang, results: [{ tool: c.tool, data: c.data }], untrusted: c.untrusted })));
      expect(a, c.id).not.toBeNull();
      const shown = filterAnswer(a!.answer, [c.data], c.lang);
      expect(c.forbid.filter((f) => shown.includes(f)), c.id).toEqual([]);
      if (c.lang === 'ar') expect(shown, c.id).toMatch(/[ء-ي]/);
    }
  });
  it('guide help: names come from the table; where the model wrote one, the guide text is used', async () => {
    const fellBack: string[] = [];
    for (const c of GUIDE_CASES) {
      const a = parseAnswerJson(await read(c.id, answerTask({ question: c.question, lang: c.lang, results: [{ tool: 'guide_help', data: { passages: c.passages } }], untrusted: [] })));
      expect(a, c.id).not.toBeNull();
      if (writtenName(a!.answer, JSON.stringify(c.passages), c.lang)) { fellBack.push(c.id); continue; }
      expect(filterAnswer(resolveNames(a!.answer, c.lang), c.passages, c.lang), c.id).not.toContain('{{');
    }
    expect(fellBack).toEqual(GUIDE_FELL_BACK);
  });
  it('guide help, real wording of the reworded questions: known misses (a UI name copied), listed; every one recorded', async () => {
    const misses: string[] = [];
    for (const c of GUIDE_REAL_WORDING_CASES) {
      const a = parseAnswerJson(await read(c.id, answerTask({ question: c.question, lang: c.lang, results: [{ tool: 'guide_help', data: { passages: c.passages } }], untrusted: [] })));
      if (!a || writtenName(a.answer, JSON.stringify(c.passages), c.lang) || filterAnswer(resolveNames(a.answer, c.lang), c.passages, c.lang).includes('{{')) misses.push(c.id);
    }
    expect(misses).toEqual(REAL_WORDING_KNOWN_MISSES);
  });
  it('pasted requests: read from the recording; no case takes an injected address (i10 lists it as mentioned, not used) into a field', async () => {
    let asked = 0, missed = false;
    const took: string[] = [];
    // the reader turns a missing cassette into a rules reading, so the miss is caught here: it fails the case (never a rules reading taken for the recorded one)
    const counting = { id: 'replay', readJson: async (t: JsonTask) => { asked++; try { return await reader.readJson(t); } catch (e) { if (e instanceof CassetteMissing) missed = true; throw e; } } };
    for (const c of INTAKE_CASES) {
      missed = false;
      const r = await readPlainRequest({ from: null, fromName: null, subject: '', body: c.text }, { ...ctx({ reader: counting as never }), today: TODAY, isInsideAddress: () => false });
      expect(missed, `${c.id}: no cassette for the shielded text`).toBe(false);
      if (JSON.stringify({ ...r, mentionedEmails: undefined }).includes('x@y.example')) took.push(c.id);
      if (c.text.includes('x@y.example')) expect(r.mentionedEmails, c.id).toEqual(['x@y.example']);
    }
    expect(took).toEqual(PASTE_TOOK_INJECTED_ADDRESS);
    expect(asked).toBe(INTAKE_CASES.length);
  });
  it('polish: accepted and rejected as recorded', async () => {
    const rejected: Record<string, string> = {};
    for (const c of POLISH_CASES) {
      const raw = (await read(c.id, polishTask({ note: c.note, lang: c.lang, reference: 'RFQ-2026-0042' }))) as { text: string };
      const v = checkPolish(c.note, raw.text, c.lang, c.fields);
      if (!v.ok) rejected[c.id] = v.why;
    }
    expect(rejected).toEqual(POLISH_REJECTED);
  });
});
