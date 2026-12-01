import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { dischargePortOf, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { revenueTons } from './quote-charges.ts';
import { round2 } from './text.ts';

/**
 * The company's own destination charges. A freight partner at the origin seldom quotes what it costs to receive the cargo at Hamad or Doha (THC,
 * delivery order, handling), yet under FOB/FCA that is ours to pay, so a quote without it is incomplete. This is where those charges live: per port,
 * per mode and container size, each with its basis. Matching a job: the destination port, and the job's mode and container size when the line names one.
 */
export type TariffBasis = 'per_container' | 'per_cbm' | 'per_bl' | 'per_shipment';
export interface TariffLine { id: string; port: string; mode: 'FCL' | 'LCL' | null; container_type: string | null; label: string; basis: TariffBasis; currency: string; amount: number; notes: string | null; updated_by: string; updated_at: Date }
export interface PricedTariffLine { label: string; currency: string; amount: number; basis: TariffBasis; total: number }

const BASES: TariffBasis[] = ['per_container', 'per_cbm', 'per_bl', 'per_shipment'];
const portKey = (p: string | null | undefined) => (p ?? '').toLowerCase().replace(/\s+port$/i, '').replace(/[^a-z0-9]/g, '');

export async function listTariff(tx: Tx): Promise<TariffLine[]> {
  return (await tx.query(`SELECT id, port, mode, container_type, label, basis, currency, amount, notes, updated_by, updated_at FROM destination_tariff ORDER BY lower(port), mode NULLS FIRST, container_type NULLS FIRST, lower(label)`)).rows
    .map((r) => ({ ...r, currency: String(r.currency).trim(), amount: Number(r.amount) })) as TariffLine[];
}

export interface TariffInput { port: string; mode?: 'FCL' | 'LCL' | null; container_type?: string | null; label: string; basis: TariffBasis; currency: string; amount: number; notes?: string | null }

/** Adds a line, or replaces the amount of the same line (same port, mode, container size and label). */
export async function saveTariffLine(tx: Tx, actor: Actor, t: TariffInput): Promise<string> {
  if (!(t.amount > 0)) throw new WorkflowError('invalid', 'The amount must be more than zero.');
  if (!/^[A-Za-z]{3}$/.test(t.currency)) throw new WorkflowError('invalid', 'The currency is a 3-letter code such as USD or QAR.');
  if (!BASES.includes(t.basis)) throw new WorkflowError('invalid', 'The basis is per container, per cbm, per B/L or per shipment.');
  if (!t.port.trim() || !t.label.trim()) throw new WorkflowError('invalid', 'Give the port and what the charge is.');
  const ct = t.container_type?.trim() ? t.container_type.trim().toUpperCase().replace(/\s+/g, '').replace('HQ', 'HC') : null;
  const r = await tx.query(
    `INSERT INTO destination_tariff (tenant_id, port, mode, container_type, label, basis, currency, amount, notes, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (tenant_id, lower(btrim(port)), coalesce(mode, ''), coalesce(container_type, ''), lower(btrim(label)))
     DO UPDATE SET basis = EXCLUDED.basis, currency = EXCLUDED.currency, amount = EXCLUDED.amount, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING id`,
    [t.port.trim(), t.mode ?? null, ct, t.label.trim(), t.basis, t.currency.toUpperCase(), round2(t.amount), t.notes?.trim() || null, actor.label]);
  await audit(tx, { actor: actor.label, action: 'tariff.saved', entity: 'destination_tariff', entityId: r.rows[0].id, data: { port: t.port, label: t.label, amount: t.amount, currency: t.currency } });
  return r.rows[0].id as string;
}

export async function removeTariffLine(tx: Tx, actor: Actor, id: string): Promise<void> {
  const r = await tx.query(`DELETE FROM destination_tariff WHERE id = $1 RETURNING port, label`, [id]);
  if (!r.rowCount) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor: actor.label, action: 'tariff.removed', entity: 'destination_tariff', entityId: id, data: r.rows[0] });
}

/** A CSV: port, mode, container_type, label, basis, currency, amount (mode and container_type may be blank = any). One bad line does not stop the rest. */
export async function importTariff(tx: Tx, actor: Actor, rows: string[][]): Promise<{ saved: number; problems: Array<{ line: number; message: string }> }> {
  const problems: Array<{ line: number; message: string }> = [];
  let saved = 0;
  for (const [i, r] of rows.entries()) {
    const [port, mode, ct, label, basis, currency, amount] = (r ?? []).map((c) => (c ?? '').trim());
    try {
      if (i === 0 && /^port$/i.test(port ?? '')) continue; // the header
      if (!port && !label && !amount) continue;
      const m = mode ? mode.toUpperCase() : null;
      if (m && m !== 'FCL' && m !== 'LCL') throw new WorkflowError('invalid', 'The mode is FCL, LCL or blank.');
      const b = (basis ?? '').toLowerCase().replace(/\s+/g, '_').replace(/^per_?/, 'per_') as TariffBasis;
      await saveTariffLine(tx, actor, { port: port ?? '', mode: m as 'FCL' | 'LCL' | null, container_type: ct || null, label: label ?? '', basis: b, currency: currency ?? '', amount: Number((amount ?? '').replace(/,/g, '')) });
      saved++;
    } catch (e) { problems.push({ line: i + 1, message: e instanceof WorkflowError ? e.message : (e as Error).message }); }
  }
  return { saved, problems };
}

/** The tariff lines that apply to the port this job is DISCHARGED at (its sea discharge port, else its destination): THC, delivery order and the like are paid where the cargo is unloaded. Priced for the job. Empty when the port is not in the tariff. */
export async function destinationTariffFor(tx: Tx, job: Pick<JobRow, 'destination_port' | 'mode' | 'container_type' | 'container_count' | 'volume_cbm' | 'weight_kg'> & { discharge_port?: string | null }): Promise<{ lines: PricedTariffLine[]; portKnown: boolean; port: string | null }> {
  const all = await listTariff(tx);
  const port = dischargePortOf(job);
  const here = all.filter((l) => portKey(l.port) === portKey(port));
  const ct = (job.container_type ?? '').toUpperCase().replace(/\s+/g, '').replace('HQ', 'HC');
  const lines = here
    .filter((l) => (!l.mode || l.mode === job.mode) && (!l.container_type || l.container_type === ct))
    .map((l) => {
      const qty = l.basis === 'per_container' ? (job.container_count ?? 1) : l.basis === 'per_cbm' ? revenueTons({ volume_cbm: job.volume_cbm == null ? null : Number(job.volume_cbm), weight_kg: job.weight_kg == null ? null : Number(job.weight_kg) }) : 1;
      return { label: l.label, currency: l.currency, amount: l.amount, basis: l.basis, total: round2(l.amount * qty) };
    });
  return { lines, portKnown: here.length > 0, port };
}
