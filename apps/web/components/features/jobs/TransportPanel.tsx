'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { TransportViewData } from '@/lib/types';
import { Card, StatusPill, type Tone } from '@/components/ui';
import { MessageList } from '@/components/features/jobs/SalesPanel';
import { ReceivedQuotes, type ReceivedReply } from '@/components/features/jobs/ReceivedQuotes';

const STATUS: Record<string, [Tone, string]> = {
  planning: ['need', 'Planning'], haulier_requested: ['wait', 'Asking hauliers'], compared: ['need', 'Choose a haulier'], booked: ['ok', 'Truck booked'], appointment: ['ok', 'Port appointment set'],
  in_delivery: ['wait', 'Out for delivery'], delivered: ['ok', 'Delivered'], returned: ['ok', 'Empty returned'],
};
const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** Trucks, port appointment, delivery and the empty container's return. Everything MARSA writes is a draft; the person records what they did. */
export function TransportPanel({ jobId, v, replies = [] }: { jobId: string; v: TransportViewData; replies?: ReceivedReply[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const o = v.order;
  async function call(key: string, path: string, body?: unknown, method = 'POST') {
    setBusy(key);
    setErr(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    setBusy(null);
    if (!r.ok) { setErr(await errorText(r)); router.refresh(); return null; }
    router.refresh();
    return r.json().catch(() => ({}));
  }
  const canSend = v.mailbox.connected && v.mailbox.can_send;
  const f = (fn: (d: FormData) => void) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); fn(new FormData(e.currentTarget)); };
  const s = (d: FormData, k: string) => String(d.get(k) ?? '').trim() || null;
  const early = o && ['planning', 'haulier_requested', 'compared'].includes(o.status);
  return (
    <div className="stack">
      {v.can_work && !canSend && v.messages.some((m) => m.status === 'draft') && <p className="notice" role="note" style={{ margin: 0 }}>{v.mailbox.connected ? 'Allow MARSA to send from your mailbox first.' : 'Connect your mailbox to send.'} <Link href="/account">Account → Your email</Link></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <Card className="card-pad">
        <div className="actions" style={{ justifyContent: 'space-between', marginBlockEnd: 8 }}>
          <h2 className="card-title" style={{ margin: 0 }}>Delivery</h2>
          {o && <StatusPill tone={STATUS[o.status]![0]}>{STATUS[o.status]![1]}</StatusPill>}
        </div>
        {!o && <p className="secondary" style={{ margin: 0 }}>The delivery order opens when the job reaches Transport.</p>}
        {o && o.delivery_address && <p style={{ margin: '0 0 8px' }}><b>{o.delivery_address}</b>{o.contact_name ? ` · ${o.contact_name}` : ''}{o.contact_phone ? ` ${o.contact_phone}` : ''}{o.delivery_date ? ` · wanted ${o.delivery_date}` : ''}<br /><span className="small muted">Collect from {o.pickup_port ?? 'the port'} · {o.equipment ?? 'equipment not stated'}</span></p>}
        {o && !o.delivery_address && <p className="secondary" style={{ marginBlockStart: 0 }}>The delivery address is not known yet. MARSA has drafted a request to the customer; when they answer, enter the details below and the hauliers are asked for prices.</p>}
        {v.can_work && early && (
          <form className="form-stack" style={{ marginBlockStart: 8 }} onSubmit={f((d) => call('details', `/jobs/${jobId}/transport/details`, { address: s(d, 'address') ?? '', area: s(d, 'area') ?? '', contact_name: s(d, 'cn'), contact_phone: s(d, 'cp'), delivery_date: s(d, 'date'), equipment: s(d, 'eq'), pickup_port: s(d, 'port') }))}>
            <div className="grid-2">
              <label className="field"><span>Delivery address</span><input className="input" name="address" defaultValue={o?.delivery_address ?? ''} required /></label>
              <label className="field"><span>Area or city</span><input className="input" name="area" defaultValue={o?.delivery_area ?? ''} required /></label>
              <label className="field"><span>Contact on site</span><input className="input" name="cn" defaultValue={o?.contact_name ?? ''} /></label>
              <label className="field"><span>Phone</span><input className="input" name="cp" defaultValue={o?.contact_phone ?? ''} /></label>
              <label className="field"><span>Delivery wanted on</span><input className="input" name="date" type="date" defaultValue={o?.delivery_date ?? ''} /></label>
              <label className="field"><span>Equipment</span><input className="input" name="eq" defaultValue={o?.equipment ?? ''} /></label>
            </div>
            <div><button className="button primary" type="submit" disabled={!!busy}>{o?.delivery_address ? 'Save and ask any hauliers not yet asked' : 'Save and ask the hauliers for prices'}</button></div>
          </form>
        )}
      </Card>
      {v.messages.length > 0 && (
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}>Messages</h2>
          {o?.haulage_deadline && o.status === 'haulier_requested' && <p className="secondary" style={{ marginBlockStart: 0 }}>Prices are compared when every haulier has answered or at the deadline.</p>}
          <MessageList messages={v.messages} canWork={v.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />
        </Card>
      )}
      <ReceivedQuotes
        jobId={jobId} replies={replies} canWork={v.can_work} canChoose={!!early} selectedId={v.quotes.find((q) => q.selected)?.id ?? null} call={call} busy={busy} zone="Asia/Qatar"
        title="Received haulage prices" who="haulier" selectPath={(q) => `/jobs/${jobId}/transport/quotes/${q}/select`} drafts={null}
      />
      {v.quotes.length > 0 && (
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}>Haulage prices</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Haulier</th><th>Quoted</th><th>Compared ({v.quotes[0]!.quote_currency})</th><th><span className="visually-hidden">Choose</span></th></tr></thead>
            <tbody>{v.quotes.map((q) => (
              <tr key={q.id}>
                <td><b>{q.partner_name}</b>{q.id === v.suggested_id && <div className="small" style={{ color: 'var(--ok-text)' }}>✓ Cheapest</div>}{q.notes && <div className="small muted">{q.notes}</div>}</td>
                <td>{money(q.unit_amount, q.currency)} {q.unit === 'per_container' ? 'per container' : q.unit === 'per_cbm' ? 'per cbm' : 'in total'}</td>
                <td>{q.converted != null ? <b>{money(q.converted, q.quote_currency)}</b> : '—'}{q.reasons.map((r) => <div key={r} className="small" style={{ color: 'var(--danger)' }}>{r}</div>)}</td>
                <td className="action-col">{q.selected ? <StatusPill tone="ok">Chosen</StatusPill> : v.can_work && early && <button className="button" disabled={!!busy} onClick={() => call('sel', `/jobs/${jobId}/transport/quotes/${q.id}/select`)}>Use this</button>}</td>
              </tr>))}
            </tbody>
          </table></div>
          {v.can_work && early && (
            <div className="actions" style={{ marginBlockStart: 12 }}>
              {o?.status === 'haulier_requested' && <button className="button" disabled={!!busy} onClick={() => call('cmp', `/jobs/${jobId}/transport/compare`)}>Compare now</button>}
              {v.quotes.some((q) => q.selected) && !v.messages.some((m) => m.kind === 'truck_booking' ) && <button className="button primary" disabled={!!busy} onClick={() => call('book', `/jobs/${jobId}/transport/book`)}>Draft the booking for the chosen haulier</button>}
            </div>
          )}
        </Card>
      )}
      {v.can_work && o && ['booked', 'appointment', 'in_delivery', 'delivered'].includes(o.status) && (
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}>Appointment, delivery and the empty container</h2>
          {o.appointment_at && <p style={{ margin: '0 0 8px' }}>Port appointment: <b>{o.appointment_at.slice(0, 16).replace('T', ' ')} UTC</b>{o.appointment_ref ? `, ref ${o.appointment_ref}` : ''}{o.gate_pass_ref ? `, gate pass ${o.gate_pass_ref}` : ''}</p>}
          {o.delivered_at && <p style={{ margin: '0 0 8px' }}>Delivered. {o.pod_note}{o.empty_return_by ? ` Empty container due back ${o.empty_return_by}${o.empty_depot ? ` at ${o.empty_depot}` : ''}.` : ''}</p>}
          {(o.status === 'booked' || o.status === 'appointment') && (
            <form className="form-stack" onSubmit={f((d) => call('apt', `/jobs/${jobId}/transport/appointment`, { at: new Date(String(d.get('at'))).toISOString(), ref: s(d, 'ref'), gate_pass: s(d, 'gp') }))}>
              <div className="grid-2">
                <label className="field"><span>Port appointment</span><input className="input" name="at" type="datetime-local" required /></label>
                <div className="grid-2" style={{ gap: 8 }}><label className="field"><span>Reference</span><input className="input" name="ref" /></label><label className="field"><span>Gate pass</span><input className="input" name="gp" /></label></div>
              </div>
              <div><button className="button" type="submit" disabled={!!busy}>Record the appointment</button></div>
            </form>
          )}
          {['booked', 'appointment'].includes(o.status) && <div style={{ marginBlockStart: 8 }}><button className="button" disabled={!!busy} onClick={() => call('left', `/jobs/${jobId}/transport/left`)}>The truck has left the port</button></div>}
          {o.status === 'in_delivery' && (
            <form className="form-stack" onSubmit={f((d) => call('del', `/jobs/${jobId}/transport/delivered`, { note: s(d, 'note') ?? '', empty_depot: s(d, 'depot'), empty_return_by: s(d, 'by') }))}>
              <label className="field"><span>Delivered. Who signed, or where the proof of delivery is</span><input className="input" name="note" required /></label>
              <div className="grid-2"><label className="field"><span>Empty container goes back to</span><input className="input" name="depot" /></label><label className="field"><span>…by</span><input className="input" name="by" type="date" /></label></div>
              <div><button className="button primary" type="submit" disabled={!!busy}>Record the delivery</button></div>
            </form>
          )}
          {o.status === 'delivered' && <div><button className="button primary" disabled={!!busy} onClick={() => call('empty', `/jobs/${jobId}/transport/empty-returned`)}>The empty container is back</button></div>}
        </Card>
      )}
    </div>
  );
}
