import { uiText } from './tr';
import type { HowArrived, Mode, Resolution, Suggestion, Tone } from './types';

/** Pure helpers for the intake screens (no React), so they can be tested. Every English text a person sees goes through uiText(), so it has an Arabic entry. */

export type PlaceKind = 'sea' | 'air' | 'road';
export type IconKey = 'ship' | 'box' | 'plane' | 'truck';

export const MODES: Mode[] = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'];
export const MODE_META: Record<Mode, { icon: IconKey; label: string; place: PlaceKind }> = {
  FCL: { icon: 'ship', label: uiText('Sea, full container'), place: 'sea' },
  LCL: { icon: 'box', label: uiText('Sea, part container'), place: 'sea' },
  AIR: { icon: 'plane', label: uiText('Air'), place: 'air' },
  FTL: { icon: 'truck', label: uiText('Truck, full load'), place: 'road' },
  LTL: { icon: 'truck', label: uiText('Truck, part load'), place: 'road' },
};
export const isMode = (m: unknown): m is Mode => typeof m === 'string' && (MODES as string[]).includes(m);
/** The mode's icon and word; a mode the app does not know is shown as written. */
export function modeView(mode: string | null | undefined): { icon: IconKey; label: string; known: boolean } | null {
  if (!mode) return null;
  const m = mode.toUpperCase();
  return isMode(m) ? { icon: MODE_META[m].icon, label: MODE_META[m].label, known: true } : { icon: 'box', label: mode, known: false };
}

/** The status tone the API sent, or grey when it sent something else. */
export function statusTone(t: unknown): Tone {
  return t === 'need' || t === 'wait' || t === 'ok' ? t : 'neutral';
}
export const TONE_ICON_NAME: Record<Tone, 'alert' | 'clock' | 'check' | 'info'> = { need: 'alert', wait: 'clock', ok: 'check', neutral: 'info' };

/** Statuses the board can show, listed so each has Arabic (the API sends the English word; an unlisted one shows as sent). */
export const STATUS_WORDS: string[] = [
  uiText('To check'), uiText('Getting partner prices'), uiText('Compare the prices'), uiText('Quote the customer'), uiText('Waiting for the customer'),
  uiText('Paused'), uiText('Won'), uiText('Lost'), uiText('Expired'), uiText('Cancelled'), uiText('Closed'),
];

/** The lane text from the board ("CNSHA > QAHMD", an unconfirmed place written as typed with a "?") as parts. */
export function laneParts(lane: string | null | undefined): Array<{ text: string; confirmed: boolean }> {
  if (!lane) return [];
  return lane.split(/\s*>\s*/).map((p) => p.trim()).filter(Boolean).map((p) => (p.endsWith('?') ? { text: p.replace(/\s*\?+$/, ''), confirmed: false } : { text: p, confirmed: true }));
}
/** One place of the lane on the RFQ page: the code when it is known, otherwise the words as written. */
export function placeText(p: { text: string | null; locode: string | null; name?: string | null; status: string } | null | undefined): { text: string; confirmed: boolean } {
  if (!p) return { text: '', confirmed: false };
  if (p.status === 'known' && p.locode) return { text: p.name ? `${p.name} (${p.locode})` : p.locode, confirmed: true };
  return { text: p.text ?? '', confirmed: false };
}

