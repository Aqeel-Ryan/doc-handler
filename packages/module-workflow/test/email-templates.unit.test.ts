import { describe, expect, it } from 'vitest';
import { templateWarnings, chaseFields, chaseMessage, chaseMessageAr, EMAIL_KINDS, fieldValues, liveStatusLines, milestoneMessages, rfqFields, rfqMessage, statusFields, statusMessage, statusMessageAr, transshipmentMessage, truckRequestFields, truckRequestMessage, type EmailMsg, type JobRow, placeholderProblems, renderMsg, renderText, sampleVars, templateProblems } from '../src/index.ts';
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
      const d = EMAIL_KINDS[key]!.defaults as { en: EmailMsg; ar: EmailMsg };
      expect(renderMsg(key, d.en, sampleVars(key, 'en'))).toMatchObject({ subject: code.en().subject, body: code.en().body, empty: [] });
      expect(renderMsg(key, d.ar, sampleVars(key, 'ar'))).toMatchObject({ subject: codeAr.ar().subject, body: codeAr.ar().body, empty: [] });
    });
  }
  it('handover_intro: the same, with a person taking over', () => {
    const code = introMessage({ reference: 'J-26-00777', customer: 'Argus Trading', person: 'Omar Haddad', dept: 'operations', company: refs.company, subject: '[J-26-00777] Your shipment' });
    const codeAr = introMessage({ reference: 'J-26-00777', customer: 'Argus Trading', person: 'عمر حداد', dept: 'operations', company: refs.company, subject: '[J-26-00777] Your shipment' });
    const d = EMAIL_KINDS.handover_intro!.defaults as { en: EmailMsg; ar: EmailMsg };
    expect(renderMsg('handover_intro', d.en, sampleVars('handover_intro', 'en'))).toMatchObject({ subject: code.en().subject, body: code.en().body });
    // the Arabic sample greets the customer by its Arabic sample name, so compare from the greeting on
    expect(renderMsg('handover_intro', d.ar, { ...sampleVars('handover_intro', 'ar'), customer_name: 'Argus Trading' })).toMatchObject({ subject: codeAr.ar().subject, body: codeAr.ar().body });
  });
  it('every default uses only its own fields, and each kind names its module', () => {
    for (const k of Object.values(EMAIL_KINDS)) {
      for (const l of k.languages) expect(templateProblems(k.key, k.defaults[l]!), `${k.key} ${l}`).toEqual([]);
      expect(['ops_docs', 'core', 'sales', 'customs', 'transport', 'accounts']).toContain(k.module);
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


// ── the types added for the pilot: every default is pinned to the wording the code already wrote ──
const job = (o: Partial<JobRow> = {}) => ({
  id: 'j1', reference: 'J-26-00777', customer_name: 'Argus Trading', customer_email: 'sara@argus.example', stage: 'in_transit', current_department: 'operations', status: 'open',
  origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad', mode: 'FCL', container_count: 2, container_type: '40HC', commodity: 'Auto parts',
  weight_kg: 12000, volume_cbm: null, incoterm: 'FOB', ready_date: '2026-12-01', required_by: '2026-12-20', shipment_id: null, ...o,
}) as unknown as JobRow;
const facts = (j: JobRow) => ({ reference: j.reference, customer: j.customer_name, booking: 'BKG-SYN-77', bl: 'SWB-SYN-3001', company: 'Demo Forwarder W.L.L', port: 'Hamad', eta: '2026-12-05', containers: 'MSKU1234565' });
const nobody = { sender_name: null, sender_role: null };
const live = { legs: [{ vessel: 'MV Example', voyage: '12E', from: 'Busan', to: 'Hamad', departure: '2026-11-20', departureMoved: false, arrival: '2026-12-05', arrivalMoved: true }], updatedAt: '2026-11-28', source: 'carrier_email', booking: null, bl: 'SWB-SYN-3001' };
const sameAs = (kind: string, lang: 'en' | 'ar', vars: Record<string, string | null>, code: EmailMsg) => {
  const d = EMAIL_KINDS[kind]!.defaults[lang]!;
  expect(renderMsg(kind, d, vars), `${kind} ${lang}`).toEqual({ subject: code.subject, body: code.body, empty: [] });
};

describe('status updates and customs status notices: the default is the code’s wording, in every variant', () => {
  const company = 'Demo Forwarder W.L.L';
  const at = new Date('2026-12-05T10:00:00Z');
  for (const kind of ['status_update', 'customs_status']) {
    for (const [name, j, lv] of [['no live data', job(), null], ['with live data', job({ stage: 'arrival_notice' }), live], ['a customer with no name', job({ customer_name: null, stage: 'documents' }), live]] as const) {
      it(`${kind}: a plain answer, ${name}`, () => {
        const base = fieldValues(facts(j), nobody);
        sameAs(kind, 'en', { ...base('en'), ...statusFields(j, lv, new Date(), 'en') }, statusMessage(j, company, lv));
        sameAs(kind, 'ar', { ...base('ar'), ...statusFields(j, lv, new Date(), 'ar') }, statusMessageAr(j, company, lv));
      });
    }
  }
  it('a milestone: "Latest:" in front of where it stands, and the milestone’s own sentence (customs held and released use the customs template, the same words to begin with)', () => {
    for (const label of ['Arrived', 'held by customs', 'released by customs', 'Something unlisted']) for (const container of [null, 'MSKU1234565']) {
      const j = job(), m = milestoneMessages(j, company, live, { label, at, container });
      const base = fieldValues(facts(j), nobody);
      const kind = /customs/.test(label) ? 'customs_status' : 'status_update';
      sameAs(kind, 'en', { ...base('en'), ...statusFields(j, live, at, 'en', { status: m.said?.en, latest: `Latest: ${m.line}` }) }, m.en);
      sameAs(kind, 'ar', { ...base('ar'), ...statusFields(j, live, at, 'ar', { status: m.said?.ar, latest: `آخر مستجد: ${m.lineAr}` }) }, m.ar);
    }
  });
  it('a transshipment notice: its sentence is where it stands', () => {
    for (const what of ['hub', 'rollover', 'later_connection', 'hub_changed'] as const) {
      const j = job(), spec = { kind: 'transshipment_notice', what, container: 'MSKU1234565', location: 'Jebel Ali', to: '2026-12-09' } as const;
      const t = transshipmentMessage(j, company, live, spec);
      const base = fieldValues(facts(j), nobody);
      sameAs('status_update', 'en', { ...base('en'), ...statusFields(j, live, new Date(), 'en', { status: transshipmentSentenceOf(spec).en }) }, t.en);
      sameAs('status_update', 'ar', { ...base('ar'), ...statusFields(j, live, new Date(), 'ar', { status: transshipmentSentenceOf(spec).ar }) }, t.ar);
    }
  });
  it('the journey lines are the code’s own lines', () => {
    expect(statusFields(job(), live, new Date('2026-12-06T00:00:00Z'), 'en').journey_lines).toBe(liveStatusLines(live, new Date('2026-12-06T00:00:00Z')).join('\n'));
    expect(statusFields(job(), null, new Date(), 'en').journey_lines).toBe('');
  });
});
import { transshipmentSentence as transshipmentSentenceOf } from '../src/index.ts';

describe('chasers', () => {
  for (const kind of ['rfq', 'customer_quote', 'document_request', 'enquiry_clarification']) for (const step of [1, 2]) for (const subject of ['[J-26-00777] Our quotation', 'Re: [J-26-00777] Our quotation']) {
    it(`${kind}, reminder ${step}, subject “${subject}”`, () => {
      const m = { kind, subject, sent_at: new Date('2026-12-01T09:00:00Z') }, who = { reference: 'J-26-00777', customer_name: 'Argus Trading' };
      sameAs('chase', 'en', chaseFields(m, who, 'Demo Forwarder W.L.L', step, 'en'), chaseMessage(m, who, 'Demo Forwarder W.L.L', step));
      sameAs('chase', 'ar', chaseFields(m, who, 'Demo Forwarder W.L.L', step, 'ar'), chaseMessageAr(m, who, 'Demo Forwarder W.L.L', step));
    });
  }
  it('a customer with no name is greeted as the code greets them', () => {
    const m = { kind: 'rfq', subject: 'S', sent_at: new Date('2026-12-01T09:00:00Z') }, who = { reference: 'J-1', customer_name: null };
    sameAs('chase', 'en', chaseFields(m, who, 'Co', 1, 'en'), chaseMessage(m, who, 'Co', 1));
    sameAs('chase', 'ar', chaseFields(m, who, 'Co', 1, 'ar'), chaseMessageAr(m, who, 'Co', 1));
  });
});

describe('requests to partners, hauliers and suppliers (English only)', () => {
  const zone = { zone: 'Asia/Qatar', label: 'Qatar' }, deadline = new Date('2026-12-05T11:00:00Z');
  it('these three have an English template and no Arabic one', () => {
    for (const k of ['partner_request', 'truck_request', 'supplier_request']) { expect(EMAIL_KINDS[k]!.languages).toEqual(['en']); expect(EMAIL_KINDS[k]!.defaults.ar).toBeUndefined(); }
  });
  it('partner_request: a rate request, revised or not, with every optional line there or missing', () => {
    for (const revised of [false, true]) for (const j of [job(), job({ container_count: 0, weight_kg: null, incoterm: null, ready_date: null, required_by: null, mode: 'LCL', volume_cbm: 4 }), job({ container_count: 0, mode: null as never })]) {
      sameAs('partner_request', 'en', rfqFields(j, 'Gulf Freight Partners', 'Demo Forwarder W.L.L', deadline, zone, revised), rfqMessage(j, 'Gulf Freight Partners', 'Demo Forwarder W.L.L', deadline, zone, revised));
    }
  });
  it('truck_request: with and without a delivery date, a weight, a pickup port', () => {
    const order = (o: Record<string, unknown>) => ({ pickup_port: 'Hamad Port', delivery_area: 'Industrial Area', delivery_address: 'Warehouse 12, Industrial Area', equipment: '40HC', delivery_date: '2026-12-07', ...o }) as never;
    for (const [j, o] of [[job(), order({})], [job({ weight_kg: null, commodity: null }), order({ delivery_date: null, equipment: null })], [job(), order({ pickup_port: null, delivery_address: null, delivery_date: null })]] as const) {
      sameAs('truck_request', 'en', truckRequestFields(j, o, 'Al Noor Transport', 'Demo Forwarder W.L.L', deadline, zone), truckRequestMessage(j, o, 'Al Noor Transport', 'Demo Forwarder W.L.L', deadline, zone));
    }
  });
  it('supplier_request: the sentence the code wrote', () => {
    const d = EMAIL_KINDS.supplier_request!.defaults.en;
    expect(renderMsg('supplier_request', d, { supplier_name: 'Pacific Lines Ltd', invoice_number: 'INV-2291' })).toEqual({
      subject: 'Your invoice INV-2291: which shipment is it for?',
      body: 'Dear Pacific Lines Ltd team,\n\nWe received your invoice INV-2291 but cannot tell which shipment it is for. Please send us the bill of lading number or the customs declaration number (and the container number, if you have it) it relates to, and we will match and process it.\n\nThank you.', empty: [],
    });
  });
});

describe('merge fields of the new types', () => {
  it('each type lists its fields, every default uses only them, and every sample fills the default so a preview is never blank', () => {
    for (const key of ['status_update', 'customs_status', 'chase', 'partner_request', 'truck_request', 'supplier_request']) {
      const k = EMAIL_KINDS[key]!;
      expect(k.fields.length, key).toBeGreaterThanOrEqual(4);
      for (const l of k.languages) {
        expect(templateProblems(key, k.defaults[l]!), `${key} ${l}`).toEqual([]);
        const out = renderMsg(key, k.defaults[l]!, sampleVars(key, l));
        expect(out.empty, `${key} ${l}`).toEqual([]);
        expect(`${out.subject}${out.body}`, `${key} ${l}`).not.toMatch(/\{\{/);
      }
    }
  });
  it('a required field left empty is named, for each new type', () => {
    expect(renderMsg('status_update', EMAIL_KINDS.status_update!.defaults.en, { ...sampleVars('status_update', 'en'), status_line: '', job_number: ' ' }).empty.sort()).toEqual(['job_number', 'status_line']);
    expect(renderMsg('chase', EMAIL_KINDS.chase!.defaults.en, { ...sampleVars('chase', 'en'), reply_subject: '' }).empty).toEqual(['reply_subject']);
    expect(renderMsg('partner_request', EMAIL_KINDS.partner_request!.defaults.en, { ...sampleVars('partner_request', 'en'), partner_name: '' }).empty).toEqual(['partner_name']);
    expect(renderMsg('truck_request', EMAIL_KINDS.truck_request!.defaults.en, { ...sampleVars('truck_request', 'en'), haulier_name: '' }).empty).toEqual(['haulier_name']);
    expect(renderMsg('supplier_request', EMAIL_KINDS.supplier_request!.defaults.en, { ...sampleVars('supplier_request', 'en'), invoice_number: '' }).empty).toEqual(['invoice_number']);
  });
});

describe('a line that holds only an empty field leaves the text', () => {
  it('goes, and so does one blank line, so no gap is left; a field inside a sentence is just replaced by nothing', () => {
    expect(renderText('chase', 'A\n\n{{what_we_sent}}\n\nB', { what_we_sent: '' }).text).toBe('A\n\nB');
    expect(renderText('chase', 'A\n{{what_we_sent}}\n\nB', { what_we_sent: '' }).text).toBe('A\n\nB');
    expect(renderText('chase', '{{what_we_sent}}\n\nB', { what_we_sent: '' }).text).toBe('B');
    expect(renderText('chase', 'A\n\n{{what_we_sent}}\n\nB', { what_we_sent: 'X' }).text).toBe('A\n\nX\n\nB');
    expect(renderText('chase', 'We sent {{what_we_sent}} today', { what_we_sent: '' }).text).toBe('We sent  today');
  });
  it('a dropped line still counts for the required-field check', () => {
    expect(renderText('document_request', 'A\n\n{{requested_documents}}\n\nB', { requested_documents: '' })).toEqual({ text: 'A\n\nB', empty: ['requested_documents'] });
  });
});

describe('what a partner, a haulier or a supplier is never shown: our customer', () => {
  const CUSTOMER = 'ZZ Customer Trading Co', EMAIL = 'buyer@zz-customer.example', zone = { zone: 'Asia/Qatar', label: 'Qatar' }, deadline = new Date('2026-12-05T11:00:00Z');
  const secret = job({ customer_name: CUSTOMER, customer_email: EMAIL });
  const clean = (what: string, m: { subject: string; body: string }) => {
    for (const bad of [CUSTOMER, 'ZZ Customer', EMAIL, 'zz-customer']) expect(`${m.subject}\n${m.body}`, `${what} shows “${bad}”`).not.toContain(bad);
  };
  /** The one field that may carry the customer into a partner-facing email, and why. A template that does not use it cannot show them. */
  const ASKS_FOR_CUSTOMER: Record<string, string[]> = { chase: ['customer_name'] };   // on a reminder to a partner it holds the PARTNER's name; see below

  it('no partner-, haulier- or supplier-facing email has a customer field, except the ones listed here', () => {
    for (const key of ['partner_request', 'truck_request', 'supplier_request', 'chase']) {
      const names = EMAIL_KINDS[key]!.fields.map((f) => f.name).filter((n) => /customer|consignee|shipper|buyer|client|contact_(name|email|phone)/i.test(n));
      expect(names, key).toEqual(ASKS_FOR_CUSTOMER[key] ?? []);
    }
  });
  it('the default of partner_request, truck_request and supplier_request has no customer field in it, and a render for a job with a customer shows nothing of them', () => {
    for (const key of ['partner_request', 'truck_request', 'supplier_request']) {
      const d = EMAIL_KINDS[key]!.defaults.en;
      expect(`${d.subject}${d.body}`, key).not.toMatch(/\{\{\s*customer/);
      clean(`${key} sample`, renderMsg(key, d, sampleVars(key, 'en')));
    }
    clean('partner_request', rfqMessage(secret, 'Gulf Freight Partners', 'Demo Forwarder W.L.L', deadline, zone, true));
    clean('partner_request fields', { subject: '', body: JSON.stringify(rfqFields(secret, 'Gulf Freight Partners', 'Demo Forwarder W.L.L', deadline, zone, true)) });
    const order = { pickup_port: 'Hamad Port', delivery_area: 'Industrial Area', delivery_address: 'Warehouse 12, Industrial Area', equipment: '40HC', delivery_date: '2026-12-07' } as never;
    clean('truck_request', truckRequestMessage(secret, order, 'Al Noor Transport', 'Demo Forwarder W.L.L', deadline, zone));
    clean('truck_request fields', { subject: '', body: JSON.stringify(truckRequestFields(secret, order, 'Al Noor Transport', 'Demo Forwarder W.L.L', deadline, zone)) });
  });
  const rfq = { kind: 'rfq', subject: '[J-26-00777] Rate request', sent_at: new Date('2026-12-01T09:00:00Z') };
  it('a reminder about a rate request greets the partner by name, or "Dear Partner", and never the customer; the default and the code agree', () => {
    for (const [name, greeting, arGreeting] of [['Gulf Freight Partners', 'Dear Gulf Freight Partners team,', 'السيد/السيدة Gulf Freight Partners،'], [null, 'Dear Partner,', 'السيد/السيدة الشريك الكريم،'], ['  ', 'Dear Partner,', 'السيد/السيدة الشريك الكريم،']] as const) {
      const to = { reference: 'J-26-00777', customer_name: CUSTOMER, partner: { name } };
      for (const step of [1, 2]) {
        const en = chaseMessage(rfq, to, 'Demo Forwarder W.L.L', step), ar = chaseMessageAr(rfq, to, 'Demo Forwarder W.L.L', step);
        expect(en.body.startsWith(`${greeting}\n`)).toBe(true);
        expect(ar.body.startsWith(`${arGreeting}\n`)).toBe(true);
        clean('chase en', en); clean('chase ar', ar);
        sameAs('chase', 'en', chaseFields(rfq, to, 'Demo Forwarder W.L.L', step, 'en'), en);
        sameAs('chase', 'ar', chaseFields(rfq, to, 'Demo Forwarder W.L.L', step, 'ar'), ar);
        // {{customer_name}} is the customer's and nothing else: on a reminder to a partner it is EMPTY, and the partner's name is {{partner_name}}
        clean('chase fields', { subject: '', body: JSON.stringify(chaseFields(rfq, to, 'Demo Forwarder W.L.L', step, 'en')) });
        const f = chaseFields(rfq, to, 'Demo Forwarder W.L.L', step, 'en');
        expect(f.customer_name).toBeNull();
        expect(f.partner_name).toBe(name?.trim() || null);
        expect(renderMsg('chase', { subject: '{{reply_subject}}', body: 'Dear {{partner_name}} / {{customer_name}}.' }, f).body).toBe(`Dear ${name?.trim() ?? ''} / .`);
      }
    }
  });
  it('a reminder to the customer still greets the customer', () => {
    expect(chaseMessage({ ...rfq, kind: 'customer_quote' }, { reference: 'J-1', customer_name: CUSTOMER }, 'Co', 1).body.startsWith(`Dear ${CUSTOMER},\n`)).toBe(true);
  });
});


describe('merge fields of the types that go to a partner, a haulier or a supplier', () => {
  const PARTNER_TYPES = ['partner_request', 'truck_request', 'supplier_request'];
  it('none of them has customer_name; each has partner_name (a partner is never shown the customer)', () => {
    for (const k of PARTNER_TYPES) {
      const names = EMAIL_KINDS[k]!.fields.map((f) => f.name);
      expect(names, k).not.toContain('customer_name');
      expect(names, k).toContain('partner_name');
    }
    expect(EMAIL_KINDS.chase!.fields.map((f) => f.name)).toEqual(expect.arrayContaining(['partner_name', 'recipient_name', 'customer_name']));
  });
  it('saving one with {{customer_name}} is refused and the message names {{partner_name}}', () => {
    for (const k of PARTNER_TYPES) {
      const p = templateProblems(k, { subject: 'x', body: 'Dear {{customer_name}}' });
      expect(p, k).toHaveLength(1);
      expect(p[0], k).toMatch(/“\{\{customer_name\}\}” is not a field of this email \(did you mean \{\{partner_name\}\}\?\)/);
    }
  });
  it('a template already saved with it (saved before the field was taken away) is warned about, naming partner_name; one without it is not', () => {
    for (const k of PARTNER_TYPES) {
      expect(templateWarnings(k, { subject: 'S', body: 'Dear {{customer_name}}' }), k).toEqual(['{{customer_name}} is not part of this email, which goes to a partner. Use {{partner_name}}.']);
      expect(templateWarnings(k, { subject: 'S {{partner_name}}', body: 'Dear {{partner_name}}' }), k).toEqual([]);
    }
    expect(templateWarnings('chase', { subject: 'S', body: 'Dear {{customer_name}}' })[0]).toMatch(/Use \{\{partner_name\}\}/);
    expect(templateWarnings('chase', { subject: 'S', body: 'Dear {{recipient_name}}' })).toEqual([]);
    expect(templateWarnings('document_request', { subject: 'S', body: 'Dear {{customer_name}}' })).toEqual([]);   // a customer's email: the field is right
  });
  it('the code fills partner_name for each of them, and the customer’s name is nowhere in what it fills', () => {
    const zone = { zone: 'Asia/Qatar', label: 'Qatar' }, deadline = new Date('2026-12-05T11:00:00Z');
    const j = job({ customer_name: 'SECRET CUSTOMER LTD' });
    const order = { pickup_port: 'Hamad Port', delivery_area: 'Industrial Area', delivery_address: 'Warehouse 12', equipment: '40HC', delivery_date: null } as never;
    expect(rfqFields(j, 'Gulf Freight', 'Co', deadline, zone).partner_name).toBe('Gulf Freight');
    expect(truckRequestFields(j, order, 'Al Noor', 'Co', deadline, zone).partner_name).toBe('Al Noor');
    for (const f of [rfqFields(j, 'Gulf Freight', 'Co', deadline, zone), truckRequestFields(j, order, 'Al Noor', 'Co', deadline, zone)]) expect(JSON.stringify(f)).not.toContain('SECRET CUSTOMER');
  });
});
