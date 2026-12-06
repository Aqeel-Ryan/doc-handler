import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAN_INSTRUCTIONS, PLAN_SCHEMA, TOOL_NAMES, TOOLS } from '../src/index.ts';

// Aqeel stays on FIXED TOOLS (CLAUDE.md): the planner's catalogue is exactly this closed list. No free-form skills, no free-text memory, no SQL, HTTP or web tool.
// Adding or removing a tool is a decision (it changes the planner prompt and every aqeel-plan recording): change this list on purpose, with the decision.
const FROZEN: Array<[string, string]> = [
  ['find_rfqs', 'read'], ['rfq_status', 'read'], ['what_needs_me', 'read'], ['partners_not_replied', 'read'], ['explain_why', 'read'], ['partner_response_times', 'read'], ['past_partner_quotes', 'read'], ['outcome_stats', 'read'],
  ['time_to_quote', 'read'], ['rfq_money', 'read'], ['read_partner_reply', 'read'], ['read_customer_mail', 'read'], ['guide_help', 'read'], ['open_screen', 'read'],
  ['prepare_customer_questions', 'prepare'], ['prepare_reminder', 'prepare'], ['prepare_partner_followup', 'prepare'], ['prepare_cover_note', 'prepare'], ['prepare_rfq_from_text', 'prepare'],
  ['propose_send', 'act'], ['propose_claim', 'act'], ['propose_pass_on', 'act'], ['propose_extend_deadline', 'act'], ['propose_outcome', 'act'], ['list_my_choices', 'read'], ['propose_choice_change', 'act'],
];

describe('Aqeel tool catalogue is the frozen list', () => {
  it('has exactly the frozen tools, with their kinds', () => { expect(TOOL_NAMES.map((n) => [n, TOOLS[n].kind])).toEqual(FROZEN); });
  it('no tool is free-form: no SQL, HTTP, web, shell, skill, memory or file tool', () => { expect(TOOL_NAMES.filter((n) => /sql|http|fetch|web|shell|exec|skill|memory|remember|file|url|browse/i.test(n))).toEqual([]); });
  it('every tool takes strict, named arguments: an unknown argument is refused', () => {
    for (const n of TOOL_NAMES) expect(TOOLS[n].args.safeParse({ zzz_free_form: 'x' }).success, n).toBe(false);
  });
  it('the planner prompt names every tool and its schema offers no other', () => {
    for (const n of TOOL_NAMES) expect(PLAN_INSTRUCTIONS, n).toContain(n);
    const text = JSON.stringify(PLAN_SCHEMA);
    for (const n of TOOL_NAMES) expect(text, n).toContain(n);
  });
  it('no source of the Aqeel package reads a free-text memory or loads a skill', () => {
    const dir = path.resolve(import.meta.dirname, '../src');
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.ts')).map((e) => path.join(e.parentPath, e.name));
    for (const f of files) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/SKILL\.md|\.claude\/skills|aqeel[_-]?memory|free[_-]?text[_-]?memory/i);
  });
});
