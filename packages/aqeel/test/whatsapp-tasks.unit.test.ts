// The staff line's task table (round 4.4; decision 67; docs/records/WHATSAPP-RECONCILE.md section 5) as code, against the record: every frozen tool has a row; propose_send never runs on WhatsApp; a money
// tool only where the Owner allows prices; a prepare tool is a confirm button (nothing is written before the press); a Manager runs only the reads the record marks "Manager: yes".
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_NAMES, TOOLS, WHATSAPP_TASKS, whatsappVerdict, type ToolName } from '../src/index.ts';

const md = fs.readFileSync(path.join(import.meta.dirname, '../../../docs/records/WHATSAPP-RECONCILE.md'), 'utf8');
const section = md.slice(md.indexOf('## 5. The Aqeel task table'), md.indexOf('## 6.'));
const rows = [...section.matchAll(/^\| \d+ \| `([a-z_]+)` \| ([^|]+) \| ([^|]+) \|$/gm)].map((m) => ({ tool: m[1] as ToolName, on: m[2]!.trim(), why: m[3]!.trim() }));
const coord = { role: 'coordinator' }, manager = { role: 'manager' };

describe('the task table in code equals the record', () => {
  it('every one of the 26 frozen tools has exactly one row, in code and in the record', () => {
    expect(rows).toHaveLength(26);
    expect(rows.map((r) => r.tool).sort()).toEqual([...TOOL_NAMES].sort());
    expect(Object.keys(WHATSAPP_TASKS).sort()).toEqual([...TOOL_NAMES].sort());
  });
  it('each row: no, prices only, by button, or yes; and who may use it', () => {
    for (const r of rows) {
      const row = WHATSAPP_TASKS[r.tool];
      if (/^\*\*no\*\*/.test(r.on)) expect(row.on, r.tool).toBe('no');
      else if (/^only where prices are allowed/.test(r.on)) expect(row.on, r.tool).toBe('prices');
      else if (/^yes, by button/.test(r.on)) expect(TOOLS[r.tool].kind === 'prepare' && r.tool !== 'prepare_rfq_from_text' ? 'button' : 'yes', r.tool).toBe(row.on);
      else expect(row.on, r.tool).toBe('yes');
      expect(row.manager, `${r.tool} manager`).toBe(/Manager: yes|For a Manager/.test(r.why));
    }
  });
});

describe('what each person may do on WhatsApp', () => {
  it('propose_send never runs on WhatsApp, for anyone, prices on or off', () => {
    for (const who of [coord, manager, { role: 'owner', alsoCoordinator: true }]) for (const p of [true, false]) expect(whatsappVerdict('propose_send', who, p)).toBe('no_send');
  });
  it('money tools only where the Owner allows prices', () => {
    for (const t of ['past_partner_quotes', 'rfq_money', 'read_partner_reply'] as ToolName[]) { expect(whatsappVerdict(t, coord, false), t).toBe('prices'); expect(whatsappVerdict(t, coord, true), t).toBe('run'); }
  });
  it('a prepare tool is deferred to a button; an act tool runs (it only builds a card, which becomes the button)', () => {
    for (const t of ['prepare_customer_questions', 'prepare_reminder', 'prepare_partner_followup', 'prepare_cover_note'] as ToolName[]) expect(whatsappVerdict(t, coord, false), t).toBe('defer');
    for (const t of ['propose_claim', 'propose_pass_on', 'propose_extend_deadline', 'propose_outcome', 'propose_choice_change'] as ToolName[]) expect(whatsappVerdict(t, coord, false), t).toBe('run');
  });
  it('a Manager: the rows the record marks for a Manager only (their RFQs, status, what needs them; rfq_money where prices are allowed); nothing that works an RFQ', () => {
    const allowed = TOOL_NAMES.filter((t) => whatsappVerdict(t, manager, true) === 'run');
    // round 5.0 (decision 51): plus their own saved answers (the two WhatsApp updates of a Manager): list them, and a card to change one (only their own kind: the card refuses any other)
    expect(allowed.sort()).toEqual(['find_rfqs', 'list_my_choices', 'propose_choice_change', 'rfq_money', 'rfq_status', 'what_needs_me']);
    expect(whatsappVerdict('rfq_money', manager, false)).toBe('prices');
    for (const t of TOOL_NAMES.filter((x) => TOOLS[x].kind !== 'read' && x !== 'propose_choice_change')) expect(['role', 'no_send'], t).toContain(whatsappVerdict(t, manager, true));
  });
  it('a plain Owner and the Admin run nothing (they have no staff line at all)', () => {
    for (const role of ['owner', 'admin']) for (const t of TOOL_NAMES) expect(['role', 'no_send'], `${role} ${t}`).toContain(whatsappVerdict(t, { role }, true));
  });
});
