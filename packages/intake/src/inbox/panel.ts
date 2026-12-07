import type { Tx } from '@spot/db';
import { rfqVisibleSql, type Viewer } from '@spot/kernel';
import { rfqReadiness, type MissingItem } from '../service/readiness.ts';
import { TRIAGE_KINDS, type TriageKind } from '../read/triage.ts';
import { nextStep, type NextFacts, type NextStep } from './nextstep.ts';
import { changedSince, customerHabits, knownParties, markLooked, waitingOn, whoIsWho, type ChangedSince, type CustomerHabits, type Participant, type Waiting, type WhoIsWho } from './social.ts';

/**
 * "What Aqeel found": the right-hand panel of the inbox, for the mail of ONE RFQ (decision 30). Built from what the product already holds (the RFQ and its parts); nothing is computed for
 * ordinary mail (the controller answers 404/204 before it gets here). Nothing here reads a mail: the live participants of the selected message are handed in by the caller.
 */
export type FieldStatus = 'from_mail' | 'typed' | 'confirmed' | 'missing';
export interface PlaceView { text: string | null; name: string | null; locode: string | null; /** ISO 3166 two letters, for the flag. */ country: string | null; known: boolean }
export interface PanelField { key: 'customer' | 'shipper' | 'consignee' | 'mode' | 'route' | 'incoterm' | 'cargo' | 'ready_date'; value: string | null; status: FieldStatus }

export interface PanelRfq {
  kind: 'rfq';
  rfqId: string; reference: string;
  state: { status: string; stage: string };
  route: { origin: PlaceView | null; destination: PlaceView | null; via: PlaceView | null; mode: string | null; lanes: number };
  fields: PanelField[];
  missing: MissingItem[];
  waiting: Waiting;
  next: NextStep;
  /** Decision 37 items 1, 2, 4, 5. Shown to the person, never acted on. */
  social: { whoIsWho: WhoIsWho[]; changedSince: ChangedSince; habits: CustomerHabits };
  /** EXTENSION POINT for urgency and mood (decision 37 item 3, built by the separate mood-reader package): stays null until that reader is wired in. It must carry a label and the sentence it points to, never a score, never about price. */
  mood: null;
}
/**
 * A Possible RFQ's panel: ONLY the reason the rules gave, the two actions, and whether they can work for this mail (`canMakeRfq`; when not, `reasonKey` says why and the screen hides the actions and shows
 * the one-line reason). Nothing of the mail: no sender, subject, text, no model output; and none of the list's own flags (strong, probably not) other than as a reason code.
 */
export interface PanelPossible { kind: 'possible'; reason: PossibleReason; probablyNot: boolean; actions: ['make_rfq', 'not_for_us']; canMakeRfq: boolean; reasonKey?: 'not_in_inbox' | 'bad_id' }
export type PossibleReason = TriageKind | 'live_sign';
export const POSSIBLE_REASONS: readonly PossibleReason[] = [...TRIAGE_KINDS, 'live_sign'];

const placeOf = async (tx: Tx, locode: string | null, text: string | null): Promise<PlaceView | null> => {
  if (!locode && !text) return null;
  const p = locode ? (await tx.query(`SELECT name, country FROM ref_unlocode WHERE code = $1`, [locode])).rows[0] : null;
  return { text, name: p?.name ?? null, locode, country: p?.country?.trim() ?? null, known: !!locode };
};

