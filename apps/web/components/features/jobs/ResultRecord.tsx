'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface ResultData {
  lanes: string[];
  result: { lane: string | null; inspection_type: string | null; inspection_location: string | null; inspection_outcome: string | null; authority_delay: boolean; referral_authority: string | null; vat_amount: number | null } | null;
  reassessments: Array<{ id: string; kind: string; before_text: string; after_text: string; decision: 'accept' | 'object' | null; decision_reason: string | null }>;
}

/** What the customs system did with the declaration: the lane, the inspection, and what customs changed (to be told to the customer before paying). */
export function ResultRecord({ jobId, data, canRecord }: { jobId: string; data: ResultData; canRecord: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lane, setLane] = useState(data.result?.lane ?? '');
  const [insp, setInsp] = useState({ type: '', location: '', outcome: '', delay: false, referral: '' });
  const [re, setRe] = useState({ kind: 'value', before: '', after: '' });
  const [why, setWhy] = useState<Record<string, string>>({});
  const post = async (path: string, body: unknown) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  const r = data.result;
  return (
    <Card className="card-pad" data-testid="result-record">
      <h2 className="card-title"><T>What the customs system did</T></h2>
      <p style={{ margin: 0 }}>{r?.lane ? <b data-testid="lane">{tr('Lane: {lane}', { lane: r.lane })}</b> : <span className="muted"><T>No lane recorded</T></span>}{r?.inspection_type ? ` · ${r.inspection_type}${r.inspection_outcome ? `: ${r.inspection_outcome}` : ''}` : ''}{r?.authority_delay ? ` · ${tr('held by an authority')}` : ''}{r?.referral_authority ? ` · ${tr('referred to {name}', { name: r.referral_authority })}` : ''}</p>
      {canRecord && (
        <>
          <div className="actions">
            {data.lanes.length > 0 ? <select className="input" value={lane} onChange={(e) => setLane(e.target.value)} aria-label={tr('Lane')}><option value="">—</option>{data.lanes.map((l) => <option key={l} value={l}>{l}</option>)}</select> : <input className="input" value={lane} onChange={(e) => setLane(e.target.value)} aria-label={tr('Lane')} placeholder={tr('Lane')} />}
            <button className="button" disabled={busy || !lane} onClick={() => post(`/jobs/${jobId}/declaration/lane`, { lane })} data-testid="lane-save"><T>Record the lane</T></button>
          </div>
          <details><summary><T>Record an inspection</T></summary>
            <div className="form-stack">
              <label className="field"><span><T>What kind</T></span><input className="input" value={insp.type} onChange={(e) => setInsp({ ...insp, type: e.target.value })} dir="auto" /></label>
              <label className="field"><span><T>Where</T></span><input className="input" value={insp.location} onChange={(e) => setInsp({ ...insp, location: e.target.value })} dir="auto" /></label>
              <label className="field"><span><T>What customs found</T></span><input className="input" value={insp.outcome} onChange={(e) => setInsp({ ...insp, outcome: e.target.value })} dir="auto" data-testid="insp-outcome" /></label>
              <label className="field"><span><T>Referred to another authority (name)</T></span><input className="input" value={insp.referral} onChange={(e) => setInsp({ ...insp, referral: e.target.value })} dir="auto" /></label>
              <label className="check"><input type="checkbox" checked={insp.delay} onChange={(e) => setInsp({ ...insp, delay: e.target.checked })} /> <T>The delay was caused by an authority</T></label>
              <div className="actions"><button className="button" disabled={busy || (!insp.type && !insp.outcome)} onClick={() => post(`/jobs/${jobId}/declaration/inspection-detail`, { type: insp.type || null, location: insp.location || null, outcome: insp.outcome || null, authority_delay: insp.delay, referral_authority: insp.referral || null })} data-testid="insp-save"><T>Save the inspection</T></button></div>
            </div>
          </details>
        </>
      )}
      <h3><T>What customs changed</T></h3>
      {data.reassessments.length === 0 && <p className="muted"><T>Nothing.</T></p>}
      {data.reassessments.map((x) => (
        <div key={x.id} data-testid="reassessment" data-decision={x.decision ?? ''} style={{ paddingBlock: 6, borderBlockEnd: '1px solid var(--hairline)' }}>
          <b>{x.kind}</b>: <span dir="auto">{x.before_text}</span> → <span dir="auto">{x.after_text}</span>
          {x.decision ? <span> · <b>{x.decision === 'accept' ? tr('accepted') : tr('objected')}</b>: <span dir="auto">{x.decision_reason}</span></span>
            : canRecord && <div className="actions"><input className="input" value={why[x.id] ?? ''} onChange={(e) => setWhy({ ...why, [x.id]: e.target.value })} placeholder={tr('Why')} aria-label={tr('Why')} />
              <button className="button" disabled={busy || (why[x.id] ?? '').trim().length < 3} onClick={() => post(`/jobs/${jobId}/declaration/reassessment/${x.id}/decide`, { decision: 'accept', reason: why[x.id] })}><T>Accept</T></button>
              <button className="button" disabled={busy || (why[x.id] ?? '').trim().length < 3} onClick={() => post(`/jobs/${jobId}/declaration/reassessment/${x.id}/decide`, { decision: 'object', reason: why[x.id] })}><T>Object</T></button></div>}
        </div>
      ))}
      {canRecord && (
        <details><summary><T>Customs changed something</T></summary>
          <div className="form-stack">
            <label className="field"><span><T>What</T></span><select className="input" value={re.kind} onChange={(e) => setRe({ ...re, kind: e.target.value })}><option value="value">{tr('The value')}</option><option value="code">{tr('The tariff code')}</option><option value="duty">{tr('The duty')}</option><option value="other">{tr('Something else')}</option></select></label>
            <label className="field"><span><T>It was</T></span><input className="input" value={re.before} onChange={(e) => setRe({ ...re, before: e.target.value })} dir="auto" data-testid="re-before" /></label>
            <label className="field"><span><T>Customs made it</T></span><input className="input" value={re.after} onChange={(e) => setRe({ ...re, after: e.target.value })} dir="auto" data-testid="re-after" /></label>
            <p className="small muted"><T>The job's owner and the customer must be told before the duty is paid.</T></p>
            <div className="actions"><button className="button" disabled={busy || !re.before || !re.after} onClick={() => post(`/jobs/${jobId}/declaration/reassessment`, re)} data-testid="re-save"><T>Record it</T></button></div>
          </div>
        </details>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
