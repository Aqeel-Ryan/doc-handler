'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface FreeTimeData {
  clocks: Array<{ id: string; kind: 'port_storage' | 'demurrage' | 'detention'; start_event: string; start_date: string; start_place?: string | null; free_days: number | null; source: string; source_ref: string | null; last_free_day: string | null; days_left: number | null; state: 'running' | 'last_days' | 'exceeded' | 'days_needed' }>;
  returns: Array<{ id: string; container_no: string | null; returned_on: string; interchange_ref: string; deposit_amount: number | null; deposit_currency: string | null; deposit_refunded_on: string | null }>;
}

/** The free-time clocks of the job and the empty's return. Days come from a document or from a person; MARSA assumes none. */
export function FreeTimePanel({ jobId, data, canWork }: { jobId: string; data: FreeTimeData; canWork: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ kind: 'port_storage', start_event: '', start_date: '', free_days: '', doc: '' });
  const [r, setR] = useState({ ref: '', on: '', container: '', deposit: '', cur: '' });
  const [days, setDays] = useState<Record<string, string>>({});   // the days of a clock the arrival started, by clock
  const send = async (path: string, method: string, body: unknown) => {
    setBusy(true); setErr(null);
    const res = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!res.ok) return setErr(await errorText(res));
    router.refresh();
  };
  const name = (k: string) => (k === 'port_storage' ? tr('Port storage') : k === 'demurrage' ? tr('Demurrage') : tr('Detention'));
  return (
    <Card className="card-pad" data-testid="free-time">
      <h2 className="card-title"><T>Free time</T></h2>
      {data.clocks.length === 0 && <p className="muted"><T>No free-time clock yet. Enter the free days from the document: MARSA assumes none.</T></p>}
      {data.clocks.map((c) => (
        c.state === 'days_needed' ? (
          <p key={c.id} data-testid="clock" data-state={c.state} style={{ margin: '4px 0' }}>
            <b>{name(c.kind)}</b>: <span dir="auto">{tr('started {date} ({event}): the free days are not entered yet', { date: c.start_date, event: c.start_event })}</span>
            {canWork && <>
              {' '}<input className="input" style={{ inlineSize: 80 }} value={days[c.id] ?? ''} onChange={(e) => setDays({ ...days, [c.id]: e.target.value })} inputMode="numeric" dir="ltr" aria-label={tr('Free days')} data-testid="clock-days" />
              {' '}<button className="button" disabled={busy || !(Number(days[c.id]) > 0)} data-testid="clock-days-save" onClick={() => send(`/jobs/${jobId}/free-time`, 'PUT', { kind: c.kind, start_event: c.start_event, start_date: c.start_date, free_days: Number(days[c.id]), source: 'entered' })}><T>Enter the days</T></button>
            </>}
          </p>
        ) :
        <p key={c.id} data-testid="clock" data-state={c.state} style={{ margin: '4px 0' }}>
          <b>{name(c.kind)}</b>: {c.state === 'exceeded' ? <b>{tr('used up on {date}', { date: c.last_free_day ?? '' })}</b> : tr('{n} day(s) left, last free day {date}', { n: String(c.days_left), date: c.last_free_day ?? '' })} · <span className="muted" dir="auto">{tr('{days} free days from {event}', { days: String(c.free_days ?? ''), event: c.start_event })}{c.source_ref ? ` (${c.source_ref})` : ''}</span>
          {canWork && <button className="button" style={{ marginInlineStart: 8 }} disabled={busy} onClick={() => send(`/jobs/${jobId}/free-time/${c.kind}/clear`, 'POST', {})}><T>Remove</T></button>}
        </p>
      ))}
      {data.returns.map((x) => <p key={x.id} data-testid="return" className="small" style={{ margin: '4px 0' }}>{tr('Empty returned {date}, receipt {ref}', { date: x.returned_on, ref: x.interchange_ref })}{x.deposit_amount != null ? ` · ${tr('deposit {amount}', { amount: `${x.deposit_currency} ${x.deposit_amount}` })}${x.deposit_refunded_on ? ` · ${tr('refunded {date}', { date: x.deposit_refunded_on })}` : ''}` : ''}</p>)}
      {canWork && (
        <>
          <details><summary><T>Set a free-time clock</T></summary>
            <div className="form-stack">
              <label className="field"><span><T>Which</T></span><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="port_storage">{tr('Port storage')}</option><option value="demurrage">{tr('Demurrage')}</option><option value="detention">{tr('Detention')}</option></select></label>
              <label className="field"><span><T>What starts it</T></span><input className="input" value={f.start_event} onChange={(e) => setF({ ...f, start_event: e.target.value })} dir="auto" data-testid="ft-event" /></label>
              <label className="field"><span><T>Start date</T></span><input className="input" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} dir="ltr" placeholder="2026-12-01" data-testid="ft-start" /></label>
              <label className="field"><span><T>Free days</T></span><input className="input" value={f.free_days} onChange={(e) => setF({ ...f, free_days: e.target.value })} inputMode="numeric" dir="ltr" data-testid="ft-days" /></label>
              <label className="field"><span><T>Which document gave them (leave empty if you were told)</T></span><input className="input" value={f.doc} onChange={(e) => setF({ ...f, doc: e.target.value })} dir="auto" /></label>
              <div className="actions"><button className="button primary" disabled={busy || !f.start_event || !f.start_date || !(Number(f.free_days) > 0)} onClick={() => send(`/jobs/${jobId}/free-time`, 'PUT', { kind: f.kind, start_event: f.start_event, start_date: f.start_date, free_days: Number(f.free_days), source: f.doc.trim() ? 'document' : 'entered', source_ref: f.doc.trim() || null })} data-testid="ft-save"><T>Save</T></button></div>
            </div>
          </details>
          <details><summary><T>The empty container went back</T></summary>
            <div className="form-stack">
              <label className="field"><span><T>Date</T></span><input className="input" value={r.on} onChange={(e) => setR({ ...r, on: e.target.value })} dir="ltr" placeholder="2026-12-05" /></label>
              <label className="field"><span><T>Interchange receipt</T></span><input className="input" value={r.ref} onChange={(e) => setR({ ...r, ref: e.target.value })} dir="ltr" data-testid="ret-ref" /></label>
              <label className="field"><span><T>Container number (optional)</T></span><input className="input" value={r.container} onChange={(e) => setR({ ...r, container: e.target.value })} dir="ltr" /></label>
              <label className="field"><span><T>Deposit to be refunded (optional)</T></span><input className="input" value={r.deposit} onChange={(e) => setR({ ...r, deposit: e.target.value })} inputMode="decimal" dir="ltr" /></label>
              <label className="field"><span><T>Deposit currency</T></span><input className="input" value={r.cur} maxLength={3} onChange={(e) => setR({ ...r, cur: e.target.value.toUpperCase() })} dir="ltr" /></label>
              <div className="actions"><button className="button" disabled={busy || !r.on || !r.ref} onClick={() => send(`/jobs/${jobId}/container-return`, 'POST', { returned_on: r.on, interchange_ref: r.ref, container_no: r.container || null, deposit_amount: r.deposit ? Number(r.deposit) : null, deposit_currency: r.deposit ? r.cur : null })} data-testid="ret-save"><T>Record the return</T></button></div>
            </div>
          </details>
        </>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
