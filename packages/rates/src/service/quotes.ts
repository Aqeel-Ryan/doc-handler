import type { Tx } from '@spot/db';
import { addTimeline, audit, portModeOfLane, samePortCode, volumetricDivisor } from '@spot/kernel';
import { coverageSaid } from '@spot/sourcing/quote';
import { loadRfqContext, loadRfqLanes, type LaneDetail } from '@spot/sourcing/service';
import { breakRow, applicableSurcharges, normEquipment, priceFromSheet, quantityOf, type PriceStep } from '../price.ts';
import type { SheetCargo, SheetLine, SheetMode, SheetSurcharge } from '../types.ts';
import { RatesError } from './errors.ts';

/**
 * A QUOTE FROM A SHEET: for the RFQ's lane (confirmed places, mode, equipment, cargo) the ACTIVE sheets whose lines match, valid today and on the ready date, each priced with the exact arithmetic
 * (pure: ../price.ts) and written as a partner_quote with source 'sheet', no partner, and the sheet's name, version and line number. Nothing is invented: a routing, a coverage, a transit time come
 * from the line or are null; a quantity the RFQ does not give means no quote and the reason is said. Running it again changes nothing that is the same and supersedes what is not.
 */
export interface SheetQuoteWritten { quoteId: string; sheetId: string; sheetName: string; sheetVersion: number; lineNo: number; label: string; currency: string; total: number; changed: boolean }
/** What the sheets gave ONE lane. A lane that matches no sheet line is not priced (`priced` false, `reason` says why): nothing is invented. */
export interface LaneSheetResult {
  laneId: string; seq: number; mode: string; originLocode: string | null; destLocode: string | null; priced: boolean; reason: 'priced' | 'places_not_confirmed' | 'no_sheet' | 'no_matching_line' | 'not_priced' | 'out_of_date';
  quotes: SheetQuoteWritten[]; created: number; unchanged: number; superseded: number; notPriced: SheetQuotesResult['notPriced']; outOfDate: SheetQuotesResult['outOfDate']; problem: 'places_not_confirmed' | null; sheets: number; matched: number;
}
export interface SheetQuotesResult {
  /** One entry per lane of the RFQ, in lane order. The totals below add the lanes up (on a one-lane RFQ they are that lane's). */
  byLane: LaneSheetResult[];
  /** A quote is now current for each of these (new, or the same as before: `changed` says which). */
  quotes: SheetQuoteWritten[];
  created: number; unchanged: number; superseded: number;
  /** Lines that matched the lane but could not be priced for this cargo, and why. */
  notPriced: Array<{ sheetName: string; sheetVersion: number; lineNo: number; code: string; why: string }>;
  /** Active sheets of the lane's mode whose dates do not cover today or the ready date. */
  outOfDate: Array<{ sheetName: string; sheetVersion: number; validFrom: string; validTo: string | null }>;
  /** Why nothing could be looked up at all: a place of the lane is not confirmed. */
  problem: 'places_not_confirmed' | null;
  /** How many active sheets of this mode there are, and how many lines matched the lane (so "nothing matched" can be told from "no sheet"). */
  sheets: number; matched: number;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
function todayIn(now: Date, zone: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); } catch { return iso(now); }
}
const num = (v: unknown) => (v == null ? null : Number(v));
/** JSON with the keys sorted: the database keeps a jsonb value in its own key order, so two equal values are compared by this. */
const canon = (v: unknown): string => JSON.stringify(v ?? null, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const lineOf = (l: Record<string, any>): SheetLine => ({
  id: l.id, lineNo: l.line_no, section: l.section, originLocode: l.origin_locode, destLocode: l.dest_locode, equipmentKey: l.equipment_key, basis: l.basis, amount: Number(l.amount), minCharge: num(l.min_charge),
  breakFrom: num(l.break_kg_from), breakTo: num(l.break_kg_to), transitDays: l.transit_days, label: l.label, carrier: l.carrier, routing: l.routing, viaPort: l.via_port, scope: l.scope, note: l.note,
});
const surchargeOf = (x: Record<string, any>): SheetSurcharge => ({
  id: x.id, lineNo: x.line_no, kind: x.kind, section: x.section, appliesTo: x.applies_to, lineId: x.line_id, label: x.label, amount: Number(x.amount), basis: x.basis, currency: x.currency ? String(x.currency).trim() : null,
  fromCountry: x.from_country ? String(x.from_country).trim() : null, toCountry: x.to_country ? String(x.to_country).trim() : null, originLocode: x.origin_locode, destLocode: x.dest_locode, equipmentKey: x.equipment_key, note: x.note,
});

/** A priced step as the charge line a quote stores. The freight steps are the PARTS of the freight total (shown, never added again); origin and destination lines are the charges the comparison adds. */
export function chargeOf(s: PriceStep): Record<string, unknown> {
  const part = s.section === 'freight';
  return {
    section: s.section, label: s.label || (s.kind === 'rate' ? 'Freight' : 'Charge'), currency: s.currency, amount: s.amount, basis: s.basis === 'percent_of_freight' ? 'flat' : s.basis,
    qty: null, stated_total: s.total, total: s.total, ...(part ? { part: true } : {}),
    sheet: { line_no: s.lineNo, kind: s.kind, unit: s.unit, quantity: s.qty, basis: s.basis, ...(s.breakFromKg != null ? { break_from_kg: s.breakFromKg } : {}), ...(s.noteCode ? { note: s.noteCode, ...(s.noteParams ? { note_params: s.noteParams } : {}) } : {}) },
  };
}

async function priceLane(tx: Tx, rfqId: string, lane: LaneDetail, ctx: Awaited<ReturnType<typeof loadRfqContext>>, o: { actor: string; now: Date; today: string; ready: string | null }): Promise<LaneSheetResult> {
  const { now, today } = o;
  const extra = { ready: o.ready };
  const res = { quotes: [] as SheetQuoteWritten[], created: 0, unchanged: 0, superseded: 0, notPriced: [] as SheetQuotesResult['notPriced'], outOfDate: [] as SheetQuotesResult['outOfDate'], problem: null as 'places_not_confirmed' | null, sheets: 0, matched: 0 };
  const done = (): LaneSheetResult => {
    const priced = res.quotes.length > 0;
    const reason: LaneSheetResult['reason'] = res.problem ? 'places_not_confirmed' : priced ? 'priced' : !res.sheets && !res.outOfDate.length ? 'no_sheet' : res.notPriced.length ? 'not_priced' : !res.matched && res.outOfDate.length ? 'out_of_date' : 'no_matching_line';
    return { laneId: lane.id, seq: lane.seq, mode: lane.mode, originLocode: lane.originLocode, destLocode: lane.destLocode, priced, reason, ...res };
  };
  if (!lane.originLocode || !lane.destLocode) { res.problem = 'places_not_confirmed'; return done(); }

  const pm = portModeOfLane(lane.mode as SheetMode);
  const cc = (await tx.query(`SELECT code, trim(country) AS country FROM ref_unlocode WHERE code = ANY($1)`, [[lane.originLocode, lane.destLocode]])).rows;
  const countryOf = (code: string) => (cc.find((x) => x.code === code)?.country as string | undefined) ?? code.slice(0, 2);
  const oCountry = countryOf(lane.originLocode), dCountry = countryOf(lane.destLocode);
  const eq = lane.equipment;
  const laneKey = lane.mode === 'FCL' ? normEquipment(eq.container_type) : lane.mode === 'FTL' ? normEquipment(eq.truck_type) : null;
  const cargo: SheetCargo = { weightKg: ctx.weightKg == null ? null : Number(ctx.weightKg), volumeCbm: ctx.volumeCbm == null ? null : Number(ctx.volumeCbm), equipment: eq, volumetricDivisor: await volumetricDivisor(tx) };

  const sheets = (await tx.query(
    `SELECT id, name, version, trim(currency) AS currency, to_char(valid_from, 'YYYY-MM-DD') AS valid_from, to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM rate_sheet WHERE status = 'active' AND mode = $1 ORDER BY lower(name)`, [lane.mode])).rows;
  res.sheets = sheets.length;
  const keep = new Set<string>();   // the sheet lines that have a current quote after this run
  const covers = (s: { valid_from: string; valid_to: string | null }, day: string) => s.valid_from <= day && (!s.valid_to || s.valid_to >= day);

  for (const sh of sheets) {
    if (!covers(sh, today) || (extra.ready && !covers(sh, extra.ready))) { res.outOfDate.push({ sheetName: sh.name, sheetVersion: sh.version, validFrom: sh.valid_from, validTo: sh.valid_to }); continue; }
    const rows = (await tx.query(`SELECT * FROM rate_line WHERE sheet_id = $1 AND left(origin_locode, 2) = $2 AND left(dest_locode, 2) = $3 ORDER BY line_no`, [sh.id, oCountry, dCountry])).rows
      .filter((l) => samePortCode(l.origin_locode, lane.originLocode, pm) && samePortCode(l.dest_locode, lane.destLocode, pm))
      // a line that names a size or a truck type applies only when the RFQ names the same: the RFQ's silence is never filled in
      .filter((l) => !l.equipment_key || (laneKey != null && l.equipment_key === laneKey)).map(lineOf);
    const freightLines = rows.filter((l) => l.section === 'freight');
    if (!freightLines.length) continue;
    res.matched += freightLines.length;
    const allSur = (await tx.query(`SELECT * FROM rate_surcharge WHERE sheet_id = $1 ORDER BY line_no`, [sh.id])).rows.map(surchargeOf);
    // a quote is one line, or (air) one lane with its weight breaks
    const groups = new Map<string, SheetLine[]>();
    for (const l of freightLines) {
      const k = lane.mode === 'AIR' ? [l.carrier ?? '', l.label.toLowerCase(), l.equipmentKey ?? ''].join('|') : l.id;
      (groups.get(k) ?? groups.set(k, []).get(k)!).push(l);
    }
    const chargeableKg = lane.mode === 'AIR' ? (() => { const q = quantityOf('per_kg', 'AIR', cargo); return q.ok ? q.q.qty : null; })() : null;
    // the origin and destination lines of the same lane (for air: the break row the weight falls in)
    const extraLines = (() => {
      const ex = rows.filter((l) => l.section !== 'freight');
      if (lane.mode !== 'AIR') return ex;
      const by = new Map<string, SheetLine[]>();
      for (const l of ex) (by.get(`${l.section}|${l.label.toLowerCase()}|${l.carrier ?? ''}`) ?? by.set(`${l.section}|${l.label.toLowerCase()}|${l.carrier ?? ''}`, []).get(`${l.section}|${l.label.toLowerCase()}|${l.carrier ?? ''}`)!).push(l);
      return [...by.values()].map((g) => (chargeableKg != null ? breakRow(g, chargeableKg) : g[0]!)).filter((x): x is SheetLine => !!x);
    })();

    for (const group of groups.values()) {
      const head = group[0]!;
      const price = priceFromSheet({
        mode: lane.mode as SheetMode, currency: sh.currency, line: head, group, extras: extraLines, cargo,
        surcharges: applicableSurcharges(allSur, { mode: lane.mode as SheetMode, lineIds: new Set(group.map((g) => g.id)), originLocode: lane.originLocode, destLocode: lane.destLocode, equipmentKey: head.equipmentKey ?? laneKey, originCountry: oCountry, destCountry: dCountry }),
      });
      if (!price.ok) { res.notPriced.push({ sheetName: sh.name, sheetVersion: sh.version, lineNo: head.lineNo, code: price.code, why: price.why }); continue; }
      // the line the price came from (for air the break row that applied)
      const used = price.steps.find((s) => s.kind === 'rate');
      const line = group.find((g) => g.lineNo === used?.lineNo) ?? head;
      keep.add(line.id);
      const charges = price.steps.map((s) => chargeOf(s));
      const coverage = line.scope ? coverageSaid(line.scope) : null;
      const validUntil = sh.valid_to;
      const label = `Your rate sheet: ${sh.name}`;
      const fields = { currency: sh.currency, unit_amount: price.unitAmount, unit: price.unit, total: price.freight, transit: line.transitDays, valid_until: validUntil, carrier: line.carrier, routing: line.routing, via: line.viaPort, coverage, charges, notes: price.notes.join(' ') || null };
      const cur = (await tx.query(
        `SELECT id, trim(currency) AS currency, unit_amount, unit, total_amount, transit_days, to_char(valid_until, 'YYYY-MM-DD') AS valid_until, carrier, routing, via_port, coverage, charges, notes, sheet_version FROM partner_quote
         WHERE rfq_id = $1 AND lane_id = $2 AND sheet_line_id = $3 AND status IN ('received', 'selected') ORDER BY created_at DESC LIMIT 1`, [rfqId, lane.id, line.id])).rows[0];
      const same = cur && cur.currency === fields.currency && Number(cur.unit_amount) === fields.unit_amount && cur.unit === fields.unit && Number(cur.total_amount) === fields.total && cur.transit_days === fields.transit
        && (cur.valid_until ?? null) === fields.valid_until && (cur.carrier ?? null) === fields.carrier && (cur.routing ?? null) === fields.routing && (cur.via_port ?? null) === fields.via
        && canon(cur.coverage) === canon(fields.coverage) && canon(cur.charges) === canon(fields.charges) && (cur.notes ?? null) === fields.notes;
      if (same) { res.unchanged++; res.quotes.push({ quoteId: cur.id, sheetId: sh.id, sheetName: sh.name, sheetVersion: sh.version, lineNo: line.lineNo, label, currency: fields.currency, total: fields.total, changed: false }); continue; }
      const id = (await tx.query(
        `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, carrier, notes, routing, via_port, coverage, charges, charge_notes, warnings,
            status, source, confidence, entered_by, received_at, sheet_line_id, sheet_id, sheet_name, sheet_version, sheet_line_no, lane_ids)
         VALUES (app_current_tenant(), $1, $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, '[]', '[]', 'received', 'sheet', 'certain', $15, $16, $17, $18, $19, $20, $21, $22) RETURNING id`,
        [rfqId, lane.id, fields.currency, fields.unit_amount, fields.unit, fields.total, fields.transit, fields.valid_until, fields.carrier, fields.notes, fields.routing, fields.via, fields.coverage ? JSON.stringify(fields.coverage) : null,
          JSON.stringify(fields.charges), o.actor, now, line.id, sh.id, sh.name, sh.version, line.lineNo, [lane.id]])).rows[0].id as string;
      if (cur) { await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE id = $1`, [cur.id]); res.superseded++; }
      res.created++;
      res.quotes.push({ quoteId: id, sheetId: sh.id, sheetName: sh.name, sheetVersion: sh.version, lineNo: line.lineNo, label, currency: fields.currency, total: fields.total, changed: true });
    }
  }

  // a sheet quote of this lane that no line produces any more (another weight, a newer version of the sheet, a sheet that ran out) is set aside, never left to compete
  const stale = (await tx.query(`SELECT id, sheet_line_id FROM partner_quote WHERE rfq_id = $1 AND lane_id = $2 AND source = 'sheet' AND status IN ('received', 'selected')`, [rfqId, lane.id])).rows
    .filter((q) => !keep.has(q.sheet_line_id as string)).map((q) => q.id as string);
  if (stale.length) { await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE id = ANY($1)`, [stale]); res.superseded += stale.length; }
  return done();
}

export async function sheetQuotesFor(tx: Tx, rfqId: string, o: { actor: string; now?: Date }): Promise<SheetQuotesResult> {
  const now = o.now ?? new Date();
  const r = (await tx.query(`SELECT stage, status FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r) throw new RatesError('not_found', 'That RFQ could not be found.');
  if (r.status !== 'open') throw new RatesError('conflict', 'This RFQ is not open, so prices are not added to it.');
  if (!['new', 'sourcing', 'compare'].includes(r.stage)) throw new RatesError('conflict', 'This RFQ is past comparing prices, so rate sheets are not used on it.');
  if ((await tx.query(`SELECT 1 FROM customer_quote WHERE rfq_id = $1 AND status IN ('sent', 'accepted') LIMIT 1`, [rfqId])).rowCount) throw new RatesError('conflict', 'A quotation was already sent for this RFQ, so its prices cannot change.');
  const ctx = await loadRfqContext(tx, rfqId);
  const lanes = await loadRfqLanes(tx, rfqId);
  const extra = (await tx.query(`SELECT to_char(ready_date, 'YYYY-MM-DD') AS ready FROM rfq WHERE id = $1`, [rfqId])).rows[0]!;
  const zone = (await tx.query(`SELECT timezone FROM company_setting`)).rows[0]?.timezone ?? 'UTC';
  const today = todayIn(now, zone);
  const res: SheetQuotesResult = { byLane: [], quotes: [], created: 0, unchanged: 0, superseded: 0, notPriced: [], outOfDate: [], problem: null, sheets: 0, matched: 0 };
  // EACH lane is priced on its own against the sheets: a lane that matches no sheet line is simply not priced, and is reported as such
  for (const lane of lanes) {
    const r1 = await priceLane(tx, rfqId, lane, ctx, { actor: o.actor, now, today, ready: extra.ready as string | null });
    res.byLane.push(r1);
    res.quotes.push(...r1.quotes); res.created += r1.created; res.unchanged += r1.unchanged; res.superseded += r1.superseded;
    res.notPriced.push(...r1.notPriced); res.outOfDate.push(...r1.outOfDate); res.sheets = Math.max(res.sheets, r1.sheets); res.matched += r1.matched; res.problem = res.problem ?? r1.problem;
  }

  if (res.created || res.superseded) {
    if (r.stage === 'new') await tx.query(`UPDATE rfq SET stage = 'sourcing', sourcing_started_at = coalesce(sourcing_started_at, $2), updated_at = now() WHERE id = $1`, [rfqId, now]);
    const data = { created: res.created, unchanged: res.unchanged, superseded: res.superseded, sheets: [...new Set(res.quotes.map((q) => `${q.sheetName} v${q.sheetVersion}`))] };
    await addTimeline(tx, { rfqId, actor: o.actor, kind: 'quote.sheet', data });
    await audit(tx, { actor: o.actor, action: 'quote.sheet', entity: 'rfq', entityId: rfqId, data });
  }
  return res;
}
