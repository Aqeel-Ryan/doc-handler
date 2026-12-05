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

/**
 * The proof that a PERSON asked for a change to a mailbox's own state (read or unread, flag, archive) from the inbox: nothing the worker, Aqeel or the intake can build.
 * Handed to the provider clients' manage calls (google.ts, microsoft.ts, imap.ts); only '@spot/mail/manage' (manage-door.ts) makes one, and only the inbox write routes import that.
 */
export interface ManageGrant { readonly kind: 'user_click'; readonly userId: string }

export function requireManageGrant(grant: unknown): asserts grant is ManageGrant {
  const g = grant as Partial<ManageGrant> | null | undefined;
  if (!g || typeof g !== 'object' || g.kind !== 'user_click' || typeof g.userId !== 'string' || !g.userId) throw new GrantError('mailbox change refused: no person asked for it');
}

/**
 * The proof that a PERSON asked to compose from their own mailbox (create, change or delete a draft, add a file, send a draft): nothing the worker, Aqeel or the intake can build. Handed to the
 * provider clients' compose calls (google.ts, microsoft.ts, imap.ts); only '@spot/mail/compose' (compose/index.ts) makes one, and only the inbox compose routes import that.
 */
export interface ComposeGrant { readonly kind: 'compose_click'; readonly userId: string }

export function requireComposeGrant(grant: unknown): asserts grant is ComposeGrant {
  const g = grant as Partial<ComposeGrant> | null | undefined;
  if (!g || typeof g !== 'object' || g.kind !== 'compose_click' || typeof g.userId !== 'string' || !g.userId) throw new GrantError('mail compose refused: no person asked for it');
}
