/**
 * The onboarding interview (round 6.3, decision 71): the questions are FIXED; an answer sets a setting that already exists (docs/records/ONBOARDING-SETTINGS.md). Nothing here adds a setting,
 * removes a check, or reaches Send, sanctions, coverage or the order of the checks: the only things an answer can produce are the fields listed in ONBOARDING_FIELDS, and the server sends
 * them through the same two routes (PATCH /settings/policy, PATCH /settings/system) as the existing pages, so the same permission check, limits and audit entry apply.
 *
 * This file holds only ids and the settings each answer sets. The words of the questions are in apps/web/lib/onboarding.ts (they need Arabic; a test keeps the two lists the same).
 * No model is called and Aqeel gets no tool: Aqeel's voice on the page is a fixed script (docs/records/REVIEW-LATER.md, "DECIDED WITHOUT THE OWNER").
 */
export type OnboardingRole = 'admin' | 'owner';
/** Who is asking: the Admin's set, the Owner's set, or a person who holds BOTH permissions (settings.system and policy.company): both sets, the Admin's first (technical set-up, then policy), each question once (round 7.3). */
export type OnboardingWho = OnboardingRole | 'both';
export const onboardingSets = (who: OnboardingWho): readonly OnboardingRole[] => (who === 'both' ? ['admin', 'owner'] : [who]);
/** Which interview a person runs, from what they may do. Neither: null (no interview). The Admin's permission alone is the Admin's set, the Owner's alone the Owner's, both permissions both. */
export const onboardingWhoFor = (can: { system: boolean; policy: boolean }): OnboardingWho | null => (can.system && can.policy ? 'both' : can.system ? 'admin' : can.policy ? 'owner' : null);
/** The answer that saves nothing: the setting stays at its default. */
export const ONBOARDING_UNSURE = 'unsure';

export interface OnboardingOption { id: string; patch: Record<string, unknown> }
export type OnboardingQuestion =
  | { id: string; kind: 'choice'; options: readonly OnboardingOption[] }
  | { id: string; kind: 'text'; field: string; /** The typed value as the setting wants it, or null when it cannot be read (the server also checks it with the route's own limits). */ parse: (raw: string) => unknown | null };

const yesNo = (field: string): OnboardingOption[] => [{ id: 'yes', patch: { [field]: true } }, { id: 'no', patch: { [field]: false } }];
const hours = (field: string, values: number[]): OnboardingOption[] => values.map((h) => ({ id: `h${h}`, patch: { [field]: h } }));

export const ONBOARDING: Record<OnboardingRole, readonly OnboardingQuestion[]> = {
  admin: [
    { id: 'admin.common_mailbox', kind: 'text', field: 'commonMailboxAddress', parse: (raw) => { const v = raw.trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null; } },
    { id: 'admin.managers', kind: 'choice', options: yesNo('managersEnabled') },
    { id: 'admin.protection', kind: 'choice', options: yesNo('partnerProtectionEnabled') },
  ],
  owner: [
    { id: 'owner.days', kind: 'choice', options: [{ id: 'sun_thu', patch: { workingDays: [0, 1, 2, 3, 4] } }, { id: 'mon_fri', patch: { workingDays: [1, 2, 3, 4, 5] } }] },
    { id: 'owner.currency', kind: 'choice', options: ['USD', 'EUR', 'AED', 'QAR', 'SAR'].map((c) => ({ id: c.toLowerCase(), patch: { quoteCurrency: c } })) },
    { id: 'owner.markup', kind: 'text', field: 'defaultMarginPct', parse: (raw) => { const n = Number(raw.trim().replace(/%$/, '')); return raw.trim() !== '' && Number.isFinite(n) && n >= 0 && n < 100 ? n : null; } },
    { id: 'owner.terms', kind: 'choice', options: yesNo('paymentTermsEnabled') },
    { id: 'owner.wait', kind: 'choice', options: hours('rfqWaitHours', [24, 48, 72]) },
  ],
};

/** Every setting the interview can ever set, per role. A test fails if a question reaches a field outside this list. */
export const ONBOARDING_FIELDS: Record<OnboardingRole, readonly string[]> = {
  admin: ['commonMailboxAddress', 'managersEnabled', 'partnerProtectionEnabled'],
  owner: ['workingDays', 'quoteCurrency', 'defaultMarginPct', 'paymentTermsEnabled', 'rfqWaitHours'],
};

/** Settings the interview must never touch (Send, sanctions, security, cost, the checks). The test asserts none of them is reachable. */
export const ONBOARDING_NEVER: readonly string[] = [
  'sendHourlyCap', 'sanctionsMaxAgeDays', 'blockedCountries', 'mfaRequired', 'mailViaGateway', 'imageReadsPerDay', 'aqeelEnabled', 'aqeelDailyQuestions', 'aqeelDailyUsd', 'aqeelRetentionDays',
  'approvalMarkupPolicy', 'approvalWaitHours', 'minMarginPct', 'whatsappPricesEnabled', 'unclaimedAlertHours', 'fxMaxAgeDays', 'volumetricDivisor', 'timezone', 'workingStart', 'workingEnd',
];

export type OnboardingAnswers = Record<string, string | undefined>;
export interface OnboardingResult {
  /** The settings change, one value per field; empty when every answer was "not sure". */
  patch: Record<string, unknown>;
  /** What each answered question set, for the confirm card and the audit entry: the question id and the answer id (a typed value is shown as `value`). */
  set: { question: string; answer: string; field: string; value: unknown }[];
  /** An answer that cannot be used (an id the question does not have, a typed value that cannot be read). Nothing is saved while there is one. */
  problems: string[];
}

/** The settings change for a set of answers. Questions not answered, and "not sure", save nothing. An unknown question id is refused (never ignored). */
export function onboardingPatch(who: OnboardingWho, answers: OnboardingAnswers): OnboardingResult {
  const qs = onboardingSets(who).flatMap((r) => ONBOARDING[r]);
  const out: OnboardingResult = { patch: {}, set: [], problems: [] };
  for (const key of Object.keys(answers)) if (!qs.some((q) => q.id === key)) out.problems.push(`${key}: not a question of this interview`);
  for (const q of qs) {
    const a = answers[q.id];
    if (a === undefined || a === '' || a === ONBOARDING_UNSURE) continue;
    if (q.kind === 'choice') {
      const o = q.options.find((x) => x.id === a);
      if (!o) { out.problems.push(`${q.id}: not an answer to this question`); continue; }
      Object.assign(out.patch, o.patch);
      out.set.push({ question: q.id, answer: o.id, field: Object.keys(o.patch)[0]!, value: Object.values(o.patch)[0] });
    } else {
      const v = q.parse(a);
      if (v === null) { out.problems.push(`${q.id}: that value cannot be read`); continue; }
      out.patch[q.field] = v;
      out.set.push({ question: q.id, answer: 'typed', field: q.field, value: v });
    }
  }
  return out;
}
