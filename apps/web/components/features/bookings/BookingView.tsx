'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

interface Missing { field: string; label: string; question: string; who: 'client' | 'person' }
interface Candidate { client: { id: string; name: string; cr_no: string | null }; level: string; reasons: string[] }
export interface BookingDetail {
  booking: Record<string, any> & { id: string; reference: string; status: string; missing: Missing[]; client_candidates: Candidate[]; missing_message: { subject: string; body: string; asked_at?: string } | null; client_matched: string | null; external_ref: string | null };
  lines: Array<{ line_no: number; description: string | null; hs_code: string | null; packages: number | null; gross_kg: number | null }>;
  events: Array<{ kind: string; summary: string; actor: string; at: string }>;
  pushes: Array<{ id: string; adapter: string; status: string; attempts: number; last_error: string | null; external_ref: string | null }>;
  content_hash: string;
}
const post = (path: string, body: unknown, method = 'POST') => apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const TEXT = ['consignee_name', 'shipper_name', 'notify_name', 'origin_port', 'destination_port', 'origin_country', 'destination_country', 'incoterm', 'commodity', 'container_type'] as const;
const NUM = ['container_count', 'packages', 'weight_kg', 'volume_cbm'] as const;
const LABEL: Record<string, string> = { consignee_name: 'bk_consignee', shipper_name: 'bk_shipper', notify_name: 'bk_notify', origin_port: 'bk_from', destination_port: 'bk_to', origin_country: 'bk_from_country', destination_country: 'bk_to_country', incoterm: 'bk_incoterm', commodity: 'bk_commodity', container_type: 'bk_container_type', container_count: 'bk_containers', packages: 'bk_packages', weight_kg: 'bk_weight', volume_cbm: 'bk_volume' };

