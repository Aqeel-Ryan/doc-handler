import { describe, expect, it } from 'vitest';
import { CHOICES, choiceOf, isWaAlertKey, WA_ALERT_KINDS, waAlertKey } from '@spot/kernel';
import { askButtonId, parseStaffButton } from '../src/staffline/rules.ts';
import { COORDINATOR_KINDS, kindsFor, MANAGER_KINDS, NEVER_ON_STAFF_LINE, STAFF_KINDS } from '../src/staffline/templates.ts';

// Round 5.0 (decision 51; the owner, 9 Dec 2026): the per-kind alert switches are per-user ask-once choices, asked once on WhatsApp right after the link.
describe('the WhatsApp updates as ask-once choices', () => {
  it('one choice per kind the staff line can copy, for the same people: the kernel\'s list and the staff line\'s kinds are the same', () => {
    expect(WA_ALERT_KINDS.filter((k) => k.for === 'works').map((k) => k.kind)).toEqual([...COORDINATOR_KINDS]);
    expect(WA_ALERT_KINDS.filter((k) => k.for === 'manager').map((k) => k.kind)).toEqual([...MANAGER_KINDS]);
    expect(new Set(WA_ALERT_KINDS.map((k) => k.kind))).toEqual(new Set(STAFF_KINDS));
    for (const k of NEVER_ON_STAFF_LINE) expect(choiceOf(waAlertKey(k)), k).toBeUndefined();   // never the sanctions alert
    expect(CHOICES.filter((c) => isWaAlertKey(c.key)).map((c) => c.key)).toEqual(STAFF_KINDS.map(waAlertKey).sort((a, b) => CHOICES.findIndex((c) => c.key === a) - CHOICES.findIndex((c) => c.key === b)));
    for (const who of [{ role: 'coordinator' }, { role: 'manager' }, { role: 'owner', alsoCoordinator: true }]) for (const kind of kindsFor(who)) expect(choiceOf(waAlertKey(kind)), kind).toBeTruthy();
  });
  it('the quick replies of a question: ask:<kind>:on|off|rest, and nothing else is read as one', () => {
    expect(askButtonId('rfq_new', 'on')).toBe('ask:rfq_new:on');
    expect(parseStaffButton('ask:rfq_new:on')).toEqual({ kind: 'ask', alert: 'rfq_new', answer: 'on' });
    expect(parseStaffButton('ask:approval_needed:rest')).toEqual({ kind: 'ask', alert: 'approval_needed', answer: 'rest' });
    for (const bad of ['ask:rfq_new:maybe', 'ask:RFQ_NEW:on', 'ask:rfq-new:on', 'ask::on', 'ask:rfq_new:on:x']) expect(parseStaffButton(bad), bad).toBeNull();
  });
});
