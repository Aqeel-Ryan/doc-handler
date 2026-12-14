import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { addressDraft } from '@spot/intake/service';
import { addTimeline, audit, countText, chargeableWeight, countryName, volumetricDivisor, plainPlaceName, footerOwner, greetingName, recordReview, revisionOpen, stampFooter, assertNoPlaceholder } from '@spot/kernel';
import { equipmentLine } from '@spot/sourcing/service';
import { revenueTons } from '@spot/sourcing/quote';
import type { ObjectStore } from '@spot/storage';
import { QuotingError } from '../errors.ts';
import { localizeReason, type ReasonLang } from '../reasons.ts';
import { ackSatisfied, exclusionLines, exclusionText, namedExclusions, storedAck, unpricedItems, type Exclusion } from '../compare/ack.ts';
import { suggestMargin } from '../margin/suggest.ts';
import { markupResult } from '../margin/price.ts';
import { modeLabel, quoteHtml, routingLabel, type PdfLanguage, type QuotePdfData } from '../pdf/html.ts';
import { renderQuotePdf } from '../pdf/render.ts';
import { loadTemplate } from './templates-service.ts';
import { BOTH_DIVIDER, defaultTemplate, placeholdersIn, renderTemplate, replacesLine, revisionSubjectSuffix, type TemplateLanguage } from './templates.ts';
import { addDaysIso, daysBetweenIso, dayText, moneyText, todayIso } from './price-format.ts';
import { companyRateBook } from '../fx/service.ts';
import { ageDays, isStale, staleWarning, type UsedRate } from '../fx/convert.ts';
import { approvalState, approvalContext, cancelForQuotation, ensureApprovals, type ApprovalState } from '../approval/index.ts';
import { creditLimitWarnings, loadTermsPolicy, storedTerms, termsLine, validateTerms, type CreditWarning, type QuoteTerms } from './terms.ts';

/**
 * The quotation for the customer: the chosen option's cost plus the markup on cost a PERSON confirmed, a draft mail to the customer and the PDF that goes with it. Nothing is sent from here.
 *  - the markup is required input and never defaulted (the compare API shows the suggestion; the person presses "Use this markup" or types one);
 *  - sell = markupResult(cost, markupPct).sell: the OLD formula, a MARKUP on cost (sell = cost * (1 + markup/100), round2), the one definition in packages/quoting/src/margin/price.ts;
 *  - an option that is INCOMPLETE can be quoted only when the person acknowledged what is not priced when choosing it; the quotation (mail and PDF) then states each exclusion (customer_quote.exclusions) and never states a component as included that was not priced;
 *  - validity (decision 56) is the person's date, required in the input (the screen starts it at the EARLIEST validity among the partner quotes of the chosen option, and empty when no partner gave one): MARSA supplies no validity of its own. A date in the past is refused; a date later than the partner's earliest is allowed, with a notice (`validityNotice`). A chosen option past its own validity cannot be drafted from;
 *  - there is no minimum-margin warning any more (decision 77): below_minimum is stored false;
 *  - payment terms are OPTIONAL (./terms.ts): with the company switch off customer_quote.terms is null and nothing about them appears anywhere; with it on they are stated only when the coordinator chose some.
 */
/** With no partner validity to start from, the coordinator's date may be at most this many days from today. */
export const MAX_UNGROUNDED_DAYS = 400;
export interface QuotationInput {
  marginPct: number; language: PdfLanguage; showRouting: boolean; note?: string | null;
  /** The last day the quotation is valid (YYYY-MM-DD), required: the coordinator gives it (decision 56). */
  validUntil: string;
  /** Payment terms: with the company switch ON the coordinator must say: `undefined` (nothing chosen) is refused, `null` is the explicit "No payment terms" (decision 55). Refused while the switch is off when not null, or beyond what the customer may have. */
  terms?: QuoteTerms | null;
}
export interface QuotationDeps { store: ObjectStore; /** Replaced in tests that have no Chromium. */ render?: (d: QuotePdfData) => Promise<Uint8Array>; now?: Date }

export interface QuotationView {
  id: string; version: number; status: string; currency: string;
  /** Cost and margin are shown to the Owner and coordinators in the app (never on the PDF or in the mail). */
  cost: number; marginPct: number; sell: number; belowMinimum: boolean; minimumWarning: string | null;
  /** The profit (sell minus cost) and the margin of the sell price that the markup comes to: shown next to the markup, never on the PDF or in the mail. */
  profit: number; marginOfSellPct: number;
  /** What the quotation says is NOT included (empty when the chosen option priced everything it needed). */
  exclusions: Exclusion[];
  validUntil: string; language: PdfLanguage; showRouting: boolean; optionId: string; messageId: string | null; pdfSha256: string | null; hasPdf: boolean;
  createdAt: Date; sentAt: Date | null;
  /** Decision 53: the version that replaced this one (set when the newer version was SENT) and when; null while it stands or was never replaced. A replaced version can still be opened. */
  replacedByVersion: number | null; replacedAt: Date | null;
  /** The earlier SENT version this one replaces (or replaced): its number and the day it was sent; null for a first quotation. */
  replaces: { version: number; sentAt: Date } | null;
  /** Only while the company's payment-terms switch is on (the key is absent otherwise): the terms this quotation states, null = none. */
  terms?: QuoteTerms | null;
  /** Only while the switch is on: the credit-limit warnings (a warning, never a block; never on the PDF or in the mail). */
  warnings?: CreditWarning[];
}

