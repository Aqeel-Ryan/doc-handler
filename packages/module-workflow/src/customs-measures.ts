import type { Tx } from '@marsa/db';
import { holidaySet } from './working-calendar.ts';

/**
 * The measures a clearance team is run by, each with what it counts (nothing is an estimate unless it says so). Counted over filed declarations; an unknown date leaves the job out of the
 * figure instead of being guessed. Working days skip the weekend days of the country's profile (Saturday and Sunday where the profile says nothing) and the company's holidays.
 */
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const DAY_NO: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
function workingDays(a: Date, b: Date, weekend: number[] = [0, 6], holidays: ReadonlySet<string> = new Set()): number {
  let n = 0; const d = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()));
  const end = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  while (d.getTime() < end) { d.setUTCDate(d.getUTCDate() + 1); if (!weekend.includes(d.getUTCDay()) && !holidays.has(d.toISOString().slice(0, 10))) n++; }
  return n;
}

export async function customsMeasures(tx: Tx): Promise<Record<string, unknown>> {
  const rows = (await tx.query(
    `SELECT d.job_id, d.country, d.status, d.submitted_at, d.released_at, d.inspection_at, d.vat_amount, d.duty_amount,
            (SELECT min(dl.due_at) FROM deadline dl WHERE dl.shipment_id = j.shipment_id AND dl.kind IN ('eta_final', 'eta_pod')) AS eta,
            (SELECT arrival_date FROM declaration_header h WHERE h.job_id = d.job_id) AS arrival_header,
            (SELECT gate_out_at FROM release_chain r WHERE r.job_id = d.job_id) AS gate_out,
            (SELECT count(*) FROM declaration_reassessment x WHERE x.job_id = d.job_id) AS reassessments,
            (SELECT min(i.issued_at) FROM customer_invoice i WHERE i.job_id = d.job_id AND i.status IN ('issued', 'paid')) AS invoiced
       FROM customs_declaration d JOIN job j ON j.id = d.job_id WHERE d.status NOT IN ('draft', 'ready')`)).rows as Array<Record<string, unknown>>;
  // the working week is the country's own (its profile's weekend days); Friday and Saturday only where the profile says nothing
  const weekends = new Map<string, number[]>();
  for (const c of new Set(rows.map((r) => (r.country ? String(r.country).trim() : '')).filter(Boolean))) {
    const f = (await tx.query(`SELECT fields FROM country_profile_version WHERE country = $1 AND region = '' ORDER BY version DESC LIMIT 1`, [c])).rows[0]?.fields as Record<string, { value?: unknown }> | undefined;
    const v = f?.weekend_days?.value;
    const days = Array.isArray(v) ? v.map((x) => DAY_NO[String(x).trim().slice(0, 3).toLowerCase()]).filter((n): n is number => n !== undefined) : [];
    if (days.length) weekends.set(c, days);
  }
  const holidays = await holidaySet(tx);
  const weekendOf = (r: Record<string, unknown>) => weekends.get(r.country ? String(r.country).trim() : '') ?? [0, 6];
  const eta = (r: Record<string, unknown>) => (r.arrival_header ? new Date(r.arrival_header as string) : r.eta ? new Date(r.eta as string) : null);
  const withEta = rows.filter((r) => eta(r) && r.submitted_at);
  const before = withEta.filter((r) => new Date(r.submitted_at as string) < eta(r)!);
  const rel = rows.filter((r) => eta(r) && r.released_at && !r.inspection_at).map((r) => (new Date(r.released_at as string).getTime() - eta(r)!.getTime()) / 3_600_000).filter((h) => h >= 0);
  const gate = rows.filter((r) => eta(r) && r.gate_out).map((r) => workingDays(eta(r)!, new Date(r.gate_out as string), weekendOf(r), holidays));
  const toInvoice = rows.filter((r) => r.gate_out && r.invoiced).map((r) => workingDays(new Date(r.gate_out as string), new Date(r.invoiced as string), weekendOf(r), holidays));
  const pay = (await tx.query(`SELECT count(*) FILTER (WHERE posted_at IS NOT NULL AND posted_at - paid_at <= interval '24 hours')::int AS ok, count(*)::int AS n FROM payment_request WHERE status = 'paid'`)).rows[0] as { ok: number; n: number };
  const packs = (await tx.query(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE ok)::int AS ok FROM (
       SELECT j.id, (SELECT count(DISTINCT d.doc_type) FROM document d JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = j.shipment_id AND d.doc_type IN ('commercial_invoice', 'packing_list') AND v.created_at <= COALESCE((SELECT arrival_date FROM declaration_header h WHERE h.job_id = j.id)::timestamptz, (SELECT min(dl.due_at) FROM deadline dl WHERE dl.shipment_id = j.shipment_id AND dl.kind IN ('eta_final', 'eta_pod'))) - interval '3 days') = 2 AS ok
         FROM job j WHERE j.shipment_id IS NOT NULL AND EXISTS (SELECT 1 FROM customs_declaration c WHERE c.job_id = j.id AND c.status NOT IN ('draft', 'ready'))
          AND COALESCE((SELECT arrival_date FROM declaration_header h WHERE h.job_id = j.id)::timestamptz, (SELECT min(dl.due_at) FROM deadline dl WHERE dl.shipment_id = j.shipment_id AND dl.kind IN ('eta_final', 'eta_pod'))) IS NOT NULL) x`)).rows[0] as { n: number; ok: number };
  const empties = (await tx.query(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE r.returned_on <= f.start_date + f.free_days - 1)::int AS ok FROM container_return r JOIN job_free_time f ON f.job_id = r.job_id AND f.kind = 'detention' AND f.free_days IS NOT NULL`)).rows[0] as { n: number; ok: number };
  const firstTime = rows.filter((r) => r.status === 'released' || r.status === 'duty_paid');
  return {
    filed: rows.length,
    preArrivalDeclarationRate: { percent: pct(before.length, withEta.length), of: withEta.length },
    documentPackBeforeArrivalMinus3: { percent: pct(packs.ok, packs.n), of: packs.n },
    firstTimeRightDeclarations: { percent: pct(firstTime.filter((r) => Number(r.reassessments) === 0).length, firstTime.length), of: firstTime.length },
    hoursFromArrivalToRelease: { average: avg(rel), of: rel.length },
    workingDaysFromArrivalToGateOut: { average: avg(gate), of: gate.length },
    avoidableStorageAndDemurrageAmount: { amount: null, note: 'Not counted: the charges themselves are not recorded by kind, only the days of free time.' },
    costPostingWithin24Hours: { percent: pct(pay.ok, pay.n), of: pay.n },
    workingDaysFromGateOutToInvoice: { average: avg(toInvoice), of: toInvoice.length },
    emptiesReturnedWithinFreeDays: { percent: pct(empties.ok, empties.n), of: empties.n },
    definitions: {
      preArrivalDeclarationRate: 'filed before the arrival, of the declarations whose arrival is known',
      documentPackBeforeArrivalMinus3: 'invoice and packing list on the file three days before the arrival, of the files whose arrival is known',
      firstTimeRightDeclarations: 'released or paid declarations that customs did not change (no reassessment recorded)',
      hoursFromArrivalToRelease: 'arrival to release, declarations with no inspection',
      workingDaysFromArrivalToGateOut: 'working days, the weekend days of the declaration\'s country skipped (Saturday and Sunday where its profile says nothing)',
      costPostingWithin24Hours: 'payments posted to their job within 24 hours of being paid',
      workingDaysFromGateOutToInvoice: 'working days from the recorded gate-out to the first issued invoice',
      emptiesReturnedWithinFreeDays: 'returned on or before the last detention free day',
    },
  };
}
