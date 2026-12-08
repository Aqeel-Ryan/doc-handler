// WHATSAPP-TEMPLATES K4 and K5 (round 4.4): the staff line's 17 templates in code are exactly the record's (docs/records/WHATSAPP-TEMPLATES.md section 3.2): the names, the kinds, the words and the one
// "Show the request" button of the two approval templates. The staff line sends only these, the customer line only its own three; the sanctions alert never goes to the staff line (the owner's ruling).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CUSTOMER_TEMPLATES, isCustomerTemplate } from '../src/whatsapp/index.ts';
import { COORDINATOR_KINDS, fillStaff, isStaffTemplate, KIND_TEMPLATE, MANAGER_KINDS, NEVER_ON_STAFF_LINE, STAFF_KINDS, STAFF_TEMPLATES, staffParams, StaffParamRefused, type StaffTemplateName } from '../src/staffline/index.ts';

const md = fs.readFileSync(path.join(import.meta.dirname, '../../../docs/records/WHATSAPP-TEMPLATES.md'), 'utf8');
const section = md.slice(md.indexOf('### 3.2'), md.indexOf('### 3.3'));
const rows = [...section.matchAll(/^\| `([a-z0-9_]+)` \| ([^|]+) \| [^|]+ \| `([^`]+)` \| ([^\n]+) \|$/gm)].map((m) => ({ name: m[1]!, kind: /`([a-z_]+)`/.exec(m[2]!)?.[1] ?? null, body: m[3]!, vars: m[4]! }));

describe('the staff templates in code equal the record (K4)', () => {
  it('the same 17 names, each with its kind and its words, word for word', () => {
    expect(rows).toHaveLength(17);
    expect(rows.map((r) => r.name).sort()).toEqual(Object.keys(STAFF_TEMPLATES).sort());
    for (const r of rows) {
      const t = STAFF_TEMPLATES[r.name as StaffTemplateName];
      expect(t.body, r.name).toBe(r.body);
      expect(t.kind, r.name).toBe(r.name === 'spot_more_updates' ? null : r.kind);
      expect(t.button !== null, `${r.name} button`).toBe(/QUICK_REPLY `Show the request`/.test(r.vars));
      expect(t.params.length, `${r.name} variables`).toBe((r.body.match(/\{\{\d\}\}/g) ?? []).length);
    }
    expect(STAFF_TEMPLATES.spot_approval_needed.button).toBe('Show the request');
    expect(STAFF_TEMPLATES.spot_approval_reminder.button).toBe('Show the request');
  });
});

describe('each line sends only its own templates (K5)', () => {
  it('no name is both a customer and a staff template; each side refuses the other side\'s names', () => {
    for (const n of Object.keys(STAFF_TEMPLATES)) expect(isCustomerTemplate(n), n).toBe(false);
    for (const n of Object.keys(CUSTOMER_TEMPLATES)) expect(isStaffTemplate(n), n).toBe(false);
  });
});

describe('the sanctions alert never goes to the staff line (the owner, 8 Dec 2026)', () => {
  it('no kind maps to the sanctions template, and the sanctions kind is not a staff-line kind; the Admin\'s account_locked neither', () => {
    expect(NEVER_ON_STAFF_LINE.has('sanctions')).toBe(true);
    expect(STAFF_KINDS).not.toContain('sanctions');
    expect(STAFF_KINDS).not.toContain('account_locked');
    expect(Object.values(KIND_TEMPLATE)).not.toContain('spot_sanctions_review');
    expect([...COORDINATOR_KINDS, ...MANAGER_KINDS]).not.toContain('sanctions');
  });
  it('every kind a person can switch on has its template', () => {
    for (const k of [...COORDINATOR_KINDS, ...MANAGER_KINDS]) expect(KIND_TEMPLATE[k], k).toBeTruthy();
    expect(new Set([...COORDINATOR_KINDS, ...MANAGER_KINDS])).toEqual(new Set(STAFF_KINDS));
  });
});

describe('a template carries only a reference, hours, a date or a count (AQEEL J10)', () => {
  it('the right shapes pass and are filled into the fixed words', () => {
    expect(staffParams('spot_rfq_unclaimed', ['RFQ-2026-0042', '4'])).toEqual(['RFQ-2026-0042', '4']);
    expect(fillStaff('spot_rfq_unclaimed', ['RFQ-2026-0042', '4'])).toBe('RFQ RFQ-2026-0042 has waited 4 working hours and nobody has claimed it. Open MARSA Spot to claim it.');
    expect(staffParams('spot_mail_unhandled', ['8 Dec 2026 10:42'])).toHaveLength(1);
    expect(staffParams('spot_lcl_digest_ready', ['7 Dec 2026'])).toHaveLength(1);
    expect(staffParams('spot_more_updates', ['5'])).toEqual(['5']);
  });
  it('a name, an amount, words or a wrong count of values are refused', () => {
    for (const [n, v] of [['spot_rfq_new', ['Acme Trading']], ['spot_rfq_new', ['USD 1,200']], ['spot_rfq_unclaimed', ['RFQ-2026-0042', 'four']], ['spot_mail_unhandled', ['Mail from Ahmed']],
      ['spot_more_updates', ['5', '6']], ['spot_rfq_new', []], ['spot_draft_ready', ['RFQ-2026-0042 for Acme']]] as Array<[StaffTemplateName, string[]]>) {
      expect(() => staffParams(n, v), `${n} ${v.join('|')}`).toThrow(StaffParamRefused);
    }
  });
});
