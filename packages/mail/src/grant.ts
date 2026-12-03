/**
 * The proof that a person pressed Send, handed to every outbound adapter in send-door.ts and google.ts.
 * Spot has no approval gate yet: this is the small local shape the adapters need. When the gate arrives it replaces this file
 * (an ApprovalGrant that cannot be built outside the gate), and the adapters keep calling requireGrant first.
 */
export interface ApprovalGrant { readonly kind: string; readonly approvalId: string }

export class GrantError extends Error {}

/** Throws unless the grant is a real object of an accepted kind. */
export function requireGrant(grant: unknown, accepts: readonly string[]): asserts grant is ApprovalGrant {
  const g = grant as Partial<ApprovalGrant> | null | undefined;
  if (!g || typeof g !== 'object' || typeof g.kind !== 'string' || typeof g.approvalId !== 'string' || !g.approvalId) throw new GrantError('outbound action refused: no approval record');
  if (!accepts.includes(g.kind)) throw new GrantError(`outbound action refused: approval is for ${g.kind}`);
}
