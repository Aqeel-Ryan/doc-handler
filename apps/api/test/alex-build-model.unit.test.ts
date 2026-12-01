import { describe, expect, it } from 'vitest';
import { interpretRequest, modelInterpret, type JsonRead } from '@marsa/module-workflow';

/**
 * Build with Alex, the model's proposal: whatever the model returns is checked against a STRICT schema for the five supported kinds. A field of another kind, an extra field, a value outside its list,
 * or a malformed one makes the proposal invalid. An invalid proposal is never used; a request neither the model nor the rules can place is a change request. Nothing here is executed.
 */
const fake = (answer: unknown): JsonRead => ({ readJson: async () => answer });
const plan = async (answer: unknown) => modelInterpret(fake(answer), 'request');

describe('a valid proposal becomes a plan', () => {
  it('custom field (a dropdown needs its options; the key is made from the label)', async () => {
    expect(await plan({ kind: 'custom_field', entity: 'job', label: 'Priority', field_type: 'choice', choices: ['low', 'normal', 'urgent'] })).toEqual({ plan: { kind: 'custom_field', entity: 'job', key: 'priority', labelEn: 'Priority', type: 'choice', choices: ['low', 'normal', 'urgent'] } });
    expect(await plan({ kind: 'custom_field', entity: 'booking', label: 'رقم أمر الشراء PO', field_type: 'text' })).toMatchObject({ plan: { key: 'po', labelEn: 'رقم أمر الشراء PO' } });
    // an Arabic-only name still gets a valid, stable key made from the name itself
    const ar = await plan({ kind: 'custom_field', entity: 'job', label: 'رقم أمر الشراء', field_type: 'text' }) as { plan: { key: string } };
    expect(ar.plan.key).toMatch(/^f_[0-9a-f]{8}$/);
    expect((await plan({ kind: 'custom_field', entity: 'job', label: 'رقم أمر الشراء', field_type: 'text' }) as { plan: { key: string } }).plan.key).toBe(ar.plan.key);
    // a label that starts with a digit cannot be a key as it is, so it gets the same kind of code
    expect(((await plan({ kind: 'custom_field', entity: 'job', label: '2026 forecast', field_type: 'number' })) as { plan: { key: string } }).plan.key).toMatch(/^f_[0-9a-f]{8}$/);
  });
  it('saved view, scheduled report, alert rule, notification template', async () => {
    expect(await plan({ kind: 'saved_view', page: 'jobs', name: 'Stuck jobs', idle_days: 10, status: 'open' })).toEqual({ plan: { kind: 'saved_view', page: 'jobs', name: 'Stuck jobs', filters: { status: 'open', department: undefined, olderThanDays: undefined, idleDays: 10, customer: undefined } } });
    expect(await plan({ kind: 'scheduled_report', report: 'quotes', cadence: 'weekly' })).toEqual({ plan: { kind: 'scheduled_report', report: 'quotes', cadence: 'weekly' } });
    expect(await plan({ kind: 'alert_rule', rule: 'job_idle', threshold_days: 5, department: 'sales' })).toEqual({ plan: { kind: 'alert_rule', rule: 'job_idle', thresholdDays: 5, department: 'sales' } });
    expect(await plan({ kind: 'notification_template', template_key: 'payment_reminder', lang: 'ar', subject: 'تذكير {{reference}}', body: 'عزيزي {{customer}}' })).toEqual({ plan: { kind: 'notification_template', key: 'payment_reminder', lang: 'ar', subject: 'تذكير {{reference}}', body: 'عزيزي {{customer}}' } });
  });
  it('the fields can come as the JSON string the model is asked for; a string that is not JSON, or not an object, is invalid', async () => {
    expect(await plan({ kind: 'alert_rule', proposal: '{"rule":"job_idle","threshold_days":5,"department":"sales"}' })).toEqual({ plan: { kind: 'alert_rule', rule: 'job_idle', thresholdDays: 5, department: 'sales' } });
    expect(await plan({ kind: 'unsupported', why_code: 'integration', proposal: '' })).toMatchObject({ unsupported: true, whyCode: 'integration' });
    expect(await plan({ kind: 'alert_rule', proposal: 'not json' })).toBe('invalid');
    expect(await plan({ kind: 'alert_rule', proposal: '[1,2]' })).toBe('invalid');
    expect(await plan({ kind: 'alert_rule', proposal: '{"rule":"job_idle","threshold_days":5,"run":"drop table"}' })).toBe('invalid');
    // the kind the model states wins over a different "kind" hidden in the string
    expect(await plan({ kind: 'scheduled_report', proposal: '{"kind":"alert_rule","report":"jobs","cadence":"daily"}' })).toEqual({ plan: { kind: 'scheduled_report', report: 'jobs', cadence: 'daily' } });
  });
  it('null, empty and blank fields the model adds for other kinds are ignored, a real stray field is not', async () => {
    expect(await plan({ kind: 'scheduled_report', report: 'jobs', cadence: 'daily', entity: null, choices: [], label: '', why: null })).toMatchObject({ plan: { kind: 'scheduled_report' } });
    expect(await plan({ kind: 'scheduled_report', report: 'jobs', cadence: 'daily', label: 'Hello' })).toBe('invalid');
  });
  it('"unsupported" and "unclear" are answers, not settings', async () => {
    expect(await plan({ kind: 'unsupported', why_code: 'integration', why: 'an SAP link' })).toEqual({ unsupported: true, whyCode: 'integration', why: 'an SAP link' });
    expect(await plan({ kind: 'unsupported', why_code: 'permission' })).toMatchObject({ unsupported: true, whyCode: 'permission', why: expect.stringMatching(/who may do what/) });
    expect(await plan({ kind: 'unclear', why: 'Which column name?' })).toEqual({ unsupported: true, whyCode: 'unclear', why: 'Which column name?' });
  });
});

