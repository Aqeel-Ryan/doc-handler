import type { Tx } from '@spot/db';
import { plainPlaceName, rfqVisibleSql, type Viewer } from '@spot/kernel';
import { rfqReadiness, type MissingItem } from '../service/readiness.ts';
import { TRIAGE_KINDS, type TriageKind } from '../read/triage.ts';
import { nextStep, type NextKey, type NextStep } from './nextstep.ts';
import { rfqWork, type Work } from './work.ts';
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
  /** THE ONE SOURCE (work.ts): the step the pane opens on, the row's tag, "Needs me" and the smart folder. Never changed by looking (decision 61). */
  work: Work;
  /** The old one-button link, now worked out from `work.step` (kept for the screens that still read it; nothing of "last looked" goes into it). */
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
  const p = locode ? (await tx.query(`SELECT name, name_ascii, country FROM ref_unlocode WHERE code = $1`, [locode])).rows[0] : null;
  return { text, name: p ? plainPlaceName(p.name) : null, locode, country: p?.country?.trim() ?? null, known: !!locode };
};

/** The RFQ's panel for this person, or null when they may not see the RFQ (the caller answers 404). `look`: the person opened it, so "last looked" is set AFTER the summary is worked out. */
export async function loadPanel(tx: Tx, viewer: Viewer, rfqId: string, o: { participants?: Participant[]; look?: boolean; now?: Date } = {}): Promise<PanelRfq | null> {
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
  const eq = first?.equipment as { truckType?: string; truck_type?: string } | null;
  const truck = eq?.truckType ?? eq?.truck_type ?? null;
  const cargo = [r.goods, truck ? `${truck.toLowerCase()} truck` : null, r.weight_kg ? `${Number(r.weight_kg)} kg` : null, r.volume_cbm ? `${Number(r.volume_cbm)} cbm` : null].filter(Boolean).join(', ') || null;
  const party = (role: string) => parties.find((p) => p.role === role);
  const fields: PanelField[] = [
    { key: 'customer', value: r.customer_name ?? null, status: !r.customer_name ? 'missing' : r.name_confirmed && r.name_confirmed_by ? 'confirmed' : r.name_confirmed === false ? 'from_mail' : read(r.customer_name) },
    // shipper and consignee are needed only for the booking (a won RFQ): before that a row appears only when a name is already known, and is never called "Missing" (owner, 14 Dec 2026)
    ...(['shipper', 'consignee'] as const).flatMap((key): PanelField[] => {
      const named = party(key);
      if (!named && r.status !== 'won') return [];
      return [{ key, value: named?.name ?? null, status: named ? (named.source === 'person' ? 'typed' : 'from_mail') : 'missing' }];
    }),
    { key: 'mode', value: first?.mode ?? null, status: read(first?.mode) },
    { key: 'route', value: first ? [first.origin_text ?? first.origin_locode, last.dest_text ?? last.dest_locode].filter(Boolean).join(' → ') || null : null, status: !first || !(first.origin_locode || first.origin_text) ? 'missing' : routeKnown && (edited || typedRfq) ? 'confirmed' : routeKnown ? (imageUnconfirmed ? 'from_mail' : 'from_mail') : 'from_mail' },
    { key: 'incoterm', value: r.incoterm ?? null, status: read(r.incoterm) },
    { key: 'cargo', value: cargo, status: read(cargo) },
    { key: 'ready_date', value: r.ready_date ?? null, status: read(r.ready_date) },
  ];
  if (r.image_confirmed_at) for (const f of fields) if (f.status === 'from_mail') f.status = 'confirmed';
  const readiness = await rfqReadiness(tx, rfqId);
  const waiting = await waitingOn(tx, rfqId);
  // the work is worked out BEFORE "last looked" is set below, and never from it (decision 61)
  const work = (await rfqWork(tx, viewer, [rfqId], o.now ? { now: o.now } : {})).get(rfqId)!;
  const known = await knownParties(tx, rfqId);
  const changed = await changedSince(tx, viewer.userId, rfqId);
  const habits = await customerHabits(tx, r.customer_id, rfqId);
  if (o.look) await markLooked(tx, viewer.userId, rfqId);
  return {
    kind: 'rfq', rfqId, reference: r.reference, state: { status: r.status, stage: r.stage },
    route: { origin: first ? await placeOf(tx, first.origin_locode, first.origin_text) : null, destination: last ? await placeOf(tx, last.dest_locode, last.dest_text) : null, via: await placeOf(tx, r.via_hub_locode, null), mode: first?.mode ?? null, lanes: lanes.length },
    fields, missing: readiness.quotation.missing, waiting, work, next: nextOfWork(rfqId, work),
    social: { whoIsWho: whoIsWho(o.participants ?? [], known), changedSince: changed, habits },
    mood: null,
  };
}

/** The old one-button key from the pane's step (NEXT_TARGETS): a pure function of `work`, so it can never disagree with the tag. */
export function nextOfWork(rfqId: string, w: Work): NextStep {
  const key: NextKey = w.step === 'check_request' ? 'check_request'
    : w.step === 'ask_partners' ? (w.tag.code === 'needs_send_requests' || w.tag.code === 'needs_send_reminder' ? 'send_draft' : 'read_reply')
      : w.step === 'compare' || w.step === 'price_quotation' ? 'review_price'
        : w.step === 'send_quotation' || w.tag.code === 'needs_send_reminder' ? 'send_draft' : 'open';
  return nextStep({ rfqId, needsCheck: key === 'check_request', replyToRead: key === 'read_reply', priceToReview: key === 'review_price', draftToSend: key === 'send_draft' });
}
