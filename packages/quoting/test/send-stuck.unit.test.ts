import { afterEach, describe, expect, it } from 'vitest';
import { isStuckSending, STUCK_SENDING_MS, stuckAfterMs } from '../src/send/stuck.ts';

describe('the wait before a message stuck in sending is put to a person', () => {
  afterEach(() => { delete process.env.SEND_STUCK_AFTER_MS; });
  const now = new Date('2026-12-05T12:00:00Z');
  it('is 10 minutes by default and a test may override it (argument or SEND_STUCK_AFTER_MS)', () => {
    expect(STUCK_SENDING_MS).toBe(600_000);
    expect(stuckAfterMs()).toBe(600_000);
    expect(stuckAfterMs(5)).toBe(5);
    process.env.SEND_STUCK_AFTER_MS = '1000';
    expect(stuckAfterMs()).toBe(1000);
    process.env.SEND_STUCK_AFTER_MS = 'soon';
    expect(stuckAfterMs()).toBe(600_000);
  });
  it('is stuck only when sending and the claim is old enough', () => {
    const at = (min: number) => new Date(now.getTime() - min * 60_000);
    expect(isStuckSending('sending', at(9), now)).toBe(false);
    expect(isStuckSending('sending', at(10), now)).toBe(true);
    expect(isStuckSending('sending', null, now)).toBe(false);
    expect(isStuckSending('draft', at(60), now)).toBe(false);
    expect(isStuckSending('sent', at(60), now)).toBe(false);
  });
});