const userId = (actor: string): string => {
  const m = /^user:([0-9a-f-]{36})$/i.exec(actor);
  if (!m) throw new QuotingError('invalid', 'A person has to confirm the margin on cost: this cannot be done by the system.');
  return m[1]!;
};

const toView = (r: Record<string, any>, termsOn = false): QuotationView => ({
  id: r.id, version: r.version, status: r.status, currency: String(r.currency).trim(), cost: Number(r.cost_amount), marginPct: Number(r.margin_pct), sell: Number(r.sell_amount),
  profit: Math.round((Number(r.sell_amount) - Number(r.cost_amount)) * 100) / 100, marginOfSellPct: markupResult(Number(r.cost_amount), Number(r.margin_pct)).marginOfSellPct, exclusions: (r.exclusions ?? []) as Exclusion[],
  belowMinimum: false, minimumWarning: null,   // the company minimum is retired (decision 77): no warning
  validUntil: r.valid_until, language: r.language, showRouting: r.show_routing, optionId: r.option_id, messageId: r.message_id, pdfSha256: r.pdf_sha256 ? String(r.pdf_sha256).trim() : null, hasPdf: !!r.pdf_key,
  createdAt: r.created_at, sentAt: r.sent_at, replacedByVersion: r.replaced_by_version ?? null, replacedAt: r.replaced_at ?? null, replaces: null,
  ...(termsOn ? { terms: storedTerms(r.terms) } : {}),
});
const SELECT_VIEW = `SELECT q.*, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until FROM customer_quote q`;

/**
 * The exchange-rate warnings of the chosen option, worked out again for TODAY from the rates its price rests on (a rate can pass the company's limit after the comparison was made).
 * Shown on the draft screen; a warning, never a block; never on the PDF or in the mail (nothing here feeds them).
 */
export async function fxWarnings(tx: Tx, optionId: string | null, o: { now?: Date; lang?: ReasonLang } = {}): Promise<Array<NonNullable<ReturnType<typeof staleWarning>>>> {
  if (!optionId) return [];
  const comps = (await tx.query(`SELECT components FROM quote_option WHERE id = $1`, [optionId])).rows[0]?.components as { fx?: UsedRate[] } | undefined;
  if (!comps?.fx?.length) return [];
  const { today, maxAgeDays } = await companyRateBook(tx, o);
  const used = comps.fx.map((r) => { const age = ageDays(r.as_of, today); return { ...r, age_days: age, stale: isStale(age, maxAgeDays) }; });
  const w = staleWarning(used, maxAgeDays);
  return w ? [localizeReason(w, o.lang === 'ar' ? 'ar' : 'en')] : [];
}

/**
 * The quotations of an RFQ, newest first (the live one first). `revision` (decision 53): while a revision is open the earlier SENT version is what the customer holds (`standing`) and the new one is a draft beside it;
 * `current` is then the draft (or, with no draft yet, the standing one).
 */
export async function getQuotation(tx: Tx, rfqId: string): Promise<{ current: QuotationView | null; history: QuotationView[]; revision: { open: boolean; standingVersion: number | null } }> {
  const termsOn = (await loadTermsPolicy(tx, rfqId)).enabled;
  const rows = (await tx.query(`${SELECT_VIEW} WHERE q.rfq_id = $1 ORDER BY q.version DESC`, [rfqId])).rows.map((r) => toView(r, termsOn));
  for (const q of rows) {
    const earlier = rows.find((e) => e.version < q.version && e.sentAt != null && (e.status === 'sent' || e.replacedByVersion === q.version));
    if (earlier) q.replaces = { version: earlier.version, sentAt: earlier.sentAt! };
  }
  const current = rows.find((q) => q.status === 'draft' || q.status === 'sent' || q.status === 'accepted') ?? null;
  if (current && termsOn && (current.status === 'draft' || current.status === 'sent')) current.warnings = await creditLimitWarnings(tx, { rfqId, sell: current.sell, currency: current.currency });
  const open = await revisionOpen(tx, rfqId);
  return { current, history: rows.filter((q) => q !== current), revision: { open, standingVersion: open ? (rows.find((q) => q.status === 'sent')?.version ?? null) : null } };
}

