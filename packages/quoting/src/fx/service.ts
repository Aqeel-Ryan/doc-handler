import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { QuotingError } from '../errors.ts';
import { todayIn } from './dates.ts';
import { ageDays, convertWithSources, isStale, usedRate, type Converted, type RateBook } from './convert.ts';

/**
 * The company's exchange rates: entered by a person, each with the day it is FOR (as_of), who entered it and when. Nothing is fetched. History is kept: a rate is never changed;
 * a correction is a new row for the same day with a later entered_at, and the latest entered_at wins. Run inside the company's transaction (RLS keeps one company from another's rates).
 */
export interface RateView {
  id: string; base: string; quote: string; rate: number; asOf: string; enteredBy: string | null; enteredById: string | null; enteredAt: string; note: string | null;
  ageDays: number; stale: boolean;
  /** History only: a later entry for the same day replaced this one. */
  replaced?: boolean;
}
export interface RateList { today: string; maxAgeDays: number; latest: RateView[]; history: RateView[]; currencies: Array<{ code: string; name: string }> }

export const MAX_RATE = 1e6;

async function settings(tx: Tx, now: Date): Promise<{ today: string; maxAgeDays: number }> {
  const s = (await tx.query(`SELECT timezone, fx_max_age_days FROM company_setting`)).rows[0];
  return { today: todayIn(now, s?.timezone ?? 'UTC'), maxAgeDays: Number(s?.fx_max_age_days ?? 7) };
}

const SELECT = `SELECT f.id, trim(f.base) AS base, trim(f.quote) AS quote, f.rate, to_char(f.as_of, 'YYYY-MM-DD') AS as_of, f.entered_by, u.display_name AS entered_name, f.entered_at, f.source_note,
                   EXISTS (SELECT 1 FROM fx_rate g WHERE g.tenant_id = f.tenant_id AND g.base = f.base AND g.quote = f.quote AND g.as_of = f.as_of AND g.entered_at > f.entered_at) AS replaced
                 FROM fx_rate f LEFT JOIN app_user u ON u.id = f.entered_by AND u.tenant_id = f.tenant_id`;

function view(r: Record<string, any>, today: string, max: number): RateView {
  const age = ageDays(r.as_of, today);
  return { id: r.id, base: r.base, quote: r.quote, rate: Number(r.rate), asOf: r.as_of, enteredBy: r.entered_name ?? null, enteredById: r.entered_by ?? null, enteredAt: new Date(r.entered_at).toISOString(), note: r.source_note ?? null, ageDays: age, stale: isStale(age, max), replaced: !!r.replaced };
}

