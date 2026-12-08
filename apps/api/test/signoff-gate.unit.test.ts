import { describe, expect, it } from 'vitest';
import { ALL_RULES } from '@spot/llm';
import { fakeGateAllowed, gateOf, SIGNOFF_PASSED, SIGNOFF_RULE, signoffGate } from '../src/modules/whatsapp/signoff-gate.ts';

// Round 5.0, the owner (9 Dec 2026): "Neither line can be switched on until the sign-off fix above has passed." The fix has passed when the shield's rules include the sign-off rule AND the main session
// recorded the pass after round 5.3 (SIGNOFF_PASSED). The API test whatsapp-api.db.test.ts [wa:signoff-gate] holds the 409 on both lines.
describe('the switch-on gate of the WhatsApp lines', () => {
  it('opens only when both hold: the sign-off rule is in the shield, and the pass is recorded', () => {
    const pass = { round: '5.3', date: '2026-12-12', record: 'docs/records/rounds/ROUND-5.3.md' };
    expect(gateOf(['names', 'emails'], null)).toMatchObject({ open: false, code: 'signoff_rule_missing' });
    expect(gateOf(['names', 'emails'], pass)).toMatchObject({ open: false, code: 'signoff_rule_missing' });
    expect(gateOf(['names', SIGNOFF_RULE], null)).toMatchObject({ open: false, code: 'signoff_not_passed' });
    expect(gateOf(['names', SIGNOFF_RULE], pass)).toEqual({ open: true });
    expect(SIGNOFF_RULE).toBe('signoff');
  });
  it('the product reads the shield\'s own rule list and the recorded pass; the test stand-in is never honoured in production', () => {
    expect(signoffGate({ NODE_ENV: 'production', E2E_FAKE_SIGNOFF_PASSED: '1' })).toEqual(gateOf(ALL_RULES as readonly string[], SIGNOFF_PASSED));
    expect(signoffGate({ NODE_ENV: 'test' })).toEqual(gateOf(ALL_RULES as readonly string[], SIGNOFF_PASSED));
    expect(signoffGate({ NODE_ENV: 'test', E2E_FAKE_SIGNOFF_PASSED: '1' })).toEqual({ open: true });
  });
  it('W3 5.0: the stand-in opens the gate only in a test run or the browser runner\'s own stack, and only while no real Meta can be reached', () => {
    const fake = { E2E_FAKE_SIGNOFF_PASSED: '1' };
    expect(fakeGateAllowed({ ...fake, NODE_ENV: 'test' })).toBe(true);
    expect(fakeGateAllowed({ ...fake, NODE_ENV: 'test', WA_GRAPH_BASE: 'http://127.0.0.1:4258/v27.0' })).toBe(true);
    expect(fakeGateAllowed({ ...fake, NODE_ENV: 'test', WA_GRAPH_BASE: 'https://graph.facebook.com/v27.0' })).toBe(false);   // a real Graph address: never
    expect(fakeGateAllowed({ ...fake, META_STANDIN_URL: 'http://127.0.0.1:4258', WA_GRAPH_BASE: 'http://127.0.0.1:4258/v27.0' })).toBe(true);   // the browser stack
    expect(fakeGateAllowed({ ...fake, META_STANDIN_URL: 'http://127.0.0.1:4258' })).toBe(false);   // no Graph address set there: the real one would be used
    expect(fakeGateAllowed({ ...fake, NODE_ENV: 'development' })).toBe(false);   // a developer's server
    expect(fakeGateAllowed({ ...fake })).toBe(false);
    expect(fakeGateAllowed({ ...fake, NODE_ENV: 'production', META_STANDIN_URL: 'http://127.0.0.1:1', WA_GRAPH_BASE: 'http://127.0.0.1:1' })).toBe(false);
    expect(fakeGateAllowed({ NODE_ENV: 'test' })).toBe(false);
  });
});