/** One version of the RFQ's quotation, for opening it read-only (its summary, its PDF and the mail that carried it): null when the RFQ has no such version. A replaced version stays openable. */
export async function getQuotationVersion(tx: Tx, rfqId: string, version: number): Promise<QuotationView | null> {
  const all = await getQuotation(tx, rfqId);
  return [all.current, ...all.history].find((q) => q?.version === version) ?? null;
}

/** The earlier SENT version a quotation replaces (it is still the sent one while this is a draft; after this was sent it carries replaced_by_version = this version): null for a first quotation. */
async function replacedVersionOf(tx: Tx, quoteId: string): Promise<{ version: number; day: string } | null> {
  const r = (await tx.query(
    `SELECT e.version, to_char(e.sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day FROM customer_quote q JOIN customer_quote e ON e.rfq_id = q.rfq_id AND e.tenant_id = q.tenant_id AND e.version < q.version AND e.sent_at IS NOT NULL
      WHERE q.id = $1 AND (e.status = 'sent' OR e.replaced_by_version = q.version) ORDER BY e.version DESC LIMIT 1`, [quoteId])).rows[0];
  return r ? { version: Number(r.version), day: String(r.day) } : null;
}

/** Everything the PDF shows (and nothing else), read for one quotation. */
export async function quotePdfData(tx: Tx, quoteId: string, store: ObjectStore | null): Promise<QuotePdfData> {
  const q = (await tx.query(`SELECT q.*, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_str, to_char(q.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day FROM customer_quote q WHERE q.id = $1`, [quoteId])).rows[0];
  if (!q) throw new QuotingError('not_found', 'That quotation could not be found.');
  const r = (await tx.query(
    `SELECT r.reference, r.goods, r.weight_kg, r.volume_cbm, r.incoterm, r.cargo_facts, to_char(r.ready_date, 'YYYY-MM-DD') AS ready, c.name AS customer, co.name AS company FROM rfq r
       LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id JOIN company co ON co.id = r.tenant_id WHERE r.id = $1`, [q.rfq_id])).rows[0];
  const lanes = (await tx.query(
    `SELECT l.mode, l.equipment, o.name AS o_name, o.name_ascii AS o_ascii, l.origin_text, o.country AS o_country, d.country AS d_country, d.name AS d_name, d.name_ascii AS d_ascii, l.dest_text FROM rfq_lane l
       LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode WHERE l.rfq_id = $1 ORDER BY l.seq`, [q.rfq_id])).rows
    .map((x) => ({ mode: x.mode, equipment: x.equipment, origin: (x.o_name ? plainPlaceName(x.o_name as string) : x.origin_text) as string | null, destination: (x.d_name ? plainPlaceName(x.d_name as string) : x.dest_text) as string | null, originCountry: (x.o_country as string | null)?.trim() ?? null, destCountry: (x.d_country as string | null)?.trim() ?? null }));
  const opt = (await tx.query(`SELECT routing, transit_days, components FROM quote_option WHERE id = $1`, [q.option_id])).rows[0];
  const optLegs = ((opt?.components?.legs ?? []) as Array<{ transit_days: number | null; routing: 'direct' | 'via_hub' | null }>);
  const pair = optLegs.length > 1 && lanes.length > 1;                      // two lanes, one quote each: each leg has its own transit and routing
  const throughQuote = lanes.length > 1 && opt?.components?.through === true;  // one quote prices both lanes: its routing is said once
  const b = (await tx.query(`SELECT * FROM company_branding`)).rows[0];
  const termsOn = (await loadTermsPolicy(tx, null)).enabled;
  const terms = termsOn ? storedTerms(q.terms) : null;   // switched off: nothing about terms is rendered, whatever an old row holds
  let logo: QuotePdfData['brand']['logo'] = null;
  if (b?.logo_key && store) {
    try { logo = { bytes: await store.get(b.logo_key), type: /\.png$/i.test(b.logo_key) ? 'image/png' : 'image/jpeg' }; } catch { logo = null; }
  }
  const replaces = await replacedVersionOf(tx, quoteId);
  // the words and, when the company has no logo, the logo of the coordinator who made the quotation (their Templates page)
  const t = (await tx.query(`SELECT price_note, conditions, excluded, note, closing FROM user_quote_template WHERE user_id = $1`, [q.margin_confirmed_by])).rows[0];
  if (!logo && store) {
    const own = (await tx.query(`SELECT logo_key FROM user_footer WHERE user_id = $1`, [q.margin_confirmed_by])).rows[0]?.logo_key as string | undefined;
    if (own) { try { logo = { bytes: await store.get(own), type: /\.png$/i.test(own) ? 'image/png' : 'image/jpeg' }; } catch { logo = null; } }
  }
  const kg = r.weight_kg != null ? Number(r.weight_kg) : null, cbm = r.volume_cbm != null ? Number(r.volume_cbm) : null;
  // chargeable: by air, the chargeable kilograms; by sea part load and road part load, the greater of the volume and the tonnes
  const mode = lanes[0]?.mode as string | undefined;
  const eq = (lanes[0]?.equipment ?? {}) as { chargeableKg?: unknown; chargeable_kg?: unknown };
  const stated = Number(eq.chargeableKg ?? eq.chargeable_kg ?? 0);
  const worked = mode === 'AIR' && kg && cbm ? chargeableWeight({ actualKg: kg, volumeCbm: cbm, divisor: await volumetricDivisor(tx) })!.chargeableKg : 0;
  const airKg = mode === 'AIR' ? Math.max(worked, stated) : 0;
  // LCL only: a part truck is weight-or-measure only when the partner says so, so nothing is claimed for it
  const chargeable = airKg > 0 ? `${airKg.toLocaleString('en-US')} kg` : mode === 'LCL' && cbm && kg ? `${revenueTons({ volume_cbm: cbm, weight_kg: kg }).toLocaleString('en-US')} cbm` : null;
  const stack = (r.cargo_facts as { stackable?: { value?: unknown } } | null)?.stackable?.value;
  return {
    shipment: { fromCountry: lanes[0]?.originCountry ? countryName(lanes[0].originCountry) : null, toCountry: lanes.at(-1)?.destCountry ? countryName(lanes.at(-1)!.destCountry!) : null, chargeable, stackable: typeof stack === 'boolean' ? stack : null },
    ...(t ? { words: { priceNote: t.price_note, conditions: t.conditions, excluded: t.excluded, note: t.note, closing: t.closing } } : {}),
    language: q.language, brand: { name: r.company, nameAr: b?.name_ar ?? null, color: b?.color ?? null, contact: b?.contact_line ?? null, termsEn: b?.terms_en ?? null, termsAr: b?.terms_ar ?? null, logo },
    ...(terms ? { terms } : {}),
    ...(replaces ? { replaces } : {}),
    reference: r.reference, version: q.version, date: q.day, validUntil: q.valid_str, currency: String(q.currency).trim(), total: Number(q.sell_amount), customer: r.customer,
    exclusions: ((q.exclusions ?? []) as Exclusion[]).map((e) => ({ en: exclusionText(e, 'en'), ar: exclusionText(e, 'ar') })),
    legs: lanes.map((l, i) => ({ mode: l.mode, origin: l.origin, destination: l.destination, equipment: equipmentLine(l.mode, l.equipment ?? {}), equipmentAr: (() => { const a = equipmentLine(l.mode, l.equipment ?? {}, 'ar'); return a !== equipmentLine(l.mode, l.equipment ?? {}) ? a : null; })(), routing: q.show_routing ? (pair ? (optLegs[i]?.routing ?? null) : throughQuote ? (i === 0 ? (opt?.routing ?? null) : null) : (opt?.routing ?? null)) : null, transitDays: pair ? (optLegs[i]?.transit_days ?? null) : null })),
    cargo: { goods: r.goods, weight: kg ? `${kg.toLocaleString('en-US')} kg` : null, volume: cbm ? `${cbm.toLocaleString('en-US')} cbm` : null, incoterm: r.incoterm, readyDate: r.ready, transitDays: opt?.transit_days ?? null, transferNote: pair },
  };
}

