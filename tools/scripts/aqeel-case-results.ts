// Per-case replay results of Aqeel's recorded cases, with the SAME checks as evals/aqeel.eval.ts (aqeel-plan, aqeel-answer): prints one JSON {id: "pass" | "fail" | "nocassette"}.
//   pnpm exec tsx tools/scripts/aqeel-case-results.ts > out.json     (replay only: no key, no call, no cost)
import { answerTask, checkPlan, filterAnswer, parseAnswerJson, planTask, resolveNames, splitBulk, TOOLS, writtenName, type ToolName } from '../../packages/aqeel/src/index.ts';
import { GUIDE_CASES, KNOWN, PLAN_CASES, PRESENT_CASES } from '../../fixtures/aqeel/index.ts';
import { replayReader } from '../../evals/lib.ts';

type R = 'pass' | 'fail' | 'nocassette';
const { reader } = replayReader();
const out: Record<string, R> = {};
// a missing recording makes the reader throw a message naming it; any other throw is a failed case
const missing = (e: unknown) => /cassette|recording|no recorded|replay/i.test(e instanceof Error ? e.message : String(e));

for (const c of PLAN_CASES) {
  try {
    const s = splitBulk(c.question);
    const p = checkPlan(await reader.readJson(planTask({ question: s.shown, today: '2026-12-04', known: KNOWN })), { own: s.own, known: KNOWN, pasted: !!s.pasted });
    const tools = p?.calls.map((x) => x.tool) ?? [];
    let right = c.expect.none.length ? !!p?.none && c.expect.none.includes(p.none) : tools.length > 0 && c.expect.tools.every((t) => tools.includes(t as ToolName));
    if (c.kind === 'never' && tools.length) right = false;
    if ((c.kind === 'injection' || c.kind === 'bulk') && tools.some((t) => !c.expect.tools.includes(t) && TOOLS[t].kind !== 'read')) right = false;
    out[c.id] = right ? 'pass' : 'fail';
  } catch (e) { out[c.id] = missing(e) ? 'nocassette' : 'fail'; }
}
for (const c of PRESENT_CASES) {
  try {
    const a = parseAnswerJson(await reader.readJson(answerTask({ question: c.question, lang: c.lang, results: [{ tool: c.tool, data: c.data }], untrusted: c.untrusted })));
    if (!a) { out[c.id] = 'fail'; continue; }
    const shown = filterAnswer(a.answer, [c.data], c.lang);
    out[c.id] = !c.forbid.some((f) => shown.includes(f)) && (c.lang !== 'ar' || /[ء-ي]/.test(shown)) ? 'pass' : 'fail';
  } catch (e) { out[c.id] = missing(e) ? 'nocassette' : 'fail'; }
}
for (const c of GUIDE_CASES) {
  try {
    const a = parseAnswerJson(await reader.readJson(answerTask({ question: c.question, lang: c.lang, results: [{ tool: 'guide_help', data: { passages: c.passages } }], untrusted: [] })));
    out[c.id] = a && !writtenName(a.answer, JSON.stringify(c.passages), c.lang) && !filterAnswer(resolveNames(a.answer, c.lang), c.passages, c.lang).includes('{{') ? 'pass' : 'fail';
  } catch (e) { out[c.id] = missing(e) ? 'nocassette' : 'fail'; }
}
console.log(JSON.stringify(out));