/** The RFQ's panel for this person, or null when they may not see the RFQ (the caller answers 404). `look`: the person opened it, so "last looked" is set AFTER the summary is worked out. */
export async function loadPanel(tx: Tx, viewer: Viewer, rfqId: string, o: { participants?: Participant[]; look?: boolean } = {}): Promise<PanelRfq | null> {
  const r = (await tx.query(
    `SELECT r.id, r.reference, r.status, r.stage, r.source, r.customer_id, r.goods, r.weight_kg, r.volume_cbm, r.incoterm, to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date, r.via_hub_locode,
            r.customer_email, r.customer_email_confirmed_at, r.image_read_fields, r.image_confirmed_at, c.name AS customer_name, c.name_confirmed, c.name_confirmed_by,
            (SELECT count(*)::int FROM lane_review v WHERE v.rfq_id = r.id AND v.state = 'open') AS reviews_open
       FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id WHERE r.id = $2 AND ${rfqVisibleSql(viewer, 1)}`, [viewer.userId, rfqId])).rows[0];
  if (!r) return null;
  const lanes = (await tx.query(`SELECT seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows;
  const first = lanes[0], last = lanes[lanes.length - 1];
  const parties = (await tx.query(`SELECT role, name, source FROM rfq_party WHERE rfq_id = $1`, [rfqId])).rows as Array<{ role: string; name: string; source: 'mail' | 'person' }>;
  const typedRfq = r.source === 'form' || r.source === 'paste';
  const edited = !!(await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind IN ('rfq.edited', 'lane.edited', 'rfq.customer_picked') LIMIT 1`, [rfqId])).rowCount;
  const read = (v: unknown): FieldStatus => (v === null || v === undefined || v === '' ? 'missing' : typedRfq || edited ? 'typed' : 'from_mail');
  const imageUnconfirmed = r.image_read_fields && Object.keys(r.image_read_fields).length > 0 && !r.image_confirmed_at;
  const routeKnown = !!(first?.origin_locode && last?.dest_locode);
  const cargo = [r.goods, r.weight_kg ? `${Number(r.weight_kg)} kg` : null, r.volume_cbm ? `${Number(r.volume_cbm)} cbm` : null].filter(Boolean).join(', ') || null;
  const party = (role: string) => parties.find((p) => p.role === role);
  const fields: PanelField[] = [
    { key: 'customer', value: r.customer_name ?? null, status: !r.customer_name ? 'missing' : r.name_confirmed && r.name_confirmed_by ? 'confirmed' : r.name_confirmed === false ? 'from_mail' : read(r.customer_name) },
    { key: 'shipper', value: party('shipper')?.name ?? null, status: party('shipper') ? (party('shipper')!.source === 'person' ? 'typed' : 'from_mail') : 'missing' },
    { key: 'consignee', value: party('consignee')?.name ?? null, status: party('consignee') ? (party('consignee')!.source === 'person' ? 'typed' : 'from_mail') : 'missing' },
    { key: 'mode', value: first?.mode ?? null, status: read(first?.mode) },
    { key: 'route', value: first ? [first.origin_text ?? first.origin_locode, last.dest_text ?? last.dest_locode].filter(Boolean).join(' → ') || null : null, status: !first || !(first.origin_locode || first.origin_text) ? 'missing' : routeKnown && (edited || typedRfq) ? 'confirmed' : routeKnown ? (imageUnconfirmed ? 'from_mail' : 'from_mail') : 'from_mail' },
    { key: 'incoterm', value: r.incoterm ?? null, status: read(r.incoterm) },
    { key: 'cargo', value: cargo, status: read(cargo) },
    { key: 'ready_date', value: r.ready_date ?? null, status: read(r.ready_date) },
  ];
  if (r.image_confirmed_at) for (const f of fields) if (f.status === 'from_mail') f.status = 'confirmed';
  const readiness = await rfqReadiness(tx, rfqId);
  const waiting = await waitingOn(tx, rfqId);
  const facts = await nextFactsOf(tx, viewer.userId, rfqId, { needsCheck: !readiness.quotation.ok || r.reviews_open > 0 || (!!r.customer_email && !r.customer_email_confirmed_at) });
  const known = await knownParties(tx, rfqId);
  const changed = await changedSince(tx, viewer.userId, rfqId);
  const habits = await customerHabits(tx, r.customer_id, rfqId);
  if (o.look) await markLooked(tx, viewer.userId, rfqId);
  return {
    kind: 'rfq', rfqId, reference: r.reference, state: { status: r.status, stage: r.stage },
    route: { origin: first ? await placeOf(tx, first.origin_locode, first.origin_text) : null, destination: last ? await placeOf(tx, last.dest_locode, last.dest_text) : null, via: await placeOf(tx, r.via_hub_locode, null), mode: first?.mode ?? null, lanes: lanes.length },
    fields, missing: readiness.quotation.missing, waiting, next: nextStep({ rfqId, ...facts }),
    social: { whoIsWho: whoIsWho(o.participants ?? [], known), changedSince: changed, habits },
    mood: null,
  };
}

/** The facts `nextStep` needs. `needsCheck` is passed in (it comes from the readiness check the caller already ran). */
export async function nextFactsOf(tx: Tx, userId: string, rfqId: string, p: { needsCheck: boolean }): Promise<Omit<NextFacts, 'rfqId'>> {
  const reply = (await tx.query(
    `SELECT 1 FROM rfq_mail_ref x JOIN rfq r ON r.id = x.rfq_id AND r.tenant_id = x.tenant_id
      WHERE x.rfq_id = $1 AND x.direction = 'in' AND x.role IN ('customer', 'partner')
        AND x.received_at > coalesce((SELECT viewed_at FROM rfq_user_view WHERE user_id = $2 AND rfq_id = $1), r.created_at) LIMIT 1`, [rfqId, userId])).rowCount;
  const price = (await tx.query(
    `SELECT 1 FROM partner_quote q WHERE q.rfq_id = $1 AND q.status IN ('received', 'selected')
        AND NOT EXISTS (SELECT 1 FROM customer_quote c WHERE c.rfq_id = $1 AND (c.status IN ('draft', 'accepted') OR (c.status = 'sent' AND (SELECT revision_opened_at FROM rfq WHERE id = $1) IS NULL))) LIMIT 1`, [rfqId])).rowCount;
  const draft = (await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND status = 'draft' AND kind <> 'partner_followup' LIMIT 1`, [rfqId])).rowCount;
  return { needsCheck: p.needsCheck, replyToRead: !!reply, priceToReview: !!price, draftToSend: !!draft };
}
