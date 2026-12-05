/**
 * A message that stays in 'sending' (the claim was taken, then the process died or the outcome could not be written) is NEVER released by a timer. After this long the page
 * shows "This may or may not have gone: check your Sent folder" and a PERSON picks "It went" or "It did not go". Nothing here retries or sends.
 * Pure: no database, no mail (apps/api/test/no-auto-send.unit.test.ts keeps this folder's read side free of writes).
 */
export const STUCK_SENDING_MS = 10 * 60 * 1000;

/** The wait, in milliseconds: the constant, or SEND_STUCK_AFTER_MS when a test (or the browser stack) sets it. */
export function stuckAfterMs(override?: number): number {
  if (override != null) return override;
  const v = Number(process.env.SEND_STUCK_AFTER_MS);
  return Number.isFinite(v) && v >= 0 && process.env.SEND_STUCK_AFTER_MS !== undefined && process.env.SEND_STUCK_AFTER_MS !== '' ? v : STUCK_SENDING_MS;
}

/** True when the message is claimed and the claim is older than the wait. */
export function isStuckSending(status: string, claimedAt: Date | string | null, now: Date, afterMs: number = stuckAfterMs()): boolean {
  if (status !== 'sending' || !claimedAt) return false;
  return now.getTime() - new Date(claimedAt).getTime() >= afterMs;
}
