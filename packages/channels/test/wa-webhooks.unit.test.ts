/**
 * EV2: the Meta webhook templates in fixtures/agent-cases/whatsapp/webhooks are well-formed and fill. This checks the
 * fixtures only; what the parser makes of them is tested in the acceptance tests (EV1).
 */
import { describe, expect, it } from 'vitest';
import { BUSINESS, fillTemplate, loadTemplate, placeholders, TEMPLATE_NAMES, webhook } from '../../../fixtures/agent-cases/whatsapp/webhooks.ts';
import { CASE_IDS, loadCase } from '../../../fixtures/agent-cases/whatsapp/cases.ts';

const sample = (name: string) => `sample-${name}`;

describe('Meta webhook templates', () => {
  it('there is one for every message kind the cases use, and every template is used', () => {
    const used = new Set(CASE_IDS.flatMap((id) => loadCase(id).inbound.map((s) => s.template)));
    for (const t of used) expect(TEMPLATE_NAMES).toContain(t);
    // list replies (row ids are chat's), statuses and template quick replies are not sent by a case step: the parser tests (CH2) and EV1 use them
    expect(TEMPLATE_NAMES.filter((t) => !used.has(t)).sort()).toEqual(['list-reply', 'statuses', 'template-quick-reply']);
  });

  describe.each(TEMPLATE_NAMES)('%s', (name) => {
    const t = loadTemplate(name) as any;

    it('has the shape of a Cloud API messages webhook', () => {
      expect(t.object).toBe('whatsapp_business_account');
      expect(t.entry).toHaveLength(1);
      const [change] = t.entry[0].changes;
      expect(change.field).toBe('messages');
      expect(change.value.messaging_product).toBe('whatsapp');
      expect(change.value.metadata).toEqual({ display_phone_number: '{{displayPhoneNumber}}', phone_number_id: '{{phoneNumberId}}' });
      const msgs = change.value.messages ?? [];
      const statuses = change.value.statuses ?? [];
      expect(msgs.length + statuses.length).toBeGreaterThan(0);
      for (const m of msgs) {
        expect(Object.keys(m)).toEqual(expect.arrayContaining(['from', 'id', 'timestamp', 'type']));
        expect(m[m.type], `${name}: body under "${m.type}"`).toBeDefined();
        if (m.context) expect(Object.keys(m.context).sort()).toEqual(['from', 'id']);
      }
      if (msgs.length) expect(change.value.contacts[0].wa_id).toBe('{{waId}}');
    });

    it('fills every placeholder, and refuses a missing one', () => {
      const names = placeholders(t);
      expect(names.length).toBeGreaterThan(0);
      const vars = Object.fromEntries(names.map((n) => [n, sample(n)]));
      const filled = JSON.stringify(fillTemplate(t, vars));
      expect(filled).not.toContain('{{');
      for (const n of names) expect(filled).toContain(sample(n));
      expect(() => fillTemplate(t, {})).toThrow(/no value/);
      const withoutBusiness = Object.fromEntries(names.filter((n) => !(n in BUSINESS)).map((n) => [n, sample(n)]));
      expect(JSON.stringify(webhook(name, withoutBusiness))).toContain(BUSINESS.phoneNumberId);
    });
  });

  it('a reply quotes the message it answers: context.id on buttons, list rows and quoted text', () => {
    for (const name of ['button-reply', 'template-quick-reply', 'list-reply', 'text-quoting']) {
      expect((loadTemplate(name) as any).entry[0].changes[0].value.messages[0].context.id).toBe('{{contextId}}');
    }
    for (const name of ['text', 'document', 'document-no-caption', 'image']) {
      expect((loadTemplate(name) as any).entry[0].changes[0].value.messages[0].context).toBeUndefined();
    }
  });

  it('the batch holds three files, with the caption on the first only (as WhatsApp sends a forwarded album)', () => {
    const msgs = (loadTemplate('batch-three-files') as any).entry[0].changes[0].value.messages;
    expect(msgs.map((m: any) => m.type)).toEqual(['document', 'document', 'document']);
    expect(msgs.map((m: any) => 'caption' in m.document)).toEqual([true, false, false]);
    expect(new Set(msgs.map((m: any) => m.id)).size).toBe(3);
  });
});
