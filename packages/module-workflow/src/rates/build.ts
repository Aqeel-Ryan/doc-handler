import type { Tx } from '@marsa/db';
import { audit, samePortCode } from '@marsa/kernel';
import { addEvent, type Actor, type JobRow } from '../jobs.ts';
import { revenueTons, type QuoteCharge } from '../sales/quote-charges.ts';
import { neededComponents } from '../sales/quote-charges.ts';
import { convert } from '../sales/quotes.ts';
import { fxRates } from '../sales/sourcing.ts';
import { round2 } from '../sales/text.ts';
import { normContainer, portKey, splitPort, type Mode } from './import.ts';
import { airFreight, chargeableWeight, DEFAULT_VOLUMETRIC_DIVISOR, parsePieces, roadFreight, surchargeTotal, type AirFreight, type Chargeable, type Piece, type RoadBasis, type WeightBreak } from './air-road.ts';
import { loadPortResolver } from './ports.ts';

/**
 * A quote built ONLY from the company's imported rate sheets. For a job (mode, lane, container type and count, volume and weight, Incoterm, ready date) it finds the
 * valid lines, adds the sheet's surcharges that apply, and says what the Incoterm makes ours to pay. Every number carries the sheet and the line it came from; a rate that
 * is missing is reported ("no rate for this lane"), never filled in. There are no live multi-carrier rates here and none are claimed: the sheets are what a person imported.
 *   - the all-in freight (base rate plus freight-section surcharges, in the rate's currency) becomes the quote's freight total;
 *   - origin, destination and other surcharges become charge lines, compared by the Incoterm exactly as a partner's emailed charges are;
 *   - an exchange rate that is missing for a surcharge in another currency blocks that option (it is reported), because a total built without it would be too low.
 */
export interface BuildLine { section: 'origin' | 'freight' | 'destination' | 'other'; label: string; basis: string; qty: number; amount: number; currency: string; total: number; source: { sheet: string; label: string; line: number; kind: 'rate' | 'surcharge' } }
/** The air working kept with a quote: the pieces it was worked from, the weights, the company's rounding and the break comparison. Nothing here is a rate; the numbers are the job's and the sheet's. */
export interface AirBreakdown {
  pieces: Piece[]; pieceCount: number; volumeSource: Chargeable['volumeSource']; volumeCm3: number | null; divisor: number;
  actualKg: number; weightSource: Chargeable['weightSource']; volumetricKg: number | null; governing: 'actual' | 'volumetric'; governingKg: number;
  roundUpTo: number | null; roundedUp: boolean; chargeableKg: number;
  compareHigherBreak: boolean; breakFromKg: number; ratePerKg: number; plain: AirFreight['plain']; higherBreakUsed: AirFreight['higherBreakUsed']; minimumApplied: boolean;
}
export interface BuildOption {
  sheetId: string; sheetName: string; sheetLabel: string; partnerId: string; partnerName: string; lineId: string; carrier: string | null; /** from the sheet line only */ routing: 'direct' | 'via_hub' | null; viaPort: string | null; mode: Mode; containerType: string | null;
  currency: string; lines: BuildLine[]; air?: AirBreakdown; freightAllIn: number; validUntil: string | null; transitDays: number | null; warnings: string[]; incoterm: { needs: string[]; rule: string };
}
export interface BuildSkip { sheetName: string; sheetLabel: string; reason: string }
export interface PortQuestion { field: 'origin' | 'destination'; raw: string; suggestions: Array<{ code: string; country: string; name: string; score: number }> }
export interface BuildResult { options: BuildOption[]; skipped: BuildSkip[]; notes: string[]; ports: PortQuestion[] }

type JobForBuild = Pick<JobRow, 'id' | 'mode' | 'origin_port' | 'destination_port' | 'origin_country' | 'destination_country' | 'container_type' | 'container_count' | 'volume_cbm' | 'weight_kg' | 'incoterm' | 'ready_date'> & { pallet_count?: number | null; pieces?: unknown };
/** A DATE column arrives as a Date at LOCAL midnight; read its local parts, never toISOString (that shifts the day in zones ahead of UTC). */
const day = (v: unknown) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : v ? String(v).slice(0, 10) : null);
const keyMatch = (jobKey: string, lineKey: string) => !!jobKey && !!lineKey && (jobKey === lineKey || (Math.min(jobKey.length, lineKey.length) >= 4 && (` ${jobKey} `.includes(` ${lineKey} `) || ` ${lineKey} `.includes(` ${jobKey} `))));
const within = (from: string | null, to: string | null, today: string) => (!from || from <= today) && (!to || to >= today);