export function BookingView({ data, t, canPush }: { data: BookingDetail; t: Record<string, string>; canPush: boolean }) {
  const router = useRouter();
  const b = data.booking;
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries([...TEXT, ...NUM, 'mode', 'ready_date'].map((k) => [k, b[k] == null ? '' : String(b[k])])));
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newClient, setNewClient] = useState({ name: b.client_name ?? '', cr_no: '', domain: '' });
  const [cancelWhy, setCancelWhy] = useState('');
  const locked = b.status === 'pushed' || b.status === 'cancelled';

  async function act(fn: () => Promise<Response>, ok?: string) {
    setBusy(true); setErr(null); setMsg(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    if (ok) setMsg(ok);
    router.refresh();
  }
  const save = () => act(() => post(`/bookings/${b.id}`, {
    ...Object.fromEntries(TEXT.map((k) => [k, f[k]!.trim() === '' ? null : k.endsWith('country') ? f[k]!.trim().toUpperCase() : f[k]!.trim()])),
    ...Object.fromEntries(NUM.map((k) => [k, f[k] === '' ? null : Number(f[k])])), mode: f.mode || null, ready_date: f.ready_date || null,
  }, 'PATCH'), t.bk_saved);

  return (
    <>
      <div className="page-head">
        <h1 data-testid="booking-reference">{b.reference}</h1>
        <p dir="auto">{b.client_matched ?? b.client_name ?? t.bk_unknown_client} · <span data-testid="booking-status">{b.status}</span>{b.external_ref ? ` · ${t.bk_booked.replace('{ref}', b.external_ref)}` : ''}</p>
      </div>
      {err && <p className="form-error" role="alert">{err}</p>}
      {msg && <p className="notice info small" role="status">{msg}</p>}

      <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }}>
        <h2>{t.bk_missing}</h2>
        {b.missing.length === 0 ? <p data-testid="all-there">{t.bk_all_there}</p> : <ul data-testid="missing-list">{b.missing.map((m) => <li key={m.field} data-field={m.field} data-who={m.who}>{m.question}</li>)}</ul>}
      </Card>

      {!b.client_id && !locked && (
        <Card as="section" data-testid="client-chooser" style={{ padding: 20, marginBlockEnd: 16 }}>
          <h2>{t.bk_choose_client}</h2>
          {b.client_candidates.length > 0 && <><p className="small muted">{t.bk_candidates}</p><ul style={{ listStyle: 'none', padding: 0 }}>{b.client_candidates.map((c) => (
            <li key={c.client.id} className="row" style={{ display: 'flex', gap: 12, alignItems: 'center' }}><b dir="auto">{c.client.name}</b><span className="small muted">{c.reasons.join(', ')}</span><button className="button" data-testid="use-client" disabled={busy} onClick={() => act(() => post(`/bookings/${b.id}/client`, { client_id: c.client.id }))}>{t.bk_use_client}</button></li>))}</ul></>}
          <div className="stack" style={{ maxInlineSize: 420 }}>
            <label className="stack" style={{ gap: 4 }}>{t.bk_client_name} <input className="input" name="client-name" value={newClient.name} onChange={(e) => setNewClient({ ...newClient, name: e.target.value })} /></label>
            <label className="stack" style={{ gap: 4 }}>{t.bk_cr} <input className="input" name="client-cr" value={newClient.cr_no} onChange={(e) => setNewClient({ ...newClient, cr_no: e.target.value })} /></label>
            <label className="stack" style={{ gap: 4 }}>{t.bk_domain} <input className="input" name="client-domain" value={newClient.domain} onChange={(e) => setNewClient({ ...newClient, domain: e.target.value })} /></label>
            <button className="button" data-testid="create-client" disabled={busy || newClient.name.trim().length < 2} onClick={() => act(() => post(`/bookings/${b.id}/client`, { create: { name: newClient.name.trim(), ...(newClient.cr_no ? { cr_no: newClient.cr_no } : {}), ...(newClient.domain ? { domain: newClient.domain } : {}) } }))}>{t.bk_create_client}</button>
          </div>
        </Card>
      )}

      <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }}>
        <h2>{t.bk_route} · {t.bk_cargo}</h2>
        <div className="stack" style={{ maxInlineSize: 560 }}>
          <label className="stack" style={{ gap: 4 }}>{t.bk_mode} <select className="input" name="mode" value={f.mode} disabled={locked} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="">—</option><option value="FCL"><T>FCL</T></option><option value="LCL"><T>LCL</T></option></select></label>
          {[...TEXT, ...NUM].map((k) => <label key={k}>{t[LABEL[k]!]} <input className="input" name={k} dir="auto" disabled={locked} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
          <label className="stack" style={{ gap: 4 }}>{t.bk_ready_date} <input className="input" name="ready_date" type="date" disabled={locked} value={f.ready_date} onChange={(e) => setF({ ...f, ready_date: e.target.value })} /></label>
          {!locked && <button className="button primary" data-testid="save" disabled={busy} onClick={save}>{t.bk_save}</button>}
        </div>
      </Card>

      {b.missing_message && b.status === 'needs_info' && (
        <Card as="section" data-testid="draft" style={{ padding: 20, marginBlockEnd: 16 }}>
          <h2>{t.bk_draft}</h2>
          <p><b dir="auto">{b.missing_message.subject}</b></p>
          <pre dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{b.missing_message.body}</pre>
          <div className="actions">
            <button className="button" onClick={() => navigator.clipboard?.writeText(`${b.missing_message!.subject}\n\n${b.missing_message!.body}`).then(() => setMsg(t.bk_copied))}>{t.bk_copy}</button>
            {!b.missing_message.asked_at ? <button className="button primary" data-testid="mark-asked" disabled={busy} onClick={() => act(() => post(`/bookings/${b.id}/asked`, {}))}>{t.bk_mark_asked}</button> : <span className="muted">{t.bk_asked.replace('{at}', b.missing_message.asked_at.slice(0, 10))}</span>}
          </div>
        </Card>
      )}

      {data.pushes.some((p) => p.status === 'dead') && b.status !== 'pushed' && <p className="form-error" role="alert" data-testid="sync-failed">{t.bk_sync_failed}: {data.pushes.find((p) => p.status === 'dead')?.last_error}</p>}
      {b.status === 'ready' && canPush && (
        <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }}>
          <p className="small muted">{t.bk_book_note}</p>
          <button className="button primary" data-testid="book" disabled={busy} onClick={() => act(() => post(`/bookings/${b.id}/push`, { content_hash: data.content_hash }))}>{data.pushes.some((p) => p.status === 'dead') ? t.bk_retry : t.bk_book}</button>
        </Card>
      )}

      <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }}>
        <h2>{t.bk_history}</h2>
        <ul data-testid="history">{data.events.map((e, i) => <li key={i} dir="auto">{e.summary}</li>)}</ul>
        {!locked && <div className="stack" style={{ maxInlineSize: 420 }}><label className="stack" style={{ gap: 4 }}>{t.bk_cancel_why} <input className="input" name="cancel-why" value={cancelWhy} onChange={(e) => setCancelWhy(e.target.value)} /></label>
          <button className="button" data-testid="cancel" disabled={busy || cancelWhy.trim().length < 2} onClick={() => act(() => post(`/bookings/${b.id}/cancel`, { reason: cancelWhy.trim() }))}>{t.bk_cancel}</button></div>}
      </Card>
    </>
  );
}
