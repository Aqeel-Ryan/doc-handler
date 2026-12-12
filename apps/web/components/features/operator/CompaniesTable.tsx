'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { day, moment, STATE_LABEL, STATE_TONE, type OperatorCompany } from '@/lib/operator';
import { Latin, StatusPill } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';

const usd = (n: number) => `$${n.toFixed(2)}`;

/** One row per company: name, country, access dates, state, and the health figures (counts, a date, model spend). The buttons change the access period only. */
export function CompaniesTable({ companies }: { companies: OperatorCompany[] }) {
  return (
    <div className="data-table"><div className="table-wrap">
      <table className="stack-table" data-testid="operator-companies">
        <thead><tr>
          <th><T>Company</T></th><th><T>Country</T></th><th><T>Access</T></th><th><T>State</T></th><th><T>Users</T></th><th><T>Mailboxes</T></th><th><T>RFQs</T></th><th><T>Last activity</T></th><th><T>Model spend</T></th><th><T>Change</T></th>
        </tr></thead>
        <tbody>{companies.map((c) => <Row key={c.companyId} c={c} />)}</tbody>
      </table>
    </div></div>
  );
}

function Row({ c }: { c: OperatorCompany }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<'end' | 'suspend' | null>(null);
  const [extend, setExtend] = useState(false);
  const [linkSent, setLinkSent] = useState(false);
  const other = c.rfqs.paused + c.rfqs.expired + c.rfqs.cancelled;
  const run = async (what: 'extend' | 'suspend' | 'lift' | 'end', body?: unknown) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/operator/companies/${c.companyId}/${what}`, json('POST', body));
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setAsk(null); setExtend(false); router.refresh();
  };
  const sendLink = async () => {
    setBusy(true); setErr(null); setLinkSent(false);
    const r = await apiFetch(`/operator/companies/${c.companyId}/admin-link`, json('POST', {}));
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setLinkSent(true); router.refresh();
  };
  return (
    <tr data-testid={`operator-company-${c.companyId}`}>
      <td><Latin>{c.name}</Latin>{c.isSample && <> <span className="badge quiet" data-testid="operator-sample-flag"><T>Sample</T></span></>}{c.adminEmail && <div className="small muted"><span dir="ltr">{c.adminEmail}</span></div>}</td>
      <td><span dir="ltr">{c.country}</span></td>
      <td className="nowrap">{c.accessStart ? <span dir="ltr">{day(c.accessStart)} → {day(c.accessEnd)}</span> : <span className="muted"><T>No end date</T></span>}{c.state === 'read_only' || c.state === 'suspended' ? <div className="small muted"><T>Closes on</T> <span dir="ltr">{day(c.closesOn)}</span></div> : null}</td>
      <td><StatusPill tone={STATE_TONE[c.state]}><TD>{STATE_LABEL[c.state]}</TD></StatusPill></td>
      <td><span dir="ltr">{c.users}</span></td>
      <td><span dir="ltr">{c.mailboxesConnected}</span></td>
      <td className="nowrap"><span dir="ltr">{c.rfqs.open} <T>open</T> · {c.rfqs.won} <T>won</T> · {c.rfqs.lost} <T>lost</T>{other ? ` · ${other}` : ''}</span></td>
      <td className="nowrap"><span dir="ltr">{moment(c.lastActivity) || '–'}</span></td>
      <td className="nowrap"><span dir="ltr">{usd(c.spend30d)} / {usd(c.spendTotal)}</span><div className="small muted"><T>30 days / all time</T></div></td>
      <td>
        {c.accessEnd === null ? <span className="small muted"><T>Set when it is added</T></span> : (
          <div className="form-stack" style={{ gap: 6 }}>
            {ask ? (
              <div role="group" aria-label={tr('Confirm')}>
                <p className="small" style={{ margin: '0 0 6px' }}>{ask === 'end' ? <T>End access today? Mailbox reading stops now and its people can only look and export for 30 days.</T> : <T>Suspend this company? It behaves like an ended one until you lift it.</T>}</p>
                <div className="row-actions"><button className="button primary small" disabled={busy} data-testid={`operator-confirm-${ask}`} onClick={() => run(ask)}>{ask === 'end' ? <T>Yes, end access</T> : <T>Yes, suspend</T>}</button><button className="button small" onClick={() => setAsk(null)}><T>Cancel</T></button></div>
              </div>
            ) : extend ? (
              <form className="row-actions" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('accessEnd') ?? ''); if (v) void run('extend', { accessEnd: v }); }}>
                <input className="input" type="date" name="accessEnd" aria-label={tr('New end date')} defaultValue={day(c.accessEnd)} dir="ltr" required />
                <button className="button primary small" type="submit" disabled={busy} data-testid="operator-extend-submit"><T>Extend</T></button>
                <button className="button small" type="button" onClick={() => setExtend(false)}><T>Cancel</T></button>
              </form>
            ) : (
              <div className="row-actions">
                <button className="button small" onClick={() => setExtend(true)} data-testid="operator-extend"><T>Extend</T></button>
                {c.suspended ? <button className="button small" disabled={busy} onClick={() => run('lift')} data-testid="operator-lift"><T>Lift suspension</T></button> : <button className="button small" onClick={() => setAsk('suspend')} data-testid="operator-suspend"><T>Suspend</T></button>}
                {c.state === 'active' || c.state === 'not_started' || c.state === 'suspended' ? <button className="button small" onClick={() => setAsk('end')} data-testid="operator-end"><T>End access</T></button> : null}
              </div>
            )}
            {c.adminEmail && <button className="button small" disabled={busy} onClick={() => void sendLink()} data-testid="operator-admin-link"><T>Send a fresh sign-up link to the Admin</T></button>}
            {linkSent && <p className="small muted" role="status" style={{ margin: 0 }} data-testid="operator-admin-link-sent"><T>A new sign-up link was emailed to the Admin's address. The earlier link no longer works. You do not see it.</T></p>}
            {err && <p className="form-error small" role="alert" style={{ margin: 0 }}>{err}</p>}
          </div>
        )}
      </td>
    </tr>
  );
}