export async function buildFromSheets(tx: Tx, job: JobForBuild, now: Date): Promise<BuildResult> {
  const today = now.toISOString().slice(0, 10);
  const out: BuildResult = { options: [], skipped: [], notes: [], ports: [] };
  const mode = job.mode;
  if (!mode) { out.notes.push('The job has no mode (FCL, LCL, AIR, FTL or LTL) yet.'); return out; }
  if (!job.origin_port || !job.destination_port) { out.notes.push('The job needs an origin and a destination port.'); return out; }
  const o = splitPort(job.origin_port), d = splitPort(job.destination_port);
  const oKey = portKey(o.port), dKey = portKey(d.port);
  // Ports are matched by UN/LOCODE only. A job port MARSA is not sure of is a question for a person (who then confirms an alias), never a guess.
  const ports = await loadPortResolver(tx);
  const pm = mode === 'AIR' ? 'air' : 'sea';
  const jo = ports.resolve(job.origin_port, job.origin_country, pm), jd = ports.resolve(job.destination_port, job.destination_country, pm);
  if (jo.status === 'uncertain') out.ports.push({ field: 'origin', raw: jo.raw, suggestions: jo.suggestions });
  if (jd.status === 'uncertain') out.ports.push({ field: 'destination', raw: jd.raw, suggestions: jd.suggestions });
  if (out.ports.length || jo.status !== 'known' || jd.status !== 'known') { out.notes.push(`Confirm which port ${out.ports.map((p) => `“${p.raw}”`).join(' and ')} ${out.ports.length === 1 ? 'is' : 'are'} before rates are looked up. MARSA does not guess a port.`); return out; }
  const oCode = jo.code, dCode = jd.code;
  const codeOf = (code: string | null, raw: string | null) => code ?? (raw ? (() => { const r = ports.resolve(raw, null, pm); return r.status === 'known' ? r.code : null; })() : null);
  const oCountry = (job.origin_country ?? o.country)?.toUpperCase() ?? null, dCountry = (job.destination_country ?? d.country)?.toUpperCase() ?? null;
  const jobCt = normContainer(job.container_type);
  const lines = (await tx.query(
    `SELECT l.*, s.id AS sheet_id, s.name AS sheet_name, s.label AS sheet_label, s.partner_id, s.valid_from AS sheet_from, s.valid_to AS sheet_to, s.currency AS sheet_currency, p.name AS partner_name
     FROM rate_line l JOIN rate_sheet s ON s.id = l.sheet_id AND s.status = 'active' JOIN freight_partner p ON p.id = s.partner_id AND p.active WHERE l.mode = $1`, [mode])).rows;
  const same = (a: string | null, b: string | null) => samePortCode(a, b, pm);
  const matching = lines.filter((l) => same(codeOf(l.origin_code, l.origin_port), oCode) && same(codeOf(l.destination_code, l.destination_port), dCode));
  void oCountry; void dCountry; void keyMatch;
  if (!matching.length) { out.notes.push(`No rate for ${o.port} (${oCode}) to ${d.port} (${dCode}) (${mode}) in any imported rate sheet.`); return out; }
  void oKey; void dKey;
  const rates = await fxRates(tx);
  // The company's air settings (migration 0095): the volumetric divisor, the rounding step (default 0.5 kg, 0 = off) and whether a cheaper higher break is used (default on).
  const st = (await tx.query(`SELECT volumetric_divisor AS d, air_round_up_kg AS r, air_compare_next_break AS c FROM company_setting`)).rows[0];
  const divisor = Number(st?.d ?? DEFAULT_VOLUMETRIC_DIVISOR);
  const roundUpTo = st?.r == null ? 0.5 : Number(st.r);
  const compareHigherBreak = st?.c == null ? true : !!st.c;
  const pieces = parsePieces(job.pieces);
  const count = mode === 'FCL' || mode === 'FTL' ? job.container_count ?? 1 : 1;
  const crosses = oCode.slice(0, 2) !== dCode.slice(0, 2);
  const air = mode === 'AIR' ? chargeableWeight({ actualKg: job.weight_kg == null ? null : Number(job.weight_kg), volumeCbm: job.volume_cbm == null ? null : Number(job.volume_cbm), pieces, divisor, roundUpTo }) : null;
  const rt = revenueTons({ volume_cbm: job.volume_cbm == null ? null : Number(job.volume_cbm), weight_kg: job.weight_kg == null ? null : Number(job.weight_kg) });
  const { needs, rule } = neededComponents(job.incoterm);

  // one option per sheet and carrier: the line that fits the container type best and is valid today
  const groups = new Map<string, typeof matching>();
  // A part-load truck can be priced per kg, per pallet or per CBM by the same haulier on the same lane: each basis is its own option, so Sales sees both and chooses.
  const gkey = (l: (typeof matching)[number]) => `${l.sheet_id}|${l.carrier ?? ''}|${mode === 'LTL' ? l.basis ?? '' : ''}`;
  for (const l of matching) (groups.get(gkey(l)) ?? groups.set(gkey(l), []).get(gkey(l))!).push(l);
  for (const group of groups.values()) {
    const head = group[0]!;
    const meta = { sheetName: head.sheet_name as string, sheetLabel: head.sheet_label as string };
    const valid = group.filter((l) => within(day(l.valid_from) ?? day(l.sheet_from), day(l.valid_to) ?? day(l.sheet_to), today));
    if (!valid.length) { out.skipped.push({ ...meta, reason: `Every matching rate has expired or not started (${group.map((l) => `${day(l.valid_from) ?? day(l.sheet_from) ?? '…'} to ${day(l.valid_to) ?? day(l.sheet_to) ?? '…'}`).join('; ')}).` }); continue; }
    let pool = valid;
    if (mode === 'AIR' && !air) { out.skipped.push({ ...meta, reason: 'The job has neither a weight nor a volume: air freight is charged on the chargeable weight, which is not guessed.' }); continue; }
    if (mode === 'FCL' || mode === 'FTL') {
      if (jobCt) { pool = valid.filter((l) => !l.container_type || l.container_type === jobCt); if (!pool.length) { out.skipped.push({ ...meta, reason: `No ${jobCt} ${mode === 'FTL' ? 'truck ' : ''}rate on this lane (it has ${[...new Set(valid.map((l) => l.container_type))].join(', ')}).` }); continue; } }
      else if (valid.every((l) => l.container_type)) { out.skipped.push({ ...meta, reason: `The job has no ${mode === 'FTL' ? 'truck' : 'container'} type, and this sheet prices by ${mode === 'FTL' ? 'truck' : 'container'} type (${[...new Set(valid.map((l) => l.container_type))].join(', ')}).` }); continue; }
    }
    const line = [...pool].sort((a, b) => (b.container_type === jobCt ? 1 : 0) - (a.container_type === jobCt ? 1 : 0) || String(day(b.valid_from) ?? '').localeCompare(String(day(a.valid_from) ?? '')))[0]!;
    const cur = line.currency.trim() as string;
    const warnings: string[] = [];
    if ((mode === 'FCL' || mode === 'FTL') && job.container_count == null) warnings.push(mode === 'FCL' ? 'The job has no container count: priced for 1 container.' : 'The job has no truck count: priced for 1 truck.');
    if (mode === 'LCL' && job.volume_cbm == null && job.weight_kg == null) warnings.push('The job has no volume or weight: priced on 1 revenue ton.');
    const to = day(line.valid_to) ?? day(line.sheet_to);
    if (job.ready_date && to && to < day(job.ready_date)!) warnings.push(`This rate is valid until ${to}, before the ready date ${day(job.ready_date)}: confirm it still applies.`);
    const src = (kind: 'rate' | 'surcharge', n: number) => ({ sheet: meta.sheetName, label: meta.sheetLabel, line: n, kind });
    let airDetail: AirBreakdown | undefined;
    let base: number, freightLabel = 'Ocean freight', freightBasis: string = mode === 'FCL' ? 'per_container' : 'per_cbm', freightQty: number = mode === 'FCL' ? count : rt, freightRate = Number(line.amount);
    // The kg a per-kg surcharge is charged on: the chargeable weight for air, the actual weight for road.
    let kgBasis: number | null = job.weight_kg == null ? null : Number(job.weight_kg);
    if (mode === 'FCL') base = Number(line.amount) * count;
    else if (mode === 'LCL') {
      base = Math.max(Number(line.minimum ?? 0), Number(line.amount) * rt);
      if (line.minimum && Number(line.amount) * rt < Number(line.minimum)) warnings.push(`The sheet's minimum charge (${line.minimum} ${cur}) applies.`);
    } else if (mode === 'AIR') {
      const breaks = (line.breaks ?? []) as WeightBreak[];
      if (!breaks.length) { out.skipped.push({ ...meta, reason: 'This air rate has no weight breaks.' }); continue; }
      const f = airFreight({ breaks, chargeableKg: air!.chargeableKg, minimum: line.minimum == null ? null : Number(line.minimum), considerHigherBreak: compareHigherBreak });
      base = f.charge; freightLabel = 'Air freight'; freightBasis = 'per_kg'; freightQty = f.chargedKg; freightRate = f.ratePerKg; kgBasis = air!.chargeableKg;
      airDetail = {
        pieces, pieceCount: air!.pieceCount, volumeSource: air!.volumeSource, volumeCm3: air!.volumeCm3, divisor: air!.divisor, actualKg: air!.actualKg, weightSource: air!.weightSource, volumetricKg: air!.volumetricKg,
        governing: air!.basis, governingKg: air!.governingKg, roundUpTo: air!.roundUpTo, roundedUp: air!.roundedUp, chargeableKg: air!.chargeableKg,
        compareHigherBreak, breakFromKg: f.breakFromKg, ratePerKg: f.ratePerKg, plain: f.plain, higherBreakUsed: f.higherBreakUsed, minimumApplied: f.minimumApplied,
      };
      warnings.push(...airWarnings(airDetail, job.volume_cbm == null ? null : Number(job.volume_cbm)), ...f.notes);
    } else {
      const basis = (line.basis ?? (mode === 'FTL' ? 'per_truck' : null)) as RoadBasis | null;
      if (!basis) { out.skipped.push({ ...meta, reason: 'This part-load rate does not say whether it is per kg, per pallet or per CBM.' }); continue; }
      let f;
      try { f = roadFreight({ basis, rate: Number(line.amount), trucks: job.container_count, weightKg: job.weight_kg == null ? null : Number(job.weight_kg), pallets: job.pallet_count ?? null, volumeCbm: job.volume_cbm == null ? null : Number(job.volume_cbm), minimum: line.minimum == null ? null : Number(line.minimum) }); }
      catch (e) { out.skipped.push({ ...meta, reason: (e as Error).message }); continue; }
      base = f.charge; freightLabel = mode === 'FTL' ? `Road freight (full truck${line.container_type ? `, ${line.container_type}` : ''})` : `Road freight (part load, ${basis.replace('per_', 'per ')})`; freightBasis = basis; freightQty = f.qty; warnings.push(...f.notes);
    }
    const bl: BuildLine[] = [{ section: 'freight', label: freightLabel, basis: freightBasis, qty: freightQty, amount: freightRate, currency: cur, total: round2(base), source: src('rate', line.source_line) }];
    const sur = (await tx.query(`SELECT * FROM rate_surcharge WHERE sheet_id = $1`, [head.sheet_id])).rows.filter((c) =>
      within(day(c.valid_from), day(c.valid_to), today) && (!c.mode || c.mode === mode) && (c.applies !== 'cross_border' || crosses) && (!c.origin_key || codeOf(c.origin_code, c.origin_key) === oCode) && (!c.destination_key || codeOf(c.destination_code, c.destination_key) === dCode) && (!c.container_type || c.container_type === (jobCt ?? line.container_type)) && (!c.via_code || c.via_code === line.via_code));
    let blocked: string | null = null;
    for (const c of sur) {
      const amt = Number(c.amount);
      const isPct = c.basis === 'percent_of_freight';
      const ccy = isPct ? cur : String(c.currency).trim();
      let qty: number, total: number;
      if (['per_kg', 'per_pallet', 'per_truck', 'per_cbm'].includes(c.basis) && (mode === 'AIR' || mode === 'FTL' || mode === 'LTL')) {
        const t = surchargeTotal({ basis: c.basis, amount: amt, qtyKg: kgBasis, pallets: job.pallet_count ?? null, trucks: job.container_count, volumeCbm: job.volume_cbm == null ? null : Number(job.volume_cbm), freight: base });
        if (!t) { warnings.push(`“${c.name}” is charged ${c.basis.replace('per_', 'per ')} and the job has no ${c.basis === 'per_kg' ? 'weight' : c.basis === 'per_pallet' ? 'pallet count' : 'volume'}: left out, so the quote is incomplete, not cheaper.`); continue; }
        qty = t.qty; total = t.total;
      } else {
        qty = c.basis === 'per_container' ? count : c.basis === 'per_cbm' ? rt : 1;
        total = round2(isPct ? base * amt / 100 : amt * qty);
      }
      bl.push({ section: c.section, label: c.name, basis: c.basis, qty: isPct ? 1 : qty, amount: isPct ? round2(base * amt / 100) : amt, currency: ccy, total, source: src('surcharge', c.source_line) });
      if (c.section === 'freight' && ccy !== cur && convert(total, ccy, cur, rates) == null) blocked = `No exchange rate from ${ccy} to ${cur} for “${c.name}”: the total would be too low.`;
    }
    if (blocked) { out.skipped.push({ ...meta, reason: blocked }); continue; }
    // all-in freight, in the rate's currency: the base rate and the freight-section surcharges
    let allIn = 0;
    for (const l of bl.filter((x) => x.section === 'freight')) allIn += l.currency === cur ? l.total : convert(l.total, l.currency, cur, rates)!;
    const sections = new Set(bl.map((x) => x.section));
    for (const n of needs) if (n !== 'freight' && !sections.has(n)) warnings.push(`The Incoterm (${rule}) makes ${n} charges ours to pay, and this sheet has none for them: the quote is incomplete, not cheaper.`);
    out.options.push({ ...meta, sheetId: head.sheet_id, partnerId: head.partner_id, partnerName: head.partner_name, lineId: line.id, carrier: line.carrier, routing: line.routing ?? null, viaPort: line.via_port ?? null, mode, containerType: line.container_type, currency: cur, lines: bl, ...(airDetail ? { air: airDetail } : {}), freightAllIn: round2(allIn), validUntil: [to, ...sur.map((c) => day(c.valid_to))].filter((v): v is string => !!v).sort()[0] ?? null, transitDays: line.transit_days, warnings, incoterm: { needs, rule } });
  }
  return out;
}

