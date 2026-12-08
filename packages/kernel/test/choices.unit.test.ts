import { describe, expect, it } from 'vitest';
import { CHOICES, choiceOf, CHOICE_KEYS, validChoice } from '../src/choices.ts';

/** The ask-once list (decision 18; the second batch's decision 2): a code-level list, each choice with its question, options and one line on each, in English and Arabic; allowed only where every option is safe. */
const NEVER = /send|approv|role|permission|visib|sanction|block|countr|customer_to_partner|protection|policy|admin|price|markup|margin|rate|cost|check|confirm_read/i;

describe('the ask-once list', () => {
  it('has the eleven choices of the owner\'s list, numbered 1 to 11, with unique keys (11: the WhatsApp follow-up, decision 69, round 4.3)', () => {
    expect(CHOICES.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(new Set(CHOICE_KEYS).size).toBe(11);
    expect(CHOICE_KEYS).toEqual(['passed_on_moment', 'shipper_details_in_booking', 'plain_yes_from_customer', 'partner_deadline_passed', 'cc_common', 'quotation_routing', 'quotation_layout', 'draft_language_unknown', 'footer_on_replies', 'lcl_digest', 'whatsapp_follow_up']);
  });
  it('every choice has a question, 2 or 3 options, and a line for each option, in English and Arabic', () => {
    for (const c of CHOICES) {
      expect(c.options.length, c.key).toBeGreaterThanOrEqual(2);
      for (const t of [c.question, ...c.options.flatMap((o) => [o.label, o.line])]) {
        expect(t.en.trim().length, c.key).toBeGreaterThan(3);
        expect(/[؀-ۿ]/.test(t.ar), `${c.key}: Arabic text`).toBe(true);
      }
      expect(new Set(c.options.map((o) => o.value)).size, c.key).toBe(c.options.length);
      expect(c.options.some((o) => o.value === c.fallback), `${c.key}: the fallback is one of the options`).toBe(true);
    }
  });
  it('none is a choice the owner forbade: no key or option names sending, approvals, roles, visibility, sanctions, blocked countries, the partner rules, the protection document, policy, price, or the checks', () => {
    for (const c of CHOICES) {
      expect(NEVER.test(c.key), c.key).toBe(false);
      for (const o of c.options) expect(NEVER.test(o.value), `${c.key}/${o.value}`).toBe(false);
    }
    // "quotation_layout" and "quotation_routing" are about how a quotation READS, never about a price: their options carry no number
    for (const k of ['quotation_layout', 'quotation_routing']) for (const o of choiceOf(k)!.options) expect(/\d/.test(o.line.en + o.label.en), `${k}/${o.value}`).toBe(false);
  });
  it('a value is valid only when it is an option of that key', () => {
    expect(validChoice('cc_common', 'yes')).toBe(true);
    expect(validChoice('cc_common', 'maybe')).toBe(false);
    expect(validChoice('send_without_asking', 'yes')).toBe(false);
    expect(validChoice('footer_on_replies', 'new_only')).toBe(true);
  });
  it('the fallbacks are what the product did before the choices existed: the footer on everything, the common mailbox in Cc, no routing on a quotation, English when nothing says otherwise', () => {
    expect(choiceOf('footer_on_replies')!.fallback).toBe('all');
    expect(choiceOf('cc_common')!.fallback).toBe('yes');
    expect(choiceOf('quotation_routing')!.fallback).toBe('hide');
    expect(choiceOf('draft_language_unknown')!.fallback).toBe('en');
    // decision 69 + 51: the WhatsApp follow-up is off by default
    expect(choiceOf('whatsapp_follow_up')!.fallback).toBe('off');
  });
});

import { ASKABLE, askable } from '../src/choices.ts';
describe('a choice is asked only when what it controls exists', () => {
  it('only the choices whose consumer is built can be asked: 1, 2, 3 (round 2.3), 5, 6, 8, 9, 10 and 11 (round 4.3); 4 and 7 wait for their step', () => {
    expect(ASKABLE.map((c) => c.n)).toEqual([1, 2, 3, 5, 6, 8, 9, 10, 11]);
    for (const c of CHOICES.filter((x) => !askable(x))) expect(c.consumer, c.key).toMatch(/^later: /);
    for (const c of ASKABLE) expect(c.consumer, c.key).toBe('built');
  });
});
