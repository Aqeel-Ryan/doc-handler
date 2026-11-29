import { describe, expect, it } from 'vitest';
import { EMAIL_KINDS, placeholderProblems, renderMsg, renderText, sampleVars, templateProblems } from '../src/index.ts';
import { introMessage } from '../src/handover.ts';
import { listMessage } from '../src/followups/engine.ts';

const refs = { reference: 'J-26-00777', booking: 'BKG-SYN-77', bl: 'SWB-SYN-3001', customer: 'Argus Trading', company: 'Demo Forwarder W.L.L' };
const refsAr = { ...refs, customer: 'شركة أرغوس للتجارة' };
const items = [{ doc_type: 'commercial_invoice', problem: false }, { doc_type: 'packing_list', problem: false }];

describe('the system defaults are the wording the code uses', () => {
  for (const [key, kind] of [['document_request', 'request'], ['document_followup', 'followup']] as const) {
    it(`${key}: the shipped template, filled with its sample values, is exactly what the drafting code writes (English and Arabic)`, () => {
      const code = listMessage(kind, items, refs, `[J-26-00777] ${kind === 'request' ? 'Documents needed' : 'Documents still needed'}`);
      const codeAr = listMessage(kind, items, refsAr, `[J-26-00777] ${kind === 'request' ? 'Documents needed' : 'Documents still needed'}`);
      const d = EMAIL_KINDS[key]!.defaults;
      expect(renderMsg(key, d.en, sampleVars(key, 'en'))).toMatchObject({ subject: code.en().subject, body: code.en().body, empty: [] });
      expect(renderMsg(key, d.ar, sampleVars(key, 'ar'))).toMatchObject({ subject: codeAr.ar().subject, body: codeAr.ar().body, empty: [] });
    });
  }
  it('handover_intro: the same, with a person taking over', () => {
    const code = introMessage({ reference: 'J-26-00777', customer: 'Argus Trading', person: 'Omar Haddad', dept: 'operations', company: refs.company, subject: '[J-26-00777] Your shipment' });
    const codeAr = introMessage({ reference: 'J-26-00777', customer: 'Argus Trading', person: 'عمر حداد', dept: 'operations', company: refs.company, subject: '[J-26-00777] Your shipment' });
    const d = EMAIL_KINDS.handover_intro!.defaults;
    expect(renderMsg('handover_intro', d.en, sampleVars('handover_intro', 'en'))).toMatchObject({ subject: code.en().subject, body: code.en().body });
    // the Arabic sample greets the customer by its Arabic sample name, so compare from the greeting on
    expect(renderMsg('handover_intro', d.ar, { ...sampleVars('handover_intro', 'ar'), customer_name: 'Argus Trading' })).toMatchObject({ subject: codeAr.ar().subject, body: codeAr.ar().body });
  });
  it('every default uses only its own fields, and each kind names its module', () => {
    for (const k of Object.values(EMAIL_KINDS)) {
      for (const l of ['en', 'ar'] as const) expect(templateProblems(k.key, k.defaults[l]), `${k.key} ${l}`).toEqual([]);
      expect(['ops_docs', 'core']).toContain(k.module);
      expect(k.fields.map((f) => f.name)).toEqual([...new Set(k.fields.map((f) => f.name))]);
    }
  });
});

describe('placeholders', () => {
  it('an unknown or misspelled field is rejected with the nearest real one and the list of fields', () => {
    const p = placeholderProblems('document_request', 'Dear {{custmer_name}}, job {{job_nmber}} {{secret}}', 'Body');
    expect(p).toHaveLength(3);
    expect(p[0]).toMatch(/“\{\{custmer_name\}\}” is not a field of this email \(did you mean \{\{customer_name\}\}\?\)/);
    expect(p[0]).toMatch(/The fields are: \{\{customer_name\}\}/);
  });
  it('braces that do not close are rejected; text that only looks like code is just text', () => {
    expect(placeholderProblems('document_request', 'Hello {{customer_name', 'Body')[0]).toMatch(/not closed/);
    expect(placeholderProblems('document_request', 'Total ${1+1} <script>alert(1)</script> {job_number} `x`', 'Body')).toEqual([]);
    expect(renderText('document_request', 'Total ${1+1} {job_number}', { job_number: 'J-1' }).text).toBe('Total ${1+1} {job_number}');
  });
  it('a field is replaced by text and nothing else: a value that looks like a field or like code stays as it is', () => {
    expect(renderText('document_request', '{{customer_name}}', { customer_name: '{{job_number}} ${x} <b>', job_number: 'J-1' }).text).toBe('{{job_number}} ${x} <b>');
  });
  it('a required field the text uses with no value is named; one it does not use is not', () => {
    expect(renderText('document_request', 'Job {{job_number}} for {{customer_name}}', { customer_name: 'A', job_number: '  ' })).toEqual({ text: 'Job  for A', empty: ['job_number'] });
    expect(renderText('document_request', 'Dear {{customer_name}}', { customer_name: '' })).toEqual({ text: 'Dear ', empty: [] }); // not required
    expect(renderText('document_request', 'No fields', {}).empty).toEqual([]);
  });
});