async function makePdf(tx: Tx, quoteId: string, tenantId: string, version: number, deps: QuotationDeps): Promise<{ key: string; sha: string }> {
  const data = await quotePdfData(tx, quoteId, deps.store);
  let bytes: Uint8Array;
  try { bytes = await (deps.render ?? renderQuotePdf)(data); } catch (e) {
    if (e instanceof Error && e.name === 'PdfEngineMissing') throw new QuotingError('refused', e.message);
    throw e;
  }
  const key = `quotes/${tenantId}/${quoteId}/v${version}.pdf`;
  await deps.store.put(key, bytes, 'application/pdf');
  return { key, sha: createHash('sha256').update(bytes).digest('hex') };
}

/** The HTML of the PDF, for a quotation (used by the layout test and nowhere that sends). */
export async function quotationHtml(tx: Tx, quoteId: string): Promise<string> { return quoteHtml(await quotePdfData(tx, quoteId, null)); }

async function makeQuotation(tx: Tx, actor: string, rfqId: string, input: QuotationInput, deps: QuotationDeps, revise: boolean): Promise<{ quotation: QuotationView; messageId: string; warnings: string[]; /** A one-line notice, not a block: the date is later than the partner's validity. */ validityNotice: string | null; creditWarnings: CreditWarning[]; approval: ApprovalState }> {
  const uid = userId(actor);
  const now = deps.now ?? new Date();
  if (typeof input.marginPct !== 'number' || !Number.isFinite(input.marginPct) || input.marginPct < 0 || input.marginPct >= 100) throw new QuotingError('invalid', 'Confirm the margin on cost: a number from 0 up to (not including) 100 percent.');
  if (!['en', 'ar', 'both'].includes(input.language)) throw new QuotingError('invalid', 'Choose the language of the quotation.');
  const marginPct = Math.round(input.marginPct * 100) / 100;
  const today = todayIso(now);
  const validUntil = input.validUntil;
  const day = typeof validUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(validUntil) ? new Date(`${validUntil}T00:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== validUntil) throw new QuotingError('invalid', 'Give the date until which the quotation is valid.');
  if (validUntil < today) throw new QuotingError('invalid', `The valid-until date is in the past. Give today or a later date.`);
  const r = (await tx.query(
    `SELECT r.*, c.language AS customer_language, c.name AS customer_name, k.email AS contact_email, k.name AS contact_name, (SELECT common_mailbox_address FROM company_setting) AS common_mailbox
       FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id LEFT JOIN customer_contact k ON k.id = r.contact_id AND k.tenant_id = r.tenant_id WHERE r.id = $1 FOR UPDATE OF r`, [rfqId])).rows[0];
  if (!r) throw new QuotingError('not_found', 'That RFQ could not be found.');
  if (r.status !== 'open') throw new QuotingError('conflict', 'This RFQ is not open, so a quotation cannot be made.');
  if (!r.chosen_option_id) throw new QuotingError('refused', 'Choose an option from the comparison first: the quotation is made from it.');
  const o = (await tx.query(`SELECT *, to_char(valid_until, 'YYYY-MM-DD') AS valid_str FROM quote_option WHERE id = $1 AND rfq_id = $2`, [r.chosen_option_id, rfqId])).rows[0];
  if (!o) throw new QuotingError('refused', 'The chosen option could not be found. Choose one again.');
  if (o.status !== 'current') throw new QuotingError('refused', 'The prices were compared again since you chose this option. Choose from the new comparison.');
  // an incomplete option is quoted only with the acknowledgement made when it was chosen, and the quotation then says what is not included
  let exclusions: Exclusion[] = [];
  if (!o.complete) {
    const u = unpricedItems(o.incomplete_reasons as Array<{ code: string; component: string; text: string }>);
    const ack = storedAck(r.chosen_ack ?? null);
    if (u.blocking.length) throw new QuotingError('refused', `The chosen option cannot be quoted: ${u.blocking.map((x) => x.text).join(' ')}`.trim());
    if (!ack || !ackSatisfied(u.items, ack.components, ack.charges).ok) throw new QuotingError('refused', `The chosen option is incomplete and what is not priced was not acknowledged. Choose it again and acknowledge: ${u.items.map((i) => i.text).join('; ')}.`);
    // a charge whose type is known is named by the type (ref_charge_type) on the customer's quotation; the partner's own label only when no type is known
    const lines = exclusionLines(u.items);
    const codes = [...new Set(lines.flatMap((e) => (e.component === 'charges' && e.charge_type ? [e.charge_type] : [])))];
    const names = new Map(codes.length ? (await tx.query(`SELECT code, label FROM ref_charge_type WHERE code = ANY($1::text[])`, [codes])).rows.map((x) => [x.code as string, x.label as string]) : []);
    exclusions = namedExclusions(lines, names);
  }
  if (!o.eligible) throw new QuotingError('refused', `The chosen option is not eligible. ${o.ineligible_reason ?? ''}`.trim());
  if (o.price == null || Number(o.price) <= 0) throw new QuotingError('refused', 'The chosen option has no price.');
  if (o.valid_str && o.valid_str < today) throw new QuotingError('refused', `The chosen option’s price expired on ${dayText(o.valid_str)}. Ask the partner for a new price, or compare again.`);
  const live = (await tx.query(`SELECT id, status, version, message_id FROM customer_quote WHERE rfq_id = $1 AND status IN ('draft', 'sent', 'accepted') ORDER BY version DESC`, [rfqId])).rows;
  if (live.some((q) => q.status === 'accepted')) throw new QuotingError('conflict', 'The customer accepted a quotation. It is final.');
  const sentLive = live.find((q) => q.status === 'sent') ?? null;
  // decision 53: a NEW VERSION over a sent quotation is made only while a revision is open (the customer's change was applied after it was sent); the sent one stays what the customer holds until the new one is SENT
  if (sentLive && !r.revision_opened_at) throw new QuotingError('conflict', revise
    ? 'No change from the customer has been applied since this quotation was sent, so there is nothing to replace it with. When the customer changes the request, apply the change and make a new version.'
    : 'A quotation was already sent. When the customer changes the request, apply the change and make a new version.');
  const revising = !!sentLive;

  const policy = await loadTermsPolicy(tx, rfqId);
  const approver = await approvalContext(tx, rfqId);
  const terms = validateTerms(input.terms, policy, { approvalAvailable: !!approver?.manager });   // refused (nothing is changed yet) when switched off, not in the company's list, or beyond what this customer may have (unless the manager can approve it)
  const cost = Number(o.price), currency = String(o.currency).trim();
  const sell = markupResult(cost, marginPct).sell;
  // no partner gave a date: the person's own date is bounded (not years away by a typing slip)
  if (!o.valid_str && validUntil > addDaysIso(today, MAX_UNGROUNDED_DAYS)) throw new QuotingError('invalid', 'The valid-until date is too far away. Give a date within 400 days from today.');
  const laterThanPartner = !!o.valid_str && validUntil > o.valid_str;   // a notice, not a block (decision 56)
  const validityNotice = laterThanPartner ? `This is later than the partner’s validity (${dayText(o.valid_str)})` : null;
  const below = false;   // the company minimum is retired (decision 77): below_minimum is stored false

  // an older DRAFT is superseded (its mail is cancelled with it). A SENT quotation is NOT touched here: it stays standing for the customer and is marked replaced when the new version is SENT (decision 53)
  for (const q of live.filter((x) => x.status === 'draft')) {
    await tx.query(`UPDATE customer_quote SET status = 'superseded' WHERE id = $1`, [q.id]);
    if (q.status === 'draft' && q.message_id) await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'draft'`, [q.message_id]);
    if (q.status === 'draft') await cancelForQuotation(tx, { rfqId, quoteId: q.id, why: 'quotation replaced', actor });
  }
  const version = Number((await tx.query(`SELECT coalesce(max(version), 0) + 1 AS v FROM customer_quote WHERE rfq_id = $1`, [rfqId])).rows[0].v);
  const tenantId = String((await tx.query(`SELECT app_current_tenant() AS t`)).rows[0].t);
  const quoteId = (await tx.query(
    `INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, margin_confirmed_at, below_minimum, valid_until, language, show_routing, terms, status, created_by, exclusions)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $15::jsonb, 'draft', $8, $14) RETURNING id`,
    [rfqId, version, o.id, currency, cost, marginPct, sell, uid, now, below, validUntil, input.language, !!input.showRouting, JSON.stringify(exclusions), terms ? JSON.stringify(terms) : null])).rows[0].id as string;

  const pdf = await makePdf(tx, quoteId, tenantId, version, deps);
  await tx.query(`UPDATE customer_quote SET pdf_key = $2, pdf_sha256 = $3 WHERE id = $1`, [quoteId, pdf.key, pdf.sha]);

  // the draft mail
  const routeLanes = (await tx.query(
    `SELECT l.mode, l.equipment, o.name AS o_name, o.name_ascii AS o_ascii, l.origin_text, d.name AS d_name, d.name_ascii AS d_ascii, l.dest_text FROM rfq_lane l LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode WHERE l.rfq_id = $1 ORDER BY l.seq`, [rfqId])).rows.map((x) => ({ mode: x.mode, equipment: x.equipment, origin: (x.o_name ? plainPlaceName(x.o_name as string) : x.origin_text) as string | null, dest: (x.d_name ? plainPlaceName(x.d_name as string) : x.dest_text) as string | null }));
  // one lane: its origin and destination (as ever). Two lanes: the whole journey, first origin to last destination; the legs are listed under it (what the customer may know: no partner, no cost)
  const route = { origin: routeLanes[0]?.origin, dest: routeLanes[routeLanes.length - 1]?.dest };
  const oLegs = ((o.components?.legs ?? []) as Array<{ transit_days: number | null; routing: 'direct' | 'via_hub' | null }>);
  const legsFor = (l: TemplateLanguage): string => {
    if (routeLanes.length < 2) return '';
    const lines = routeLanes.map((x, i) => {
      const bits = [`${l === 'ar' ? 'المسار' : 'Lane'} ${i + 1}: ${x.origin ?? ''} → ${x.dest ?? ''}`, modeLabel(x.mode, l)];
      const eq = equipmentLine(x.mode, x.equipment ?? {}, l);
      if (eq) bits.push(eq);
      const days = oLegs.length > 1 ? oLegs[i]?.transit_days : null;
      if (days) bits.push(countText(days, 'day', l));
      const rt = input.showRouting ? (oLegs.length > 1 ? oLegs[i]?.routing : i === 0 ? o.routing : null) : null;
      if (rt) bits.push(routingLabel(rt, l));
      return `- ${bits.join(', ')}`;
    });
    return `${l === 'ar' ? 'مراحل الرحلة:' : 'Your shipment in two legs:'}\n${lines.join('\n')}`;
  };
  const me = (await tx.query(`SELECT signature FROM app_user WHERE id = $1`, [uid])).rows[0];
  const company = String((await tx.query(`SELECT name FROM company WHERE id = app_current_tenant()`)).rows[0].name);
  const vars = {
    customer_name: greetingName(r.contact_name, r.customer_name), reference: r.reference, route: `${route.origin ?? ''} → ${route.dest ?? ''}`.trim(), price: moneyText(sell, currency),
    valid_until: dayText(validUntil), signature: String(me?.signature ?? '').trim(), company_name: company,
  };
  // a new version says that it REPLACES the earlier one: the sentence the {{replaces}} placeholder holds (empty for a first quotation)
  const replaced = sentLive ? { version: Number(sentLive.version), day: String((await tx.query(`SELECT to_char(coalesce(sent_at, created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d FROM customer_quote WHERE id = $1`, [sentLive.id])).rows[0].d) } : null;
  const langs: TemplateLanguage[] = input.language === 'both' ? ['en', 'ar'] : [input.language];
  const parts = await Promise.all(langs.map(async (l) => {
    const text = await loadTemplate(tx, 'quotation', l);
    const lines = exclusions.map((e) => `- ${exclusionText(e, l)}`);
    const block = lines.length ? `${l === 'ar' ? 'يرجى الملاحظة:' : 'Please note:'}\n${lines.join('\n')}` : '';
    const legs = legsFor(l);
    const payment = terms ? termsLine(terms, l) : '';
    const replaces = replaced ? replacesLine(l, replaced.version, dayText(replaced.day)) : '';
    // round 5.4 (P3): a validity longer than a year is stated by its date only ("(26685 days)" is noise); the empty brackets the company's wording leaves are taken out
    const validDays = daysBetweenIso(today, validUntil);
    const longValid = validDays > 365;
    const rendered = renderTemplate('quotation', l, { ...vars, replaces, valid_days: longValid ? '' : countText(validDays, 'day', l), exclusions: block, legs, payment_terms: payment }, text);
    const noBrackets = (t: string) => (longValid ? t.replace(/[ \t]*\(\)/g, '') : t);
    const out = { ...rendered, subject: noBrackets(rendered.subject), body: noBrackets(rendered.body) };
    // a wording of the company's own that has no {{exclusions}} still states them: they are appended, never left out
    const has = placeholdersIn(`${(text ?? defaultTemplate('quotation', l)).subject}\n${(text ?? defaultTemplate('quotation', l)).body}`).includes('exclusions');
    const hasLegs = placeholdersIn(`${(text ?? defaultTemplate('quotation', l)).subject}\n${(text ?? defaultTemplate('quotation', l)).body}`).includes('legs');
    // a wording of the company's own with no {{legs}} still lists the legs of a two-lane journey (after the price, before what is not included)
    let bodyText = out.body;
    // a wording of the company's own with no {{replaces}} still says that this version replaces the earlier one (after its first paragraph): never left out
    if (replaces && !placeholdersIn(`${(text ?? defaultTemplate('quotation', l)).subject}\n${(text ?? defaultTemplate('quotation', l)).body}`).includes('replaces')) {
      const paras = bodyText.split('\n\n');
      bodyText = [paras[0], replaces, ...paras.slice(1)].join('\n\n');
    }
    if (legs && !hasLegs) bodyText = `${bodyText}\n\n${legs}`;
    // a wording of the company's own with no {{payment_terms}} still states the terms when they are stated (and says nothing when they are not)
    if (payment && !placeholdersIn(`${(text ?? defaultTemplate('quotation', l)).subject}\n${(text ?? defaultTemplate('quotation', l)).body}`).includes('payment_terms')) bodyText = `${bodyText}\n\n${payment}`;
    return block && !has ? { ...out, body: `${bodyText}\n\n${block}` } : { ...out, body: bodyText };
  }));
  const subject = replaced ? `${parts[0]!.subject} ${revisionSubjectSuffix(langs[0]!, version)}` : parts[0]!.subject;
  const body = parts.map((p) => p.body).join(`\n\n${BOTH_DIVIDER}\n\n`);
  const basis = r.reply_to_requester ? 'requester' : 'customer';
  const addr = addressDraft({ basis, customerEmail: r.contact_email ?? r.customer_email, requesterEmail: r.requested_by_email, commonMailbox: r.common_mailbox, originalMessageId: r.thread_message_id, originalSubject: r.thread_subject, reference: r.reference });
  assertNoPlaceholder('a draft', [subject, body]);   // name shield (decision 28)
  const messageId = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, in_reply_to, references_ids, created_by)
     VALUES (app_current_tenant(), $1, 'quotation', 'draft', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [rfqId, basis, addr.to, addr.cc, subject, body, input.language, addr.inReplyTo, addr.references, actor])).rows[0].id as string;
  await stampFooter(tx, messageId, 'rfq.quotation', await footerOwner(tx, actor, rfqId));   // the sender's own footer, stored beside the words; the PDF is unchanged
  await tx.query(`UPDATE customer_quote SET message_id = $2 WHERE id = $1`, [quoteId, messageId]);
  // a manager's approval, when the rules ask for it (markup by the Owner's policy, credit beyond the allowance): the step is prepared and the Send is blocked until the manager decides
  await ensureApprovals(tx, { quoteId, actor, now });

  const data = { version, option_id: o.id, margin_pct: marginPct, below_minimum: below, language: input.language, valid_until: validUntil, partner_valid_until: o.valid_str ?? null, later_than_partner: laterThanPartner, revised: revising, replaces_version: sentLive ? Number(sentLive.version) : null, ...(policy.enabled ? { terms } : {}) };
  await addTimeline(tx, { rfqId, actor, kind: 'quotation.drafted', data });
  await audit(tx, { actor, action: 'quotation.drafted', entity: 'customer_quote', entityId: quoteId, data: { ...data, cost, sell, currency, note: input.note ?? null } });
  // review log R15 (decision 19: price-bearing, logged only): the suggested markup against the markup the person confirmed
  await recordReview(tx, { kind: 'markup', actor, field: revising ? 'revise' : 'draft', rfqId, ctx: r.customer_id ? { type: 'customer', id: r.customer_id as string } : null, systemAnswer: (await suggestMargin(tx, { rfqId })).pct, personAnswer: marginPct });
  const q = (await tx.query(`${SELECT_VIEW} WHERE q.id = $1`, [quoteId])).rows[0];
  const view = toView(q, policy.enabled);
  if (sentLive) view.replaces = { version: Number(sentLive.version), sentAt: (await tx.query(`SELECT sent_at FROM customer_quote WHERE id = $1`, [sentLive.id])).rows[0].sent_at };
  const creditWarnings = policy.enabled ? await creditLimitWarnings(tx, { rfqId, sell, currency, now }) : [];
  if (policy.enabled) view.warnings = creditWarnings;
  return { quotation: view, messageId, warnings: [], validityNotice, creditWarnings, approval: await approvalState(tx, rfqId, uid) };
}