/** A flag emoji from a two-letter country code (flags sit only beside place and country names). */
export function flagEmoji(country: string | null | undefined): string {
  const c = (country ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '';
  return String.fromCodePoint(...[...c].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}
/** The country of a UN/LOCODE is its first two letters. */
export const countryOf = (code: string | null | undefined): string => (code && /^[A-Za-z]{2}/.test(code) ? code.slice(0, 2).toUpperCase() : '');

export const initials = (name: string | null | undefined): string => {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return (parts.length === 1 ? parts[0]!.slice(0, 2) : parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
};
/** A steady hue from a name, so the same person is the same colour everywhere. */
export const hueOf = (name: string | null | undefined): number => [...(name ?? '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/** How an RFQ arrived: a sentence in the shape the translation table has. The API's form is a code with an optional person ("allotted:Sara" or { kind, by }). */
export function howArrivedText(h: HowArrived | undefined): { text: string; vars?: Record<string, string>; plain?: boolean } | null {
  if (!h) return null;
  let kind: string; let by = '';
  if (typeof h === 'string') { const i = h.indexOf(':'); kind = (i < 0 ? h : h.slice(0, i)).trim(); by = i < 0 ? '' : h.slice(i + 1).trim(); }
  else { kind = h.kind; by = (h.by ?? h.name ?? '') || ''; }
  const k = kind.toLowerCase().replace(/[\s-]+/g, '_');
  const name = { name: by };
  switch (k) {
    case 'allotted': case 'allot': return by ? { text: uiText('allotted by {name}'), vars: name } : { text: uiText('allotted in the mail') };
    case 'forwarded': case 'forward': return by ? { text: uiText('forwarded by {name}'), vars: name } : { text: uiText('forwarded by a colleague') };
    case 'requested': case 'inside_request': case 'request': return by ? { text: uiText('requested by {name}'), vars: name } : { text: uiText('requested by a colleague') };
    case 'common': case 'common_mailbox': return { text: uiText('from the common mailbox') };
    case 'created': case 'form': case 'paste': return by ? { text: uiText('created by {name}'), vars: name } : { text: uiText('created by you') };
    case 'own_mailbox': case 'mailbox': return by ? { text: uiText("in {name}'s mailbox"), vars: name } : { text: uiText('in a coordinator\'s own mailbox') };
    case 'account_owner': return { text: uiText("the customer's account owner") };
    case 'lane_rule': case 'rule': return { text: uiText('by an assignment rule') };
    case 'claimed': return by ? { text: uiText('claimed by {name}'), vars: name } : { text: uiText('claimed') };
    case 'passed_on': return by ? { text: uiText('passed on by {name}'), vars: name } : { text: uiText('passed on') };
    default: return { text: kind, plain: true };
  }
}

/** Why a mail needs a person, in plain words by kind; a kind not listed shows the reason the API wrote. */
export function triageReason(kind: string, reason: string): { text: string; plain: boolean } {
  // a scan or a photo that Spot did not read (over the day's limit, not clear enough, no route in it): the card says so and points to the form
  if (kind === 'unreadable' && reason.startsWith('Today’s limit for reading images')) return { text: uiText('Today’s limit for reading images has been reached, so this scan or photo was not read. Make an RFQ by hand.'), plain: false };
  if (kind === 'unreadable' && reason.startsWith('Its only content is a scan or a photo, and no route')) return { text: uiText('Its only content is a scan or a photo, and no route could be read from it. Make an RFQ by hand.'), plain: false };
  if (kind === 'unreadable' && reason.startsWith('Its only content is a scan or a photo that could not be read')) return { text: uiText('Its only content is a scan or a photo that could not be read. Make an RFQ by hand.'), plain: false };
  switch (kind) {
    case 'inside_unverified': return { text: uiText('It looks like it came from inside the company, but the sender could not be checked, so it was not read.'), plain: false };
    case 'inside_other': return { text: uiText('From inside the company, and it is not a request or a forward.'), plain: false };
    case 'processing_failed': return { text: uiText('Something went wrong while reading it, so a person should look at it.'), plain: false };
    case 'unverified_sender': return { text: uiText('The sender could not be checked, so nothing was changed.'), plain: false };
    case 'ambiguous_link': return { text: uiText('It could belong to more than one RFQ, so it was left for a person.'), plain: false };
    case 'no_outside_sender': return { text: uiText('A forward, but no customer is named in it.'), plain: false };
    case 'unreadable': return { text: uiText('It could not be read.'), plain: false };
    case 'not_rfq': return { text: uiText('It does not look like a request for a quotation.'), plain: false };
    case 'unclear': return { text: uiText('It is not clear what is being asked.'), plain: false };
    default: return { text: reason, plain: true };
  }
}

/** The place field's view of a resolution: what to show and what is offered. Nothing here chooses a place; only a person's click does. */
export type PlaceView =
  | { kind: 'empty' }
  | { kind: 'known'; code: string; name: string; country: string; flag: string }
  | { kind: 'assumed'; code: string; name: string; country: string; flag: string }
  | { kind: 'uncertain'; reason: string | null; options: Array<{ code: string; name: string; country: string; flag: string; closest: boolean }> };
export function placeView(r: Resolution | null | undefined): PlaceView {
  if (!r || r.status === 'empty') return { kind: 'empty' };
  if (r.status === 'known') {
    const base = { code: r.code, name: r.name, country: r.country, flag: flagEmoji(r.country || countryOf(r.code)) };
    return r.assumed ? { kind: 'assumed', ...base } : { kind: 'known', ...base };
  }
  const options = (r.suggestions ?? []).map((s: Suggestion) => ({ code: s.code, name: s.name, country: s.country, flag: flagEmoji(s.country || countryOf(s.code)), closest: s.loose === true }));
  return { kind: 'uncertain', reason: r.reason ?? null, options };
}

/** What the API's place kind is for a mode. */
export const placeKindOf = (m: Mode): PlaceKind => MODE_META[m].place;

/** The customer role to start with: the customer is the buyer when the goods come to the company's own country, the seller when they leave it. The person can change it. */
export function defaultCustomerRole(destCode: string | null | undefined, originCode: string | null | undefined, home: string | null | undefined): 'buyer' | 'seller' {
  const h = (home ?? '').toUpperCase();
  const d = countryOf(destCode); const o = countryOf(originCode);
  if (h && o === h && d !== h && d) return 'seller';
  return 'buyer';
}

/** Timeline words by the kind of entry the API sends (dotted: "rfq.passed_on"); a kind not listed shows as written, with its dots and underscores taken out. */
export const TIMELINE_WORDS: Record<string, string> = {
  'rfq.created': uiText('RFQ created'), 'rfq.assigned': uiText('Assigned'), 'rfq.unassigned': uiText('Taken off its person'), 'rfq.claimed': uiText('Claimed'),
  'rfq.passed_on': uiText('Passed on'), 'rfq.released': uiText('Given back to unassigned: its person was turned off'), 'rfq.edited': uiText('Details changed'), 'rfq.parties_edited': uiText('Parties on the shipment changed'), 'rfq.customer_picked': uiText('Customer picked'),
  'rfq.customer_address_confirmed': uiText('The customer address was confirmed'), 'message.blocked': uiText('A message was not sent: a check stopped it'),
  'rfq.image_read': uiText('Fields were read from an image'), 'rfq.image_confirmed': uiText('The fields read from an image were confirmed'),
  'rfq.possible_duplicate': uiText('Marked as a possible duplicate'), 'rfq.unclaimed_alert': uiText('Nobody had taken it yet, so a reminder went out'),
  'mail.arrived': uiText('A mail arrived'), 'draft.created': uiText('Draft written'), 'draft.edited': uiText('Draft edited'), 'draft.readdressed': uiText('Draft sent to other addresses'),
  'triage.not_for_us': uiText('Marked as not for us'),
  'rfq.won': uiText('Won: the customer accepted'), 'rfq.lost': uiText('Lost'), 'rfq.expired': uiText('Expired: the quotation ran out with no answer'), 'rfq.cancelled': uiText('Cancelled'),
  'rfq.paused': uiText('Paused'), 'rfq.resumed': uiText('Resumed'), 'rfq.reopened': uiText('Reopened'), 'handover.sheet': uiText('Hand-over sheet made'), 'quote.reminder_drafted': uiText('Reminder to the customer drafted'),
  'lane.added': uiText('Second lane added'), 'lane.removed': uiText('Second lane removed'), 'lane.edited': uiText('A lane was changed'),
  'review.raised': uiText('A second-lane review was opened'), 'review.answered': uiText('A second-lane review was answered'), 'review.reopened': uiText('A second-lane review was opened again'),
  'compare.acknowledged': uiText('Acknowledged what is not priced in the chosen option'),
  'compare.coverage_confirmed': uiText('Said whether the chosen rate covers delivery to the destination'),
  'sanctions.confirmed': uiText('Sanctions match confirmed: RFQ stopped'), 'sanctions.cleared': uiText('Sanctions match cleared: not the same party'),
  // the steps of a journey from the partner requests to the customer's answer (until Round 11 these showed as their English code words on an Arabic page)
  'customer.name_confirmed': uiText('The customer name was confirmed'), 'sourcing.started': uiText('Requests to partners were drafted'), 'sourcing.extended': uiText('The wait for partner replies was extended'),
  'sourcing.closed': uiText('Closed for replies'), 'message.sent': uiText('A message was sent'), 'message.failed': uiText('A message did not go'),
  'partner.replied': uiText('A partner replied'), 'quote.entered': uiText('A price was entered by hand'), 'quote.corrected': uiText('A price was corrected'),
  'quote.image_confirmed': uiText('The figures read from an image were confirmed'), 'compare.built': uiText('The prices were compared'), 'compare.chosen': uiText('An option was chosen'),
  'approval.requested': uiText('A manager’s approval was asked for'), 'approval.approved': uiText('The manager approved'), 'approval.declined': uiText('The manager declined'),
  'approval.cancelled': uiText('An approval request was cancelled'), 'approval.withdrawn': uiText('The request for approval was withdrawn: the quotation is a draft again'), 'approval.moved': uiText('An approval request moved to another manager'), 'approval.reminded': uiText('The manager was reminded'),
  'quotation.drafted': uiText('The quotation was drafted'), 'quotation.withdrawn': uiText('The quotation draft was withdrawn'), 'customer.answered': uiText('The customer answered'),
};
export const timelineWord = (kind: string): { text: string; plain: boolean } =>
  TIMELINE_WORDS[kind] ? { text: TIMELINE_WORDS[kind]!, plain: false } : { text: kind.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase()), plain: true };

/** A date and time for the reader (Latin digits in both languages, so references and times line up). `timeZone` is only for tests. */
export function formatWhen(iso: string | null | undefined, lang: 'en' | 'ar', timeZone?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(d);
}

/** The equipment fields of each mode: what is typed, its unit and its API key. */
export type EquipField = { key: string; label: string; kind: 'number' | 'select' | 'text'; options?: string[]; unit?: string };
export const CONTAINER_TYPES = ['20GP', '40GP', '40HC', '45HC', '20RF', '40RF', '20OT', '40OT', '20FR', '40FR'];
export const TRUCK_TYPES = ['Curtainsider', 'Flatbed', 'Box', 'Reefer', 'Container chassis', 'Tipper'];
export const EQUIPMENT: Record<Mode, EquipField[]> = {
  FCL: [{ key: 'containerType', label: uiText('Container type'), kind: 'select', options: CONTAINER_TYPES }, { key: 'count', label: uiText('How many containers'), kind: 'number' }],
  LCL: [{ key: 'cbm', label: uiText('Volume (cbm)'), kind: 'number' }, { key: 'kg', label: uiText('Weight (kg)'), kind: 'number' }],
  AIR: [{ key: 'pieces', label: uiText('Pieces'), kind: 'number' }, { key: 'chargeableKg', label: uiText('Chargeable weight (kg)'), kind: 'number' }],
  FTL: [{ key: 'trucks', label: uiText('How many trucks'), kind: 'number' }, { key: 'truckType', label: uiText('Truck type'), kind: 'select', options: TRUCK_TYPES }],
  LTL: [{ key: 'pallets', label: uiText('Pallets'), kind: 'number' }, { key: 'kg', label: uiText('Weight (kg)'), kind: 'number' }, { key: 'cbm', label: uiText('Volume (cbm)'), kind: 'number' }],
};
/** Equipment typed as text to the API's shape: numbers become numbers, blanks are left out. */
export function equipmentBody(mode: Mode, typed: Record<string, string>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const f of EQUIPMENT[mode]) {
    const v = (typed[f.key] ?? '').trim();
    if (!v) continue;
    const n = Number(v);
    out[f.key] = f.kind === 'number' ? (Number.isFinite(n) ? n : v) : v;
  }
  return out;
}

export const INCOTERMS = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];
export type TransPref = 'direct' | 'acceptable' | 'via';

/** A country's name in the reader's language from its two-letter code ("QA" is "Qatar" or "قطر"); the code itself when the browser does not know it. */
export function countryName(code: string | null | undefined, lang: 'en' | 'ar'): string {
  const c = (code ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '';
  try { return new Intl.DisplayNames([lang], { type: 'region' }).of(c) ?? c; } catch { return c; }
}

/** The transshipment word the API sends (direct_only, acceptable, via_hub) or the short form the form uses, as the form's choice. */
export function transPref(p: unknown): TransPref {
  return p === 'direct_only' || p === 'direct' ? 'direct' : p === 'via_hub' || p === 'via' ? 'via' : 'acceptable';
}

/** One line of pieces: a text as written, or the mail reader's object ({qty, length_cm, width_cm, height_cm, weight_kg}) as "3 x 120 x 80 x 100 cm, 150 kg each". */
export function pieceLine(p: unknown): string {
  if (p === null || p === undefined) return '';
  if (typeof p !== 'object') return String(p).trim();
  const o = p as Record<string, unknown>;
  const n = (k: string): string => (o[k] === null || o[k] === undefined || o[k] === '' ? '' : String(o[k]));
  const dims = [n('length_cm'), n('width_cm'), n('height_cm')].filter(Boolean);
  const head = [n('qty'), ...dims].filter(Boolean).join(' x ') + (dims.length ? ' cm' : '');
  const kg = n('weight_kg') ? `${n('weight_kg')} kg each` : '';
  const line = [head, kg].filter(Boolean).join(', ');
  return line || Object.values(o).filter((v) => v !== null && typeof v !== 'object').join(' ');
}
/** Pieces from the API (an array of lines or objects, or one text) as lines of text. */
export const piecesLines = (pieces: unknown): string[] => (Array.isArray(pieces) ? pieces : typeof pieces === 'string' ? pieces.split(/\r?\n/) : pieces ? [pieces] : []).map(pieceLine).filter(Boolean);

/** A lane's equipment as words ("Container type: 40HC, How many containers: 1"), by the labels of its mode; a key the app does not know shows as sent. */
export function equipmentText(mode: Mode | null | undefined, eq: Record<string, unknown> | null | undefined, label: (s: string) => string): string {
  if (!eq) return '';
  const known = new Map((mode ? EQUIPMENT[mode] : []).map((f) => [f.key, f.label]));
  return Object.entries(eq).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${known.has(k) ? label(known.get(k)!) : k}: ${String(v)}`).join(', ');
}

/** Which field is missing before partner requests can start, in plain words by the API's field name (a field not listed shows the API's own sentence). */
export const READINESS_WORDS: Record<string, string> = {
  origin: uiText('Where it ships from'), destination: uiText('Where it ships to'), mode: uiText('How it moves (the mode)'), container_type: uiText('Container type'),
  count: uiText('How many containers'), cbm: uiText('Volume and weight'), kg: uiText('Weight'), trucks: uiText('How many trucks'), truck_type: uiText('Truck type'),
  image_unconfirmed: uiText('Fields were read from an image: confirm them before asking partners'),
  pallets: uiText('Size of the load'), join: uiText('The lanes must join'), customer: uiText('The customer'), duplicate: uiText('Decide about the possible duplicate'), customer_name: uiText('Confirm the customer name'),
};
export const NAME_SOURCE_WORDS: Record<string, string> = {
  domain: uiText('taken from the email address'), contact: uiText('taken from the sender\'s name'), signature: uiText('read from the mail'), request: uiText('named in the request'),
};

/** Where an address that is not confirmed came from (rfq.customer_email_source). */
export const ADDRESS_SOURCE_WORDS: Record<string, string> = {
  unverified_sender: uiText('the sender could not be verified'), forward_header: uiText('read from a forwarded mail'), forward_no_header: uiText('read from the text of a forward with no header'),
  inside_request: uiText('named in a request from inside'), pasted: uiText('from pasted text'), typed: uiText('typed in by a person'),
};

/** What the classifier said the mail is, in plain words (shown beside the "Probably not an RFQ" label). */
export const MODEL_KIND_WORDS: Record<string, string> = {
  answer_to_questions: uiText('a short answer to a question'), partner_rates: uiText('rates from a freight partner'), invoice_or_bill: uiText('an invoice or a bill'),
  auto_reply: uiText('an automatic reply'), other_business: uiText('other business mail'),
};

/** True for the cards made from a scan or a photo that was not read: they offer "Make an RFQ by hand" (the New RFQ form is always open). */
export const isImageCard = (kind: string, reason: string): boolean => kind === 'unreadable' && /^(?:Today’s limit for reading images|Its only content is a scan or a photo)/.test(reason);

/** The fields read from an image, in plain words (the API's field names). */
export const IMAGE_FIELD_WORDS: Record<string, string> = {
  mode: uiText('Mode'), origin: uiText('From'), destination: uiText('To'), container_type: uiText('Container type'), container_count: uiText('How many containers'), trucks: uiText('How many trucks'),
  pallets: uiText('Pallets'), goods: uiText('Goods'), weight_kg: uiText('Weight (kg)'), volume_cbm: uiText('Volume (cbm)'), incoterm: uiText('Incoterm'), ready_date: uiText('Cargo ready'),
  needed_by: uiText('Needed by'), dangerous_goods: uiText('Dangerous goods'), reefer: uiText('Needs a reefer'), consignee: uiText('Consignee'), shipper: uiText('Shipper'), notify: uiText('Notify party'),
  customer_name: uiText('Customer'), reference: uiText('Their reference'),
};
export const IMAGE_FIELD_ORDER = Object.keys(IMAGE_FIELD_WORDS);