/** The newest rate of each pair (by day, then by entry time) as of today, with history. */
export async function listRates(tx: Tx, o: { now?: Date } = {}): Promise<RateList> {
  const { today, maxAgeDays } = await settings(tx, o.now ?? new Date());
  const rows = (await tx.query(`${SELECT} WHERE f.as_of <= $1::date ORDER BY f.base, f.quote, f.as_of DESC, f.entered_at DESC LIMIT 1000`, [today])).rows.map((r) => view(r, today, maxAgeDays));
  const seen = new Set<string>();
  const latest = rows.filter((r) => { const k = `${r.base}>${r.quote}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const currencies = (await tx.query(`SELECT trim(code) AS code, name FROM ref_currency ORDER BY code`)).rows.map((r) => ({ code: r.code as string, name: r.name as string }));
  return { today, maxAgeDays, latest, history: rows, currencies };
}

/** The rate book compare uses: the newest rate of each pair in force on `today` (as_of on or before it), each marked stale against the company's limit. */
export async function loadRateBook(tx: Tx, today: string, maxAgeDays: number): Promise<RateBook> {
  const rows = (await tx.query(
    `SELECT DISTINCT ON (f.base, f.quote) trim(f.base) AS base, trim(f.quote) AS quote, f.rate, to_char(f.as_of, 'YYYY-MM-DD') AS as_of, u.display_name AS entered_name
       FROM fx_rate f LEFT JOIN app_user u ON u.id = f.entered_by AND u.tenant_id = f.tenant_id
      WHERE f.as_of <= $1::date ORDER BY f.base, f.quote, f.as_of DESC, f.entered_at DESC`, [today])).rows;
  return new Map(rows.map((r) => [`${r.base}>${r.quote}`, usedRate({ base: r.base, quote: r.quote, rate: Number(r.rate), asOf: r.as_of, enteredBy: r.entered_name ?? null }, today, maxAgeDays)]));
}

/** The book as of the company's today, with the company's limit. */
export async function companyRateBook(tx: Tx, o: { now?: Date } = {}): Promise<{ book: RateBook; today: string; maxAgeDays: number }> {
  const { today, maxAgeDays } = await settings(tx, o.now ?? new Date());
  return { book: await loadRateBook(tx, today, maxAgeDays), today, maxAgeDays };
}

/** The rate from one currency to another on a day: direct, else inverse (1/rate). Null when there is none (no rate through USD here: use convertWithSources for an amount). */
export async function rateFor(tx: Tx, from: string, to: string, onDate: string, o: { now?: Date } = {}): Promise<{ rate: number; as_of: string; stale: boolean } | null> {
  if (from === to) return { rate: 1, as_of: onDate, stale: false };
  const { maxAgeDays } = await settings(tx, o.now ?? new Date());
  const book = await loadRateBook(tx, onDate, maxAgeDays);
  const c = convertWithSources(1, from, to, book);
  if (!c || !c.usedRates.length) return null;
  const oldest = c.usedRates.reduce((a, b) => (b.as_of < a.as_of ? b : a));
  return { rate: c.amount, as_of: oldest.as_of, stale: c.usedRates.some((r) => r.stale) };
}

/** Convert an amount with the company's rates and say which rows it used. Null: no rate. */
export async function convertCompany(tx: Tx, amount: number, from: string, to: string, o: { now?: Date } = {}): Promise<Converted | null> {
  const { book } = await companyRateBook(tx, o);
  return convertWithSources(amount, from, to, book);
}

export interface EnterRateInput { base: string; quote: string; rate: number; asOf: string; note?: string | null }

/** Enters a rate: a new row (never an update). The person who enters it and the time are kept; a correction for the same day is simply a later entry. */
export async function enterRate(tx: Tx, actor: string, input: EnterRateInput, o: { now?: Date } = {}): Promise<RateView> {
  const m = /^user:([0-9a-f-]{36})$/i.exec(actor);
  if (!m) throw new QuotingError('invalid', 'A person has to enter an exchange rate: this cannot be done by the system.');
  const base = String(input.base ?? '').trim().toUpperCase(), quote = String(input.quote ?? '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote)) throw new QuotingError('invalid', 'A currency is a 3-letter code such as USD or QAR.');
  if (base === quote) throw new QuotingError('invalid', 'Choose two different currencies.');
  const known = (await tx.query(`SELECT trim(code) AS code FROM ref_currency WHERE code = ANY($1)`, [[base, quote]])).rows.map((r) => r.code as string);
  for (const c of [base, quote]) if (!known.includes(c)) throw new QuotingError('invalid', 'That currency is not one Spot knows.', { currency: c });
  const rate = input.rate;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) throw new QuotingError('invalid', 'The rate must be a number more than zero.');
  if (rate > MAX_RATE) throw new QuotingError('invalid', 'That rate is not sane (more than 1,000,000): check it.');
  const rounded = Math.round(rate * 1e8) / 1e8;
  if (rounded <= 0) throw new QuotingError('invalid', 'The rate is too small to keep: it rounds to zero at 8 decimals.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.asOf)) || Number.isNaN(Date.parse(`${input.asOf}T00:00:00Z`)) || new Date(`${input.asOf}T00:00:00Z`).toISOString().slice(0, 10) !== input.asOf) throw new QuotingError('invalid', 'Give the day the rate is for, as a date.');
  const { today, maxAgeDays } = await settings(tx, o.now ?? new Date());
  if (input.asOf > today) throw new QuotingError('invalid', 'The day the rate is for cannot be in the future.');
  const note = input.note == null ? null : String(input.note).trim();
  if (note && note.length > 200) throw new QuotingError('invalid', 'The note is too long (200 characters at most).');
  const id = (await tx.query(
    `INSERT INTO fx_rate (tenant_id, base, quote, rate, as_of, entered_by, entered_at, source_note) VALUES (app_current_tenant(), $1, $2, $3, $4::date, $5, coalesce($6::timestamptz, clock_timestamp()), $7) RETURNING id`,
    [base, quote, rounded, input.asOf, m[1], o.now ? o.now.toISOString() : null, note || null])).rows[0].id as string;
  await audit(tx, { actor, action: 'fx.entered', entity: 'fx_rate', entityId: id, data: { base, quote, rate: rounded, as_of: input.asOf, note: note || null } });
  const r = (await tx.query(`${SELECT} WHERE f.id = $1`, [id])).rows[0];
  return view(r, today, maxAgeDays);
}