/** The working in words, in the order a person checks it: the pieces, the two weights, which governs, the rounding, the break. Used on the quote's warnings and its PDF. */
export function airWarnings(a: AirBreakdown, jobVolumeCbm: number | null): string[] {
  const out: string[] = [];
  const kg = (n: number) => `${Math.round(n * 1000) / 1000} kg`;
  if (a.volumeSource === 'pieces') out.push(`Volume from ${a.pieceCount} piece${a.pieceCount === 1 ? '' : 's'}: ${a.pieces.map((p) => `${p.qty} x ${p.length_cm} x ${p.width_cm} x ${p.height_cm} cm`).join('; ')} = ${Math.round((a.volumeCm3 ?? 0) / 10_000) / 100} CBM.`);
  out.push(`Chargeable weight ${kg(a.chargeableKg)}: ${a.governing === 'volumetric'
    ? `volumetric ${kg(a.volumetricKg ?? a.governingKg)} (${a.volumeSource === 'pieces' ? 'the pieces' : `${jobVolumeCbm} CBM`} at a divisor of ${a.divisor}) is above the actual ${a.actualKg ? kg(a.actualKg) : 'weight'}`
    : `actual ${kg(a.actualKg)} is above the volumetric ${a.volumetricKg === null ? 'weight' : kg(a.volumetricKg)}`}.`);
  if (a.roundUpTo) out.push(a.roundedUp ? `Rounded up to the next ${a.roundUpTo} kg: ${kg(a.governingKg)} becomes ${kg(a.chargeableKg)} (the company's setting).` : `Rounding to ${a.roundUpTo} kg (the company's setting) did not change ${kg(a.governingKg)}.`);
  else out.push('Chargeable weight is not rounded (the company turned rounding off).');
  out.push(`The ${a.plain.breakFromKg} kg break applies at ${a.plain.ratePerKg} per kg = ${a.plain.charge}.`);
  if (a.compareHigherBreak && !a.higherBreakUsed) out.push('A higher break was compared and none costs less.');
  if (!a.compareHigherBreak) out.push('Higher breaks were not compared (the company turned the comparison off).');
  return out;
}

