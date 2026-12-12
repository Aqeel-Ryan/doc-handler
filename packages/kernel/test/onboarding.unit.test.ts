import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ONBOARDING, ONBOARDING_FIELDS, ONBOARDING_NEVER, ONBOARDING_UNSURE, onboardingPatch, onboardingSets, onboardingWhoFor, type OnboardingRole } from '../src/onboarding.ts';

const roles: OnboardingRole[] = ['admin', 'owner'];
const reached = (role: OnboardingRole) => ONBOARDING[role].flatMap((q) => (q.kind === 'text' ? [q.field] : q.options.flatMap((o) => Object.keys(o.patch))));

describe('the onboarding interview only sets settings that exist, and nothing about Send, sanctions, security, cost or the checks (decision 71)', () => {
  it('every answer of every question sets only a field on the role\'s list, and the lists share nothing', () => {
    for (const r of roles) for (const f of reached(r)) expect(ONBOARDING_FIELDS[r], `${r}: ${f}`).toContain(f);
    expect(ONBOARDING_FIELDS.admin.filter((f) => ONBOARDING_FIELDS.owner.includes(f))).toEqual([]);
  });
  it('no question reaches a setting of the never-asked list (Send cap, sanctions, blocked countries, two-step, gateway, model caps, approval policy, WhatsApp prices)', () => {
    for (const r of roles) {
      for (const f of reached(r)) expect(ONBOARDING_NEVER, `${r}: ${f}`).not.toContain(f);
      for (const f of ONBOARDING_FIELDS[r]) expect(ONBOARDING_NEVER, f).not.toContain(f);
    }
    for (const must of ['sendHourlyCap', 'sanctionsMaxAgeDays', 'blockedCountries', 'mfaRequired', 'approvalMarkupPolicy', 'whatsappPricesEnabled']) expect(ONBOARDING_NEVER).toContain(must);
  });
  it('the module imports nothing: it cannot reach the send door, the sanctions check, the coverage question or the order of the checks', () => {
    const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/onboarding.ts'), 'utf8');
    expect(src.match(/^\s*import\s/gm) ?? []).toEqual([]);
    expect(src).not.toMatch(/\b(send|sanction|coverage|check order)\w*\s*[:=(]/i);
  });
  it('question ids and answer ids are unique, and a yes-or-no question sets one boolean', () => {
    for (const r of roles) {
      const ids = ONBOARDING[r].map((q) => q.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const q of ONBOARDING[r]) if (q.kind === 'choice') {
        const o = q.options.map((x) => x.id);
        expect(new Set(o).size).toBe(o.length);
        expect(o).not.toContain(ONBOARDING_UNSURE);
        for (const x of q.options) expect(Object.keys(x.patch)).toHaveLength(1);
      }
    }
  });
});

describe('onboardingPatch()', () => {
  it('"not sure", an empty answer and no answer save nothing', () => {
    expect(onboardingPatch('admin', {})).toEqual({ patch: {}, set: [], problems: [] });
    const all = Object.fromEntries(ONBOARDING.owner.map((q) => [q.id, ONBOARDING_UNSURE]));
    expect(onboardingPatch('owner', all)).toEqual({ patch: {}, set: [], problems: [] });
    expect(onboardingPatch('owner', { 'owner.markup': '' }).patch).toEqual({});
  });
  it('builds the change from the answers: a choice sets its fields, a typed value is read and checked', () => {
    const r = onboardingPatch('owner', { 'owner.days': 'mon_fri', 'owner.currency': 'aed', 'owner.markup': '12.5%', 'owner.terms': 'no', 'owner.wait': 'h72' });
    expect(r.problems).toEqual([]);
    expect(r.patch).toEqual({ workingDays: [1, 2, 3, 4, 5], quoteCurrency: 'AED', defaultMarginPct: 12.5, paymentTermsEnabled: false, rfqWaitHours: 72 });
    expect(onboardingPatch('admin', { 'admin.common_mailbox': ' RFQ@Example.com ', 'admin.managers': 'yes' }).patch).toEqual({ commonMailboxAddress: 'rfq@example.com', managersEnabled: true });
  });
  it('an unknown question, an answer the question does not have, and a value that cannot be read are refused, never ignored', () => {
    expect(onboardingPatch('owner', { 'admin.managers': 'yes' }).problems).toHaveLength(1);
    expect(onboardingPatch('owner', { 'owner.currency': 'xyz' }).problems).toHaveLength(1);
    expect(onboardingPatch('owner', { 'owner.markup': '100' }).problems).toHaveLength(1);
    expect(onboardingPatch('owner', { 'owner.markup': '-1' }).problems).toHaveLength(1);
    expect(onboardingPatch('owner', { 'owner.markup': 'twelve' }).problems).toHaveLength(1);
    expect(onboardingPatch('admin', { 'admin.common_mailbox': 'not an address' }).problems).toHaveLength(1);
    expect(onboardingPatch('owner', { 'owner.sendHourlyCap': '5' }).problems).toHaveLength(1);
  });
});

describe('a person who holds both the Admin and the Owner permissions gets both sets (round 7.3, decision 71)', () => {
  it('the interview is chosen from the permissions: one, the other, or both', () => {
    expect(onboardingWhoFor({ system: true, policy: false })).toBe('admin');
    expect(onboardingWhoFor({ system: false, policy: true })).toBe('owner');
    expect(onboardingWhoFor({ system: true, policy: true })).toBe('both');
    expect(onboardingWhoFor({ system: false, policy: false })).toBeNull();
    expect(onboardingSets('both')).toEqual(['admin', 'owner']);
  });
  it('both sets are accepted in one go, each question once, and each answer sets its own field', () => {
    const r = onboardingPatch('both', { 'admin.managers': 'yes', 'admin.common_mailbox': 'rfq@example.com', 'owner.currency': 'qar', 'owner.wait': 'h48' });
    expect(r.problems).toEqual([]);
    expect(r.patch).toEqual({ managersEnabled: true, commonMailboxAddress: 'rfq@example.com', quoteCurrency: 'QAR', rfqWaitHours: 48 });
    expect(r.set.map((s) => s.question)).toEqual(['admin.common_mailbox', 'admin.managers', 'owner.currency', 'owner.wait']);   // the Admin set first, then the Owner set
    const ids = onboardingSets('both').flatMap((s) => ONBOARDING[s].map((q) => q.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('the single sets are unchanged: the Owner alone still refuses an Admin question, and "both" still refuses a question of neither', () => {
    expect(onboardingPatch('owner', { 'admin.managers': 'yes' }).problems).toHaveLength(1);
    expect(onboardingPatch('both', { 'sendHourlyCap': '5' }).problems).toHaveLength(1);
  });
});
