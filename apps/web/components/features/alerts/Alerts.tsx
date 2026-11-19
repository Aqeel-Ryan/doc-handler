'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { fmtDay } from '@/lib/format';
import { Card, Icon, IconDisc } from '@/components/ui';

export interface AlertData {
  id: string; kind: string; shipment_id: string | null; job_id?: string | null; created_at: string; read_at: string | null; can_restore: boolean;
  data: { reference: string; by_name: string; reason: string; deleted_at: string } & { vessel?: string | null; from?: string; to?: string; delta_hours?: number; level_label?: string; request?: string; why?: string; next_cutoff_at?: string | null; verified?: boolean; department?: string; cutoff_passed?: boolean; carrier_replied?: boolean; verdict?: string; subject?: string | null; note?: string | null; handed_back?: boolean; reminders?: number };
}

/** One alert. Deletion is the only kind so far: "<Name> deleted <reference> on <date>. Reason: <reason>." */
export function AlertRow({ a, zone }: { a: AlertData; zone: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function act(what: 'restore' | 'read') {
    setBusy(true);
    setErr(null);
    const r = what === 'restore'
      ? await apiFetch(`/shipments/${a.shipment_id}/restore-deleted`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      : await apiFetch(`/alerts/${a.id}/read`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    if (what === 'restore') router.push(withMsg('/alerts', `${a.data.reference} restored.`));
    router.refresh();
  }
  if (a.kind === 'mail_handed_over') {
    return (
      <Card as="li" className={`waiting-row alert-row ${a.read_at ? 'is-read' : ''}`}>
        <IconDisc tone={a.read_at ? 'neutral' : 'need'} icon="clock" />
        <div>
          <b>{a.data.handed_back ? 'A mail was handed back to you' : 'A mail was handed to you'}: {a.data.subject ?? '(no subject)'}</b>
          <p>From {a.data.from ?? 'unknown'}.{a.data.note ? ` Note: ${a.data.note}` : ''} <a href="/inbox?scope=mine">Open your inbox</a></p>
        </div>
        <span className="actions">{!a.read_at && <button className="button" disabled={busy} onClick={() => act('read')}>Mark as read</button>}</span>
      </Card>
    );
  }
  if (a.kind === 'chase_escalated') {
    return (
      <Card as="li" className={`waiting-row alert-row ${a.read_at ? 'is-read' : ''}`}>
        <IconDisc tone={a.read_at ? 'neutral' : 'need'} icon="clock" />
        <div>
          <b>No answer to “{a.data.subject ?? 'our message'}” on {a.data.reference} after {a.data.reminders ?? 2} reminders.</b>
          <p>Please call them. <a href={a.job_id ? `/jobs/${a.job_id}` : '/jobs'}>Open the job</a></p>
        </div>
        <span className="actions">{!a.read_at && <button className="button" disabled={busy} onClick={() => act('read')}>Mark as read</button>}</span>
      </Card>
    );
  }
  const moved = a.kind === 'arrival_moved';
  if (a.kind === 'late_change' || a.kind === 'late_change_escalated') {
    const esc = a.kind === 'late_change_escalated';
    return (
      <Card as="li" className={`waiting-row alert-row ${a.read_at ? 'is-read' : ''}`}>
        <IconDisc tone={a.read_at ? 'neutral' : 'need'} icon="clock" />
        <div>
          <b>{a.data.carrier_replied ? `The carrier answered the late-change request on ${a.data.reference}${a.data.verdict && a.data.verdict !== 'unclear' ? ` (reads as ${a.data.verdict})` : ''}. Check it and confirm.` : `${esc ? 'ESCALATED: ' : ''}Customer ${a.data.request === 'cancellation' ? 'cancellation' : 'change'} request on ${a.data.reference}, which has left Sales.`}</b>
          <p>{a.data.level_label ?? ''}{a.data.next_cutoff_at ? ` Next cut-off ${fmtDay(a.data.next_cutoff_at, zone)}.` : ' Next cut-off not known.'}{a.data.why ? ` ${a.data.why}.` : ''}{a.data.verified === false ? ' The sender could not be verified.' : ''} <a href={`/jobs/${a.job_id}`}>Open the job</a> and say you are on it.</p>
        </div>
        <span className="actions">{!a.read_at && <button className="button" disabled={busy} onClick={() => act('read')}>Mark as read</button>}</span>
      </Card>
    );
  }
  return (
    <Card as="li" className={`waiting-row alert-row ${a.read_at ? 'is-read' : ''}`}>
      <IconDisc tone={a.read_at ? 'neutral' : 'need'} icon={moved ? 'clock' : 'trash'} />
      <div>
        {moved ? (
          <>
            <b>Arrival of {a.data.reference} moved {Math.abs(a.data.delta_hours ?? 0)} hours {((a.data.delta_hours ?? 0) > 0) ? 'later' : 'earlier'}.</b>
            <p>{a.data.vessel ? `${a.data.vessel}: ` : ''}{a.data.from ? fmtDay(a.data.from, zone) : '?'} → {a.data.to ? fmtDay(a.data.to, zone) : '?'}. <a href={`/shipments/${a.shipment_id}`}>Open the shipment</a></p>
          </>
        ) : (
          <>
            <b>{a.data.by_name} deleted {a.data.reference} on {fmtDay(a.data.deleted_at, zone)}.</b>
            <p>Reason: {a.data.reason}</p>
          </>
        )}
        {err && <p className="form-error" role="alert">{err}</p>}
      </div>
      <span className="actions">
        {a.can_restore && <button className="button" disabled={busy} onClick={() => act('restore')}><Icon name="undo" />Restore</button>}
        {!a.read_at && <button className="button" disabled={busy} onClick={() => act('read')}>Mark as read</button>}
      </span>
    </Card>
  );
}

export function MarkAllRead({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button className="button" disabled={disabled || busy} onClick={async () => {
      setBusy(true);
      await apiFetch('/alerts/read-all', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      setBusy(false);
      router.refresh();
    }}>Mark all as read</button>
  );
}
