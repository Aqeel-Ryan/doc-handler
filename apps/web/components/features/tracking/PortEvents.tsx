'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { useTr } from '@/components/T';

export interface PortEventRow { id: string; source: string; kind: string; occurred_at: string; container_no: string | null; bl_no: string | null; booking_no: string | null; cause: string | null; status: string; note: string | null; shipment_id: string | null; shipment_reference: string | null }
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function PortEvents({ t, tab, events, settings, canSettings, canWork }: { t: Record<string, string>; tab: 'proposed' | 'unmatched'; events: PortEventRow[]; settings: { adapter: string; settings: Record<string, string>; note: string }; canSettings: boolean; canWork: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ship, setShip] = useState<Record<string, string>>({});
  const [adapter, setAdapter] = useState(settings.adapter);
  const [problems, setProblems] = useState<Array<{ line: number; message: string }>>([]);
  const [rejected, setRejected] = useState<Array<{ kind: string; containerNo: string | null; reason: string }>>([]);
  const [box, setBox] = useState('');
  async function run(fn: () => Promise<Response>, after?: (b: any) => void) { setBusy(true); setErr(null); setMsg(null); const r = await fn(); setBusy(false); if (!r.ok) return setErr(await errorText(r)); const b = await r.json().catch(() => ({})); after?.(b); router.refresh(); }
  return (
    <>
      <div className="page-head"><h1>{t.tr_events_title}</h1><p>{t.tr_events_intro}</p></div>
      {err && <p className="form-error" role="alert">{err}</p>}
      {msg && <p className="notice info small" role="status" data-testid="events-message">{msg}</p>}
      <div className="actions" role="tablist" style={{ marginBlockEnd: 16 }}>
        <Link role="tab" aria-selected={tab === 'proposed'} className={`button ${tab === 'proposed' ? 'primary' : ''}`} href="/tracking/events">{t.tr_tab_proposed}</Link>
        <Link role="tab" aria-selected={tab === 'unmatched'} className={`button ${tab === 'unmatched' ? 'primary' : ''}`} href="/tracking/events?tab=unmatched">{t.tr_tab_unmatched}</Link>
      </div>
      {events.length === 0 ? <p data-testid="no-events">{t.tr_none}</p> : (
        <ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {events.map((e) => (
            <Card as="li" key={e.id} className="waiting-row" data-testid="port-event" data-event-id={e.id} data-kind={e.kind}>
              <span />
              <div>
                <b dir="auto">{t[`tm_${e.kind}`] ?? e.kind} · {e.occurred_at.slice(0, 10)}</b>
                <p dir="auto">{[e.container_no, e.bl_no && `B/L ${e.bl_no}`, e.booking_no && `${e.booking_no}`].filter(Boolean).join(' · ')} · {t.tr_src}: {e.source}{e.cause ? ` · ${e.cause}` : ''}{e.shipment_reference ? <> · {t.tr_shipment}: <Link href={`/tracking/shipments/${e.shipment_id}`}>{e.shipment_reference}</Link></> : ''}</p>
                {tab === 'unmatched' && canWork && <div className="row" style={{ display: 'flex', gap: 8 }}><input className="input" name={`ship-${e.id}`} placeholder={tr('{tr_shipment} (id)', { tr_shipment: t.tr_shipment })} value={ship[e.id] ?? ''} onChange={(ev) => setShip({ ...ship, [e.id]: ev.target.value })} /><button className="button" disabled={busy || !ship[e.id]} onClick={() => run(() => post(`/tracking/port-events/${e.id}/assign`, { shipment_id: ship[e.id] }))}>{t.tr_assign}</button></div>}
              </div>
              {canWork && <span className="actions">
                {tab === 'proposed' && <button className="button primary" data-testid="confirm-event" disabled={busy} onClick={() => run(() => post(`/tracking/port-events/${e.id}/confirm`, {}), (b) => setMsg(b.status === 'recorded' ? `${t.tr_recorded}${b.customer_draft ? ` ${t.tr_customer_draft}` : ''}` : b.status === 'duplicate' ? t.tr_duplicate : t.tr_conflict))}>{t.tr_confirm}</button>}
                <button className="button" data-testid="dismiss-event" disabled={busy} onClick={() => run(() => post(`/tracking/port-events/${e.id}/dismiss`, {}))}>{t.tr_dismiss}</button>
              </span>}
            </Card>
          ))}
        </ul>
      )}
      {canWork && (
        <Card as="section" style={{ padding: 20, marginBlockStart: 16 }}>
          <h2>{t.tr_import}</h2>
          <p className="small muted">{t.tr_import_hint}</p>
          <input className="input" data-testid="events-file" type="file" accept=".csv,.txt" onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            const form = new FormData(); form.set('file', f);
            await run(() => apiFetch('/tracking/port-events/import', { method: 'POST', body: form }), (b) => { setProblems(b.problems ?? []); setRejected(b.rejected ?? []); setMsg(fill(t.tr_imported, { read: b.read, added: b.added, unmatched: b.unmatched, dup: b.duplicates })); });
            e.target.value = '';
          }} />
          {rejected.length > 0 && <><p className="small" style={{ margin: '8px 0 0' }}><b>{t.tr_rejected}</b></p><ul data-testid="events-rejected">{rejected.map((x, i) => <li key={i} dir="auto">{t[`tm_${x.kind}`] ?? x.kind}{x.containerNo ? ` ${x.containerNo}` : ''}: {x.reason}</li>)}</ul></>}
          {problems.length > 0 && <ul data-testid="events-problems">{problems.map((p) => <li key={p.line} dir="auto">{fill(t.tr_problem_line, { line: p.line, message: p.message })}</li>)}</ul>}
        </Card>
      )}
      {canSettings && (
        <Card as="section" style={{ padding: 20, marginBlockStart: 16 }}>
          <h2>{t.tr_adapter}</h2>
          <p className="small muted">{t.tr_adapter_note} {settings.note}</p>
          <select className="input" name="adapter" value={adapter} onChange={(e) => setAdapter(e.target.value)}>{['manual', 'csv', 'sandbox', 'pcs'].map((a) => <option key={a}>{a}</option>)}</select>
          <button className="button" data-testid="save-adapter" disabled={busy} onClick={() => run(() => post('/tracking/port-settings', { adapter, settings: {} }))}>{t.tr_adapter_save}</button>
          {adapter === 'sandbox' && settings.adapter === 'sandbox' && <div className="row" style={{ display: 'flex', gap: 8, marginBlockStart: 8 }}>
            <input className="input" name="sandbox-container" placeholder={t.tr_container} value={box} onChange={(e) => setBox(e.target.value)} />
            <button className="button" data-testid="play-sandbox" disabled={busy || !box} onClick={() => run(() => post('/tracking/port-events/sandbox', { container_no: box }))}>{t.tr_sandbox}</button></div>}
        </Card>
      )}
    </>
  );
}
