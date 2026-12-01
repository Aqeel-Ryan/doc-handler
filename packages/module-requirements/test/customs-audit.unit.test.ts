import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { NO_AUDIT, selectForAudit, type AuditFacts, type AuditSettings } from '../src/customs-audit.ts';

const facts = (o: Partial<AuditFacts> = {}): AuditFacts => ({ jobId: randomUUID(), customer: 'Argus Trading W.L.L', origins: ['CN'], value: 1000, currency: 'USD', codes: ['690721000001'], declarantFilings: 50, ...o });
const set = (o: Partial<AuditSettings> = {}): AuditSettings => ({ ...NO_AUDIT, ...o });

describe('choosing a declaration for audit', () => {
  it('with nothing set, nothing is audited', () => { expect(selectForAudit(NO_AUDIT, facts())).toEqual([]); });
  it('100 percent audits everything; the sample is a fixed fraction chosen by the job itself, so the same job is always in or out', () => {
    expect(selectForAudit(set({ sample_percent: 100 }), facts())).toEqual(['in the 100% sample']);
    const f = facts();
    expect(selectForAudit(set({ sample_percent: 20 }), f)).toEqual(selectForAudit(set({ sample_percent: 20 }), f));
    const n = Array.from({ length: 400 }, () => selectForAudit(set({ sample_percent: 10 }), facts()).length).filter(Boolean).length;
    expect(n).toBeGreaterThan(15); expect(n).toBeLessThan(80); // about 40 of 400
  });
  it('the always-audit conditions: customer, origin, value above a limit in its own currency, code prefix, a new declarant', () => {
    expect(selectForAudit(set({ always_customers: ['argus trading'] }), facts())).toEqual(['customer on the always-audit list']);
    expect(selectForAudit(set({ always_origins: ['CN'] }), facts())).toEqual(['origin CN is on the always-audit list']);
    expect(selectForAudit(set({ value_above: 500, value_currency: 'USD' }), facts())).toEqual(['value above USD 500']);
    expect(selectForAudit(set({ value_above: 500, value_currency: 'QAR' }), facts())).toEqual([]); // another currency: not compared
    expect(selectForAudit(set({ always_codes: ['6907'] }), facts())).toEqual(['tariff code 690721000001 is on the always-audit list']);
    expect(selectForAudit(set({ new_declarant_filings: 5 }), facts({ declarantFilings: 3 }))).toEqual(['one of the declarant’s first 5 filings']);
    expect(selectForAudit(set({ new_declarant_filings: 5 }), facts({ declarantFilings: 6 }))).toEqual([]);
  });
});
