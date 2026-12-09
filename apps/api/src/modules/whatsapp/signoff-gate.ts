import { ALL_RULES } from '@spot/llm';

/**
 * THE SWITCH-ON GATE OF BOTH WHATSAPP LINES (round 5.0; the owner, 9 Dec 2026: "Neither line can be switched on until the sign-off fix above has passed"). The sign-off fix: a name in a mail's or a chat's
 * sign-off ("Regards, Ahmed") is shielded as PERSON_n before anything goes to the model (decision 28; the gap the round 4.5 run listed: wa07). It has PASSED when BOTH hold:
 *  1. the name shield's rule set includes the sign-off rule: `ALL_RULES` of packages/llm/src/shield/shield.ts (exported by @spot/llm) contains 'signoff', read here at run time; and
 *  2. the main session has recorded the pass after round 5.3 (its tests and the shielded-versus-unshielded comparison): SIGNOFF_PASSED below, a committed constant, so the record ships with the code
 *     that holds it and needs no file or row at run time. Until both hold, the Admin's "Line on" is refused with the reason (409), for the customer line and the staff line alike.
 * Migration 0073 switched every line off, so no line stays on from before the gate. Switching a line OFF is never refused.
 * Browser and API tests stand in for the pass with E2E_FAKE_SIGNOFF_PASSED=1, honoured only in a test run or the browser runner's stack with no real Meta reachable (fakeGateAllowed); never in production.
 */
export const SIGNOFF_RULE = 'signoff';

/** Written by the main session after round 5.3 passed, e.g. { round: '5.3', date: '2026-12-1x', record: 'docs/records/rounds/ROUND-5.3.md' }. Null until then. */
export const SIGNOFF_PASSED: { round: string; date: string; record: string } | null = { round: '5.3', date: '2026-12-09', record: 'docs/records/RECORDING-RUN-5.0.md (the shielded-versus-unshielded comparison: the sign-off rule `signoff` changes no money field; the one money difference there, held-out ho-air-03, is unchanged since round 3.4) and docs/records/RECORDING-RUN-5.3.md (the final grouped run); the lines stay off until the Admin connects and syncs them (END-CHECKLIST 5.5: the lawyer)' };

export type GateState = { open: true } | { open: false; code: 'signoff_rule_missing' | 'signoff_not_passed'; message: string };

export const GATE_TEXT = {
  signoff_rule_missing: 'A WhatsApp line cannot be switched on yet: the name shield does not hide a name in a sign-off ("Regards, ...") yet.',
  signoff_not_passed: 'A WhatsApp line cannot be switched on yet: the check that names in sign-offs are hidden from the model has not passed yet.',
} as const;

/** The gate, from its two facts (pure: tested with every combination). */
export function gateOf(rules: readonly string[], passed: { round: string } | null): GateState {
  if (!rules.includes(SIGNOFF_RULE)) return { open: false, code: 'signoff_rule_missing', message: GATE_TEXT.signoff_rule_missing };
  if (!passed) return { open: false, code: 'signoff_not_passed', message: GATE_TEXT.signoff_not_passed };
  return { open: true };
}

/**
 * May the test stand-in open the gate? (W3 5.0) Only when ALL hold: E2E_FAKE_SIGNOFF_PASSED=1; never in production; it is a test run (NODE_ENV 'test', the db tests) or the browser runner's own stack
 * (META_STANDIN_URL, set only by e2e/run.ts); and no real Meta can be reached: the Graph address, when one is set, is this machine (the stand-in), and in the browser stack it must be set.
 */
const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/;
export function fakeGateAllowed(env: NodeJS.ProcessEnv): boolean {
  if (env.E2E_FAKE_SIGNOFF_PASSED !== '1' || env.NODE_ENV === 'production') return false;
  const graph = env.WA_GRAPH_BASE ?? '';
  if (env.NODE_ENV === 'test') return !graph || LOOPBACK.test(graph);
  return !!env.META_STANDIN_URL && LOOPBACK.test(env.META_STANDIN_URL) && LOOPBACK.test(graph);
}

/** The gate as the product reads it now. */
export function signoffGate(env: NodeJS.ProcessEnv = process.env): GateState {
  if (fakeGateAllowed(env)) return { open: true };
  return gateOf(ALL_RULES as readonly string[], SIGNOFF_PASSED);
}