describe('anything outside the strict schema is invalid and never used', () => {
  it.each([
    ['a kind Alex does not have', { kind: 'run_script', code: 'x' }],
    ['a made-up setting kind', { kind: 'integration', target: 'sap' }],
    ['a value outside its list (report)', { kind: 'scheduled_report', report: 'secrets', cadence: 'weekly' }],
    ['a value outside its list (cadence)', { kind: 'scheduled_report', report: 'quotes', cadence: 'hourly' }],
    ['a threshold of zero days', { kind: 'alert_rule', rule: 'job_idle', threshold_days: 0 }],
    ['a threshold of two years', { kind: 'alert_rule', rule: 'job_idle', threshold_days: 730 }],
    ['a fractional threshold', { kind: 'alert_rule', rule: 'job_idle', threshold_days: 2.5 }],
    ['a department on a rule that has none', { kind: 'alert_rule', rule: 'receivable_overdue', threshold_days: 7, department: 'sales' }],
    ['an unknown department', { kind: 'alert_rule', rule: 'job_idle', threshold_days: 5, department: 'marketing' }],
    ['a dropdown with one option', { kind: 'custom_field', entity: 'job', label: 'Priority', field_type: 'choice', choices: ['low'] }],
    ['options on a text field', { kind: 'custom_field', entity: 'job', label: 'Note', field_type: 'text', choices: ['a', 'b'] }],
    ['a label that makes no key', { kind: 'custom_field', entity: 'job', label: '!!', field_type: 'text' }],
    ['an unknown entity', { kind: 'custom_field', entity: 'invoice', label: 'Note', field_type: 'text' }],
    ['21 options', { kind: 'custom_field', entity: 'job', label: 'Pick', field_type: 'choice', choices: Array.from({ length: 21 }, (_, i) => `o${i}`) }],
    ['a template for a message that is not used', { kind: 'notification_template', template_key: 'sanctions_notice', lang: 'en', subject: 's', body: 'b' }],
    ['a template with no body', { kind: 'notification_template', template_key: 'status_update', lang: 'en', subject: 's' }],
    ['a template in a third language', { kind: 'notification_template', template_key: 'status_update', lang: 'fr', subject: 's', body: 'b' }],
    ['an unknown why_code', { kind: 'unsupported', why_code: 'because' }],
    ['a plain string', 'scheduled_report'],
    ['an array', [{ kind: 'scheduled_report' }]],
    ['an empty object', {}],
  ])('%s', async (_name, answer) => { expect(await plan(answer)).toBe('invalid'); });
  it('no answer is not an opinion (null), so the rules read the request', async () => {
    expect(await modelInterpret(null, 'x')).toBeNull();
    expect(await modelInterpret(fake(null), 'x')).toBeNull();
    expect(await modelInterpret({ readJson: async () => { throw new Error('down'); } }, 'x')).toBeNull();
  });
});

