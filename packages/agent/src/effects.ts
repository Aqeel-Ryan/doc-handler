/**
 * What a chosen option does beyond being recorded (CORR3). Chat's applyChoice calls applyCardEffect after chooseOption,
 * for accept and record; the web reaches it the same way.
 *
 *   accept  the corrected document replaces the one in its slot (decideReplacement, as the web's Replace button does),
 *           then the case's cards are raised again. The problem is not closed here: the reconcile that the replacement
 *           queues closes it (D-05), and until it has run the problem gets no chase card (heldForRecheck in cockpit.ts).
 *   record  nothing more ("I'll call them", "Not now").
 *
 * A choice is never left looking done when nothing was done: if the replacement cannot happen after the tap was
 * recorded, the card is reopened (this person may not do it, someone else may) or withdrawn (the corrected document was
 * already decided elsewhere), with an audit entry, and the person gets one line saying so.
 */
import { can, type Role } from '@marsa/access';
import { viewer, withoutViewer, withTenant, type Viewer } from '@marsa/db';
import { decideReplacement, ReplacementError, type Deps } from '@marsa/module-consistency';
import { docLabel, type CardPictures } from './build.ts';
import type { CardOption } from './cards.ts';
import { raiseCards, undoChoice, type Card, type Channel } from './cockpit.ts';

export interface EffectContext {
  userId: string;
  role: Role;
  /** The person's shipment scope: visibility is checked with it, as the web does. */
  scope: Viewer['scope'];
  via: Channel;
  now: Date;
  /** The reading-check picture port, passed on when the cards are raised again (CORR5). */
  pictures?: CardPictures | null;
}

export type EffectOutcome =
  | { effect: 'none' }
  | { effect: 'replaced'; reply: string; documentId: string; version: number }
  | { effect: 'refused'; reply: string; card: 'reopened' | 'withdrawn' }
  | { effect: 'already_decided'; reply: string };

/** The ports applyCardEffect works through; the defaults use the database, tests pass their own. */
export interface EffectPorts {
  /** The proposal as this person sees it (null when it, its document or its shipment is hidden from them). */
  proposalFor(deps: Deps, tenantId: string, who: Viewer, proposalId: string): Promise<{ state: string; docType: string | null } | null>;
  decide(deps: Deps, tenantId: string, proposalId: string, actor: string): Promise<{ replaced: boolean; documentId?: string; version?: number }>;
  raise(deps: Deps, tenantId: string, shipmentId: string, actor: string, now: Date, pictures?: CardPictures | null): Promise<unknown>;
  undo(deps: Deps, tenantId: string, decisionId: string, to: 'open' | 'withdrawn', actor: string, reason: string): Promise<unknown>;
}

export const dbPorts: EffectPorts = {
  proposalFor: (deps, tenantId, who, proposalId) => viewer.run(who, () => withTenant(deps.db, tenantId, async (tx) => {
    // Under the person's viewer: row-level security hides a proposal whose shipment or documents they may not see.
    const r = (await tx.query(
      `SELECT p.state, t.doc_type FROM replacement_proposal p
       JOIN document i ON i.id = p.incoming_document_id JOIN document t ON t.id = p.target_document_id JOIN shipment s ON s.id = p.shipment_id
       WHERE p.id = $1`, [proposalId])).rows[0];
    return r ? { state: r.state as string, docType: (r.doc_type as string | null) ?? null } : null;
  })),
  // Visibility is checked above; the replacement itself runs tenant-wide, as the web's decide route does.
  decide: (deps, tenantId, proposalId, actor) => withoutViewer(() => decideReplacement(deps, tenantId, proposalId, 'replace', actor)),
  raise: (deps, tenantId, shipmentId, actor, now, pictures) => withoutViewer(() => raiseCards(deps.db, tenantId, shipmentId, actor, now, { pictures })),
  undo: (deps, tenantId, decisionId, to, actor, reason) => withoutViewer(() => undoChoice(deps.db, tenantId, decisionId, to, actor, reason)),
};

/** Why this person may not accept a corrected document, or null. The same permission as the web's Replace (finding.resolve). */
export function acceptRefusal(card: Pick<Card, 'shipment_reference'>, who: { userId: string; role: Role }, tenantId: string): string | null {
  return can({ kind: 'user', userId: who.userId, tenantId, role: who.role }, 'finding.resolve')
    ? null : `${card.shipment_reference}: your role does not allow accepting a corrected document. The card stays open for someone who can.`;
}

/** The chat's line after Accept: "MRS-4448: packing list replaced. Checking it again." */
export const acceptReply = (card: Pick<Card, 'shipment_reference'>, docType: string | null) =>
  `${card.shipment_reference}: ${docLabel(docType)} replaced. Checking it again.`;
/** The chat's line after "Not now" on a corrected document. */
export const laterReply = (card: Pick<Card, 'shipment_reference'>) =>
  `${card.shipment_reference}: left for later. The corrected document stays on the web.`;

/** Runs what a chosen option does. `result` is chooseOption's: nothing happens unless the choice was recorded. */
export async function applyCardEffect(
  deps: Deps, tenantId: string, card: Card, option: CardOption, result: { status: 'open' | 'chosen' }, ctx: EffectContext,
  ports: EffectPorts = dbPorts,
): Promise<EffectOutcome> {
  if (result.status !== 'chosen' || option.kind !== 'accept') return { effect: 'none' };
  const ref = card.shipment_reference;
  const actor = `user:${ctx.userId}`;
  const proposalId = card.evidence.proposal_id;
  const refuse = async (to: 'open' | 'withdrawn', reason: string, reply: string): Promise<EffectOutcome> => {
    await ports.undo(deps, tenantId, card.id, to, actor, reason);
    return { effect: 'refused', reply, card: to === 'open' ? 'reopened' : 'withdrawn' };
  };

  if (!proposalId) return refuse('withdrawn', 'accept: the card names no corrected document', `${ref}: this card no longer applies. Nothing was replaced.`);
  const role = acceptRefusal(card, ctx, tenantId);
  if (role) return refuse('open', 'accept refused: the role may not resolve problems (finding.resolve)', role);
  const p = await ports.proposalFor(deps, tenantId, { userId: ctx.userId, scope: ctx.scope }, proposalId);
  if (!p) return refuse('open', 'accept refused: the shipment or document is not visible to this person', `${ref}: this shipment is not open to you. The card stays open for someone who can see it.`);

  const decided = async (): Promise<EffectOutcome> => {
    await ports.undo(deps, tenantId, card.id, 'withdrawn', actor, 'accept: the corrected document was already decided elsewhere');
    return { effect: 'already_decided', reply: `${ref}: the corrected ${docLabel(p.docType)} was already decided elsewhere. Nothing was replaced here.` };
  };
  if (p.state !== 'proposed') return decided();

  let out: Awaited<ReturnType<EffectPorts['decide']>>;
  try {
    out = await ports.decide(deps, tenantId, proposalId, actor);
  } catch (e) {
    if (e instanceof ReplacementError) return decided();
    // Anything else: the choice is undone so the card can be answered again, and the error goes up.
    await ports.undo(deps, tenantId, card.id, 'open', actor, `accept failed: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
  if (!out.replaced || !out.documentId || out.version === undefined) return decided();
  await ports.raise(deps, tenantId, card.shipment_id, actor, ctx.now, ctx.pictures ?? null);
  return { effect: 'replaced', reply: acceptReply(card, p.docType), documentId: out.documentId, version: out.version };
}