/** Drafts the quotation (a new version when an older draft stands). Refused while a sent one stands: revise it instead. */
export const draftQuotation = (tx: Tx, actor: string, rfqId: string, input: QuotationInput, deps: QuotationDeps) => makeQuotation(tx, actor, rfqId, input, deps, false);
/** A new version over one that was already SENT (the customer asked for a change): the sent one becomes 'superseded' and a new draft is made. */
export const reviseQuotation = (tx: Tx, actor: string, rfqId: string, input: QuotationInput, deps: QuotationDeps) => makeQuotation(tx, actor, rfqId, input, deps, true);

/** Withdraws a DRAFT quotation: its mail is cancelled too. A sent one is never withdrawn here. */
export async function withdrawQuotation(tx: Tx, actor: string, rfqId: string): Promise<void> {
  const q = (await tx.query(`SELECT id, status, message_id, version FROM customer_quote WHERE rfq_id = $1 AND status IN ('draft', 'sent', 'accepted') ORDER BY version DESC LIMIT 1 FOR UPDATE`, [rfqId])).rows[0];
  if (!q) throw new QuotingError('not_found', 'There is no quotation to withdraw.');
  if (q.status !== 'draft') throw new QuotingError('conflict', 'This quotation was already sent. Only a draft can be withdrawn.');
  await tx.query(`UPDATE customer_quote SET status = 'withdrawn' WHERE id = $1`, [q.id]);
  await cancelForQuotation(tx, { rfqId, quoteId: q.id, why: 'quotation withdrawn', actor });
  if (q.message_id) await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'draft'`, [q.message_id]);
  await addTimeline(tx, { rfqId, actor, kind: 'quotation.withdrawn', data: { version: q.version } });
  await audit(tx, { actor, action: 'quotation.withdrawn', entity: 'customer_quote', entityId: q.id, data: { version: q.version } });
}

/** The PDF of a quotation of this RFQ, from storage; null when it has none. */
export async function quotationPdf(tx: Tx, store: ObjectStore, rfqId: string, version?: number): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const q = (await tx.query(
    `SELECT q.pdf_key, q.version, r.reference FROM customer_quote q JOIN rfq r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id WHERE q.rfq_id = $1 AND q.pdf_key IS NOT NULL ${version ? 'AND q.version = $2' : "AND q.status <> 'withdrawn'"} ORDER BY q.version DESC LIMIT 1`, version ? [rfqId, version] : [rfqId])).rows[0];
  return q ? { bytes: await store.get(q.pdf_key), filename: `Quotation-${q.reference}-v${q.version}.pdf` } : null;
}
