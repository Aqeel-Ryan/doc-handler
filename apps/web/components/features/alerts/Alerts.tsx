'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { fmtDay } from '@/lib/format';
import { Card, Icon, IconDisc } from '@/components/ui';

export interface AlertData {
  id: string; kind: string; shipment_id: string | null; created_at: string; read_at: string | null; can_restore: boolean;
  data: { reference: string; by_name: string; reason: string; deleted_at: string } & { vessel?: string | null; from?: string; to?: string; delta_hours?: number };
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
  const moved = a.kind === 'arrival_moved';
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
