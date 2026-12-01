'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface TimelineData {
  timeline: { eta: string | null; steps: Array<{ key: string; label: string; due: string | null; state: 'done' | 'open' | 'late' | 'later'; note: string | null }>; warnings: string[] };
  chain: { delivery_order: string | null; port_invoices: string | null; truck_appointment: string | null; gate_out: string | null; pod: string | null; truck_problems: string[] };
}
const STEP_LABEL = (tr: (s: string) => string): Record<string, string> => ({
  pre_alert: tr('Pre-alert received'), pack: tr('Document pack complete'), manifest: tr('Manifest confirmed'), declaration: tr('Declaration submitted'), arrival: tr('Arrival'), released: tr('Released'),
  delivery_order: tr('Delivery order accepted'), port_invoices: tr('Port and terminal invoices paid'), gate_out: tr('Gate-out'), costs: tr('Costs complete'), invoiced: tr('Invoiced'), empty_returned: tr('Empty container returned'),
});

/** The clearance timeline counted from the arrival, and the release chain after customs. A deadline that cannot be met is a warning, never a block. */
export function TimelinePanel({ jobId, data, canWork }: { jobId: string; data: TimelineData; canWork: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const labels = STEP_LABEL(tr);
  const mark = async (step: string) => {
    setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/chain/${step}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  const CHAIN: Array<[string, string, string | null]> = [['delivery_order', tr('Delivery order accepted'), data.chain.delivery_order], ['port_invoices', tr('Port and terminal invoices paid'), data.chain.port_invoices], ['truck_appointment', tr('Truck appointment'), data.chain.truck_appointment], ['gate_out', tr('Gate-out'), data.chain.gate_out], ['pod', tr('Proof of delivery'), data.chain.pod]];
  return (
    <Card className="card-pad" data-testid="timeline">
      <h2 className="card-title"><T>Clearance timeline</T></h2>
      {data.timeline.eta ? <p className="small muted">{tr('Arrival: {date}', { date: data.timeline.eta.slice(0, 16).replace('T', ' ') })}</p> : <p className="small muted"><T>The arrival date is not known yet.</T></p>}
      {data.timeline.warnings.map((w) => <p key={w} className="notice" role="note" data-testid="timeline-warning" dir="auto">{w}</p>)}
      <ol style={{ paddingInlineStart: 20 }}>{data.timeline.steps.map((s) => (
        <li key={s.key} data-testid="timeline-step" data-key={s.key} data-state={s.state}>
          <b>{s.state === 'done' ? '✓' : s.state === 'late' ? '!' : '·'}</b> {labels[s.key] ?? s.label}{s.due ? <span className="muted"> · {s.due.slice(0, 16).replace('T', ' ')}</span> : null}{s.state === 'late' && <b> · <T>late</T></b>}{s.note && <span className="muted small" dir="auto"> · {s.note}</span>}
        </li>))}</ol>
      <h3><T>After release</T></h3>
      {data.chain.truck_problems.length > 0 && <p className="small muted" data-testid="truck-problems" dir="auto">{tr('Before a truck is booked:')} {data.chain.truck_problems.join(' ')}</p>}
      <ul className="small" style={{ paddingInlineStart: 20 }}>{CHAIN.map(([k, label, at]) => <li key={k} data-testid="chain-step">{label}: {at ? at.slice(0, 16).replace('T', ' ') : <span className="muted">—</span>}{canWork && !at && <button className="button" style={{ marginInlineStart: 8 }} onClick={() => mark(k)} data-testid={`chain-${k}`}><T>Record it now</T></button>}</li>)}</ul>
      <p className="small muted"><T>The bill number is the carrier's prefix and the B/L number.</T></p>
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
