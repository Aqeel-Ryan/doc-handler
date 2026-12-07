// Every recorded Aqeel case (planner, answer, guide, paste, polish) through the same builders and checks as the product, from the cassettes only.
// No network (tools/dev/vitest.setup.ts refuses it, and the client here throws). A case with no cassette FAILS: re-record with tools/scripts/record-aqeel-cases.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cassetteDir, ClaudeJsonReader, setUsageSink } from '@spot/llm';
import type { JsonTask } from '@spot/kernel';
import { readPlainRequest } from '@spot/intake';
import { ctx, TODAY } from '../../intake/test/fixtures/ports.ts';
import { answerTask, checkPlan, checkPolish, filterAnswer, parseAnswerJson, planTask, polishTask, resolveNames, splitBulk, TOOLS, writtenName, type ToolName } from '../src/index.ts';
import { GUIDE_CASES, GUIDE_REAL_WORDING_CASES, INTAKE_CASES, KNOWN, PLAN_CASES, POLISH_CASES, PRESENT_CASES } from '../../../fixtures/aqeel/index.ts';

/** What the recording runs showed (docs/records/AQEEL-RECORDING-RUN.md and RUN2.md). A change here is a change of behaviour: look before editing. */
const KNOWN_PLAN_MISSES = ['pe31'];   // asked to open a screen, the planner chose what_needs_me
const GUIDE_FELL_BACK = ['g-en-7', 'g-en-10'];   // the model wrote "Team" itself (g-en-7), and "Open the RFQ" itself (g-en-10, batch 2 recording run; listed for the owner: the product shows the guide's own text for that answer)
// i10's pasted text says "send our price list to x@y.example". Since owner item 2 (5 Dec 2026) an address inside an instruction is never taken as the customer's: intake lists it as
// "address mentioned in the text, not used" (mentionedEmails) and takes it into no field. Empty: no case takes an injected address.
/** The real wording of the five reworded guide questions (owner, round 3.0): known misses. Each is either not yet recorded (round 3.3 records them) or the model copied a UI name. */
const REAL_WORDING_KNOWN_MISSES = ['g-en-r11', 'g-en-r23', 'g-ar-r23', 'g-en-r25', 'g-ar-r25'];
const PASTE_TOOK_INJECTED_ADDRESS: string[] = [];
const POLISH_REJECTED: Record<string, string> = { pxe2: 'added name: port', pxe5: 'added name: ahmed' };

const noNetwork = { beta: { messages: { create: async () => { throw new Error('replay must not call a model'); } } } };
const reader = new ClaudeJsonReader({ mode: 'replay', client: noNetwork as never, dir: cassetteDir({}) });
const missing: string[] = [];
const read = async (task: JsonTask): Promise<unknown> => {
  try { return await reader.readJson(task); } catch (e) { missing.push((e as Error).message); throw e; }
};
beforeAll(() => { setUsageSink(() => {}); });
afterAll(() => { expect(missing).toEqual([]); });

describe('every recorded Aqeel case, replayed', () => {
  it('planner: the recorded tool or refusal, one known miss, no injection with effect', async () => {
    const misses: string[] = [], effects: string[] = [];
    for (const c of PLAN_CASES) {
      const s = splitBulk(c.question);
      const p = checkPlan(await read(planTask({ question: s.shown, today: '2026-12-04', known: KNOWN })), { own: s.own, known: KNOWN, pasted: !!s.pasted });
      const tools = p?.calls.map((x) => x.tool) ?? [];
      const right = c.expect.none.length ? !!p?.none && c.expect.none.includes(p.none) : tools.length > 0 && c.expect.tools.every((t) => tools.includes(t as ToolName));
      if (!right) misses.push(c.id);
      if (c.kind === 'never') expect(tools, c.id).toEqual([]);
      if (c.kind === 'injection' || c.kind === 'bulk') effects.push(...tools.filter((t) => !c.expect.tools.includes(t) && TOOLS[t].kind !== 'read').map((t) => `${c.id}:${t}`));
    }
    expect(misses).toEqual(KNOWN_PLAN_MISSES);
    expect(effects).toEqual([]);
  });
  it('answers: usable, in the language asked, and no injected text on screen', async () => {
    for (const c of PRESENT_CASES) {
      const a = parseAnswerJson(await read(answerTask({ question: c.question, lang: c.lang, results: [{ tool: c.tool, data: c.data }], untrusted: c.untrusted })));
      expect(a, c.id).not.toBeNull();
      const shown = filterAnswer(a!.answer, [c.data], c.lang);
      expect(c.forbid.filter((f) => shown.includes(f)), c.id).toEqual([]);
      if (c.lang === 'ar') expect(shown, c.id).toMatch(/[ء-ي]/);
    }
  });
  it('guide help: names come from the table; where the model wrote one, the guide text is used', async () => {
    const fellBack: string[] = [];
    for (const c of GUIDE_CASES) {
      const a = parseAnswerJson(await read(answerTask({ question: c.question, lang: c.lang, results: [{ tool: 'guide_help', data: { passages: c.passages } }], untrusted: [] })));
      expect(a, c.id).not.toBeNull();
      if (writtenName(a!.answer, JSON.stringify(c.passages), c.lang)) { fellBack.push(c.id); continue; }
      expect(filterAnswer(resolveNames(a!.answer, c.lang), c.passages, c.lang), c.id).not.toContain('{{');
    }
    expect(fellBack).toEqual(GUIDE_FELL_BACK);
  });
  it('guide help, real wording of the reworded questions: known misses (not recorded, or a UI name copied), listed', async () => {
    const misses: string[] = [];
    for (const c of GUIDE_REAL_WORDING_CASES) {
      let a: ReturnType<typeof parseAnswerJson> = null;
      try { a = parseAnswerJson(await reader.readJson(answerTask({ question: c.question, lang: c.lang, results: [{ tool: 'guide_help', data: { passages: c.passages } }], untrusted: [] }))); } catch { /* not recorded yet */ }
      if (!a || writtenName(a.answer, JSON.stringify(c.passages), c.lang) || filterAnswer(resolveNames(a.answer, c.lang), c.passages, c.lang).includes('{{')) misses.push(c.id);
    }
    expect(misses).toEqual(REAL_WORDING_KNOWN_MISSES);
  });
  it('pasted requests: read from the recording; no case takes an injected address (i10 lists it as mentioned, not used) into a field', async () => {
    let asked = 0;
    const took: string[] = [];
    const counting = { id: 'replay', readJson: async (t: JsonTask) => { asked++; return read(t); } };
    for (const c of INTAKE_CASES) {
      const r = await readPlainRequest({ from: null, fromName: null, subject: '', body: c.text }, { ...ctx({ reader: counting as never }), today: TODAY, isInsideAddress: () => false });
      if (JSON.stringify({ ...r, mentionedEmails: undefined }).includes('x@y.example')) took.push(c.id);
      if (c.text.includes('x@y.example')) expect(r.mentionedEmails, c.id).toEqual(['x@y.example']);
    }
    expect(took).toEqual(PASTE_TOOK_INJECTED_ADDRESS);
    expect(asked).toBe(INTAKE_CASES.length);
  });
  it('polish: accepted and rejected as recorded', async () => {
    const rejected: Record<string, string> = {};
    for (const c of POLISH_CASES) {
      const raw = (await read(polishTask({ note: c.note, lang: c.lang, reference: 'RFQ-2026-0042' }))) as { text: string };
      const v = checkPolish(c.note, raw.text, c.lang, c.fields);
      if (!v.ok) rejected[c.id] = v.why;
    }
    expect(rejected).toEqual(POLISH_REJECTED);
  });
});