/** Turns each option into a partner quote on the job (so the existing comparison, choice and customer quotation work as they do for emailed quotes). A rebuild makes the older sheet-built quote stale. */
export async function buildQuotesFromSheets(tx: Tx, actor: Actor, job: JobRow, now: Date): Promise<BuildResult & { created: number }> {
  const r = await buildFromSheets(tx, job, now);
  let created = 0;
  for (const o of r.options) {
    await tx.query(`UPDATE partner_quote SET status = 'stale', stale_reason = 'Rebuilt from the rate sheet' WHERE job_id = $1 AND partner_id = $2 AND rate_line_id IS NOT NULL AND status IN ('received', 'selected') AND purpose = 'freight'`, [job.id, o.partnerId]);
    const charges: QuoteCharge[] = o.lines.filter((l) => l.section !== 'freight').map((l) => ({ section: l.section, label: l.label, currency: l.currency, amount: l.amount, basis: (l.basis === 'percent_of_freight' ? 'flat' : l.basis) as QuoteCharge['basis'], qty: null, stated_total: l.total, total: l.total }));
    const allInLines: QuoteCharge = { section: 'freight', label: 'All-in freight (sheet rate + freight surcharges)', currency: o.currency, amount: o.freightAllIn, basis: 'flat', qty: null, stated_total: o.freightAllIn, total: o.freightAllIn, all_in: true };
    const notes = `From rate sheet “${o.sheetName}” (${o.sheetLabel}), line ${o.lines[0]!.source.line}. ${o.lines.map((l) => `${l.label} ${l.total} ${l.currency}`).join(' + ')}.`;
    await tx.query(
      `INSERT INTO partner_quote (tenant_id, job_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, carrier, notes, status, confidence, purpose, charges, warnings, charge_notes, rate_line_id, build, routing, via_port)
       VALUES (app_current_tenant(), $1, $2, $3, $4, 'lump_sum', $4, $5, $6, $7, $8, 'received', 'certain', 'freight', $9, $10, '[]', $11, $12, $13, $14)`,
      [job.id, o.partnerId, o.currency, o.freightAllIn, o.transitDays, o.validUntil, o.carrier, notes, JSON.stringify([allInLines, ...charges]), JSON.stringify(o.warnings), o.lineId, JSON.stringify({ lines: o.lines, ...(o.air ? { air: o.air } : {}), incoterm: o.incoterm, sheet: { id: o.sheetId, name: o.sheetName, label: o.sheetLabel } }), o.routing, o.viaPort]);
    created++;
  }
  if (created) {
    await addEvent(tx, job.id, { department: 'sales', kind: 'quote.sheet_built', actor: actor.label, summary: `${created} quote${created === 1 ? '' : 's'} built from your imported rate sheets (${r.options.map((o) => `${o.partnerName}: ${o.freightAllIn} ${o.currency}`).join('; ')}).` });
    await audit(tx, { actor: actor.label, action: 'quote.sheet_built', entity: 'job', entityId: job.id, data: { options: created, skipped: r.skipped.length } });
  }
  return { ...r, created };
}