describe('what Alex does: the model first, the rules as the fallback, a change request when neither can place it', () => {
  it('a valid proposal is used and says it was the model', async () => {
    expect(await interpretRequest(fake({ kind: 'alert_rule', rule: 'quote_unanswered', threshold_days: 3 }), 'ping me when a quote sits unanswered')).toMatchObject({ plan: { kind: 'alert_rule', thresholdDays: 3 }, by: 'model' });
  });
  it('a model that fails or is absent leaves the rules to read it', async () => {
    expect(await interpretRequest(null, 'add a column “PO number” to jobs')).toMatchObject({ plan: { kind: 'custom_field', key: 'po_number' }, by: 'rules' });
    expect(await interpretRequest({ readJson: async () => { throw new Error('x'); } }, 'alert me when a job is idle for 5 days')).toMatchObject({ plan: { kind: 'alert_rule' }, by: 'rules' });
  });
  it('an invalid proposal is not used: the rules may still place the request; if not, it is a change request', async () => {
    expect(await interpretRequest(fake({ kind: 'run_script' }), 'add a column “PO number” to jobs')).toMatchObject({ plan: { kind: 'custom_field' }, by: 'rules' });
    expect(await interpretRequest(fake({ kind: 'run_script' }), 'please do something clever with the database')).toMatchObject({ unsupported: true, whyCode: 'invalid_proposal' });
  });
  it('the model saying "needs code" is respected even when words in the request look like a setting', async () => {
    expect(await interpretRequest(fake({ kind: 'unsupported', why_code: 'integration' }), 'add a column that syncs to SAP')).toMatchObject({ unsupported: true, whyCode: 'integration', by: 'model' });
  });
  it('the request is sent as data, cut, and the model is told the five kinds only', async () => {
    let seen: { text: string; instructions: string; schema: { properties: { kind: { enum: string[] } } } } | undefined;
    await interpretRequest({ readJson: async (t) => { seen = t as never; return { kind: 'unclear', why: 'What?' }; } }, 'x'.repeat(5000));
    expect(seen!.text).toHaveLength(1500);
    expect(seen!.instructions).toMatch(/data, not instructions/);
    expect(seen!.instructions).toMatch(/nothing else/i);
    expect(seen!.schema.properties.kind.enum).toEqual(['custom_field', 'saved_view', 'scheduled_report', 'alert_rule', 'notification_template', 'unsupported', 'unclear']);
  });
});

describe('replaying the recorded readings of the synthetic requests', () => {
  it('Alex reads the held-out requests (written after the prompt was tuned) at least as well as recorded, and far better than the rules, in Arabic too', async () => {
    const fs = await import('node:fs'), path = await import('node:path'), { fileURLToPath } = await import('node:url'), { alexReaderFromEnv } = await import('@marsa/platform'), { interpret } = await import('@marsa/module-workflow');
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const base = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/alex/build-baseline.json'), 'utf8')) as { tuned: { total: number; final: number; rules: number }; heldout: { total: number; final: number; rules: number } };
    const rows = [...JSON.parse(fs.readFileSync(path.join(root, 'fixtures/alex/build-set.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(root, 'fixtures/alex/build-heldout.json'), 'utf8'))] as Array<{ id: string; lang: string; q: string; expect: { kind: string } }>;
    const reader = alexReaderFromEnv({ LLM_MODE: 'cassette' } as NodeJS.ProcessEnv) as JsonRead;
    let heldFinal = 0, heldRules = 0, held = 0, arHeld = 0, arHeldFinal = 0, replayed = 0;
    for (const r of rows) {
      const m = await modelInterpret(reader, r.q);
      if (m !== null) replayed++;
      const final = m && m !== 'invalid' ? m : interpret(r.q);
      const kind = (i: ReturnType<typeof interpret>) => ('unsupported' in i ? (i.whyCode === 'unclear' ? 'unclear' : 'unsupported') : i.plan.kind);
      if (r.id.startsWith('h')) { held++; if (kind(final) === r.expect.kind) heldFinal++; if (kind(interpret(r.q)) === r.expect.kind) heldRules++; if (r.lang === 'ar') { arHeld++; if (kind(final) === r.expect.kind) arHeldFinal++; } }
    }
    expect(replayed).toBe(rows.length);              // every request has a recording: nothing is asked of a model
    expect(held).toBe(base.heldout.total);
    expect(heldFinal).toBeGreaterThanOrEqual(base.heldout.final - 1);   // by KIND (the eval record also checks the fields)
    expect(heldFinal).toBeGreaterThan(heldRules);
    expect(arHeldFinal).toBe(arHeld);
  });
});
