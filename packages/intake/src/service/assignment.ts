/**
 * Who gets a new RFQ. First match wins (product spec, section 6):
 *   1. allotted in the mail (inside senders only)
 *   2. arrived in a coordinator's own mailbox
 *   3. an existing customer's account owner
 *   4. a lane rule the Owner set
 *   5. otherwise unassigned: any coordinator can claim it
 * Pure: the caller gathers the facts (the allot reading, who owns the mailbox, the customer, the rules) and acts on the answer.
 */
export type AllotResult =
  | { status: 'matched'; userId: string; by: 'email' | 'name' | 'handle' | 'recipient' }
  | { status: 'unknown'; written: string }
  | { status: 'ambiguous'; written: string; candidates: string[] }
  | { status: 'none' };

export type AssignedHow = 'allotted' | 'own_mailbox' | 'account_owner' | 'lane_rule' | 'manual';
export interface AssignmentRule { position: number; enabled: boolean; mode: string | null; originCountry: string | null; destCountry: string | null; cargoType: 'dangerous_goods' | 'reefer' | 'out_of_gauge' | null; assigneeId: string }
export interface AssignmentFacts {
  /** Only an INSIDE sender's allot counts: the caller passes `none` for an outsider. */
  allot: AllotResult;
  /** The coordinator whose own mailbox the mail arrived in (null for the common mailbox, the form, a paste). */
  ownMailboxUserId: string | null;
  accountOwnerId: string | null;
  rules: readonly AssignmentRule[];
  mode: string | null;
  originCountry: string | null;
  destCountry: string | null;
  flags: { dangerousGoods: boolean; reefer: boolean; outOfGauge: boolean };
  /** Users who may be assigned (active). A matched person who is not active is treated as unknown. */
  activeUserIds: ReadonlySet<string>;
}
export interface Assignment { assigneeId: string | null; how: AssignedHow | null; note: string | null }

const ok = (id: string | null, f: AssignmentFacts): id is string => !!id && f.activeUserIds.has(id);

export function decideAssignment(f: AssignmentFacts): Assignment {
  let note: string | null = null;
  // 1. allotted in the mail
  if (f.allot.status === 'matched' && ok(f.allot.userId, f)) return { assigneeId: f.allot.userId, how: 'allotted', note: null };
  if (f.allot.status === 'unknown') note = `"${f.allot.written}" matches nobody, so this was left unassigned.`;
  else if (f.allot.status === 'ambiguous') note = `"${f.allot.written}" matches more than one person, so this was left unassigned.`;
  // 2. arrived in a coordinator's own mailbox
  if (ok(f.ownMailboxUserId, f)) return { assigneeId: f.ownMailboxUserId, how: 'own_mailbox', note: null };
  // 3. the customer's account owner
  if (ok(f.accountOwnerId, f)) return { assigneeId: f.accountOwnerId, how: 'account_owner', note: null };
  // 4. lane rules, in position order
  for (const r of [...f.rules].filter((x) => x.enabled).sort((a, b) => a.position - b.position)) {
    if (r.mode && r.mode !== f.mode) continue;
    if (r.originCountry && r.originCountry !== f.originCountry) continue;
    if (r.destCountry && r.destCountry !== f.destCountry) continue;
    if (r.cargoType === 'dangerous_goods' && !f.flags.dangerousGoods) continue;
    if (r.cargoType === 'reefer' && !f.flags.reefer) continue;
    if (r.cargoType === 'out_of_gauge' && !f.flags.outOfGauge) continue;
    if (ok(r.assigneeId, f)) return { assigneeId: r.assigneeId, how: 'lane_rule', note: null };
  }
  // 5. unassigned
  return { assigneeId: null, how: null, note };
}
