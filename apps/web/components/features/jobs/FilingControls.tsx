'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface FilingData {
  national: { system: string | null; statuses: string[]; guide: Array<{ status: string; meaning: string; action: string; escalate: string }>; current: string | null; history: Array<{ status: string; set_by: string; source: string; at: string }>; four_eyes: boolean; prepared_by: string[]; approved_by: string | null; approved_at: string | null; submitted_by: string | null };
  broker: Array<{ id: string; country: string; port: string | null; reference: string; valid_from: string | null; expires_on: string; revoked: boolean }>;
  country: string | null; brokerRequired: boolean;
}

/** Approval of the declaration (four-eyes), the status the national system shows, and the company's authorisations to clear for this customer. */
export function FilingControls({ jobId, data, canConfirm, canManage }: { jobId: string; data: FilingData; canConfirm: boolean; canManage: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [status, setStatus] = useState(data.national.current ?? '');
  const [auth, setAuth] = useState({ reference: '', expires_on: '', port: '' });
  const n = data.national;
  const call = async (path: string, body: unknown = {}, done?: (j: unknown) => void) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    if (done) done(await r.json()); else router.refresh();
  };
  return (
    <Card className="card-pad" data-testid="filing-controls">
      <h2 className="card-title"><T>Approval and filing</T></h2>
      <p style={{ margin: 0 }} data-testid="approval-line">
        {n.prepared_by.length > 0 && <span>{tr('Prepared by {names}', { names: n.prepared_by.join(', ') })} · </span>}
        {n.approved_by ? <b>{tr('Approved by {name}', { name: n.approved_by })}</b> : <span className="muted"><T>Not approved yet</T></span>}
        {n.submitted_by && <span> · {tr('Filed by {name}', { name: n.submitted_by })}</span>}
      </p>
      {n.four_eyes && <p className="small muted" style={{ margin: '4px 0' }}><T>The person who prepared a declaration cannot approve or file it.</T></p>}
      {canConfirm && !n.approved_by && !n.submitted_by && <div className="actions"><button className="button" disabled={busy} onClick={() => call(`/jobs/${jobId}/declaration/approve`)} data-testid="approve"><T>Approve for filing</T></button></div>}

      {n.statuses.length > 0 && (
        <div data-testid="national-status" style={{ marginBlockStart: 12 }}>
          <h3><T>What the customs system shows</T>{n.system ? ` · ${n.system}` : ''}</h3>
          <p style={{ margin: 0 }}>{n.current ? <b>{n.current}</b> : <span className="muted"><T>Not recorded yet</T></span>}</p>
          {canConfirm && (
            <>
              <div className="actions"><select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={tr('Status')} data-testid="status-select"><option value="">—</option>{n.statuses.map((s) => <option key={s} value={s}>{s}</option>)}</select>
                <button className="button" disabled={busy || !status} onClick={() => call(`/jobs/${jobId}/declaration/national-status`, { status })} data-testid="status-save"><T>Record</T></button></div>
              <label className="field"><span><T>Or paste the notification you received</T></span><textarea className="input" rows={2} value={text} onChange={(e) => setText(e.target.value)} dir="auto" data-testid="status-text" /></label>
              <div className="actions"><button className="button" disabled={busy || text.trim().length < 3} onClick={() => call(`/jobs/${jobId}/declaration/national-status/read`, { text }, (j) => { const r = j as { found: string[]; newest: string | null }; setFound(r.found); if (r.newest) setStatus(r.newest); })} data-testid="status-read"><T>Read it</T></button>
                {found && <span className="small" data-testid="status-found">{found.length ? tr('It mentions: {list}. Check the status above, then record it.', { list: found.join(' → ') }) : tr('No status of this system was found in it.')}</span>}</div>
            </>
          )}
          <table className="small"><thead><tr><th><T>Status</T></th><th><T>What it means</T></th><th><T>Our action</T></th><th><T>Escalate if</T></th></tr></thead>
            <tbody>{n.guide.map((g) => <tr key={g.status} data-current={g.status === n.current}><td><b dir="auto">{g.status}</b></td><td dir="auto">{g.meaning}</td><td dir="auto">{g.action}</td><td dir="auto">{g.escalate}</td></tr>)}</tbody></table>
          {n.history.length > 0 && <ul className="small" style={{ paddingInlineStart: 20 }}>{n.history.map((h, i) => <li key={i}>{new Date(h.at).toLocaleString()} · {h.status} · {h.set_by}{h.source !== 'person' ? ` · ${h.source}` : ''}</li>)}</ul>}
        </div>
      )}

      {(data.brokerRequired || data.broker.length > 0) && (
        <div data-testid="broker" style={{ marginBlockStart: 12 }}>
          <h3><T>Authorisation to clear for this customer</T></h3>
          {data.broker.length === 0 && <p className="muted"><T>None recorded.</T></p>}
          <ul className="small" style={{ paddingInlineStart: 20 }}>{data.broker.map((a) => <li key={a.id} data-testid="broker-row">{a.reference} · {a.country}{a.port ? ` ${a.port}` : ''} · {tr('until {date}', { date: a.expires_on })}{a.revoked && <b> · {tr('ended')}</b>}{canManage && !a.revoked && <button className="button" style={{ marginInlineStart: 8 }} disabled={busy} onClick={() => call(`/jobs/${jobId}/customer-customs/broker/${a.id}/end`)}><T>End it</T></button>}</li>)}</ul>
          {canManage && data.country && (
            <div className="actions" style={{ flexWrap: 'wrap' }}>
              <input className="input" value={auth.reference} onChange={(e) => setAuth({ ...auth, reference: e.target.value })} placeholder={tr('Reference')} aria-label={tr('Reference')} dir="ltr" data-testid="broker-ref" />
              <input className="input" value={auth.expires_on} onChange={(e) => setAuth({ ...auth, expires_on: e.target.value })} placeholder="2027-12-31" aria-label={tr('Expires on')} dir="ltr" data-testid="broker-expires" />
              <input className="input" value={auth.port} onChange={(e) => setAuth({ ...auth, port: e.target.value })} placeholder={tr('Port (optional)')} aria-label={tr('Port (optional)')} dir="ltr" style={{ width: 120 }} />
              <button className="button" disabled={busy || !auth.reference || !auth.expires_on} onClick={() => call(`/jobs/${jobId}/customer-customs/broker`, { country: data.country, port: auth.port || null, reference: auth.reference, expires_on: auth.expires_on })} data-testid="broker-add"><T>Record it</T></button>
            </div>
          )}
        </div>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
