'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { ReasonAction } from './OperatorParts';

const MODULES = ['inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights'];
const post = (p: string, b: unknown) => apiFetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
function useAct() {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  return { err, msg, run: async (fn: () => Promise<Response>, ok = 'Saved.') => { setErr(null); setMsg(null); const r = await fn(); if (!r.ok) return setErr(await errorText(r)); setMsg(ok); router.refresh(); }, Note: () => (<>{msg && <p role="status" data-testid="op-msg">{msg}</p>}{err && <p className="form-error" role="alert" data-testid="op-err">{err}</p>}</>) };
}

export interface PlanRow { id: string; code: string; name: string; kind: string; currency: string | null; base_price: number | null; included_requests: number; overage_unit_price: number | null; overage_policy: string; max_users: number | null; max_mailboxes: number | null; trial_days: number | null; modules: Array<{ module: string; included: boolean; addon_price: number | null }> }

/** Make or change a plan. Empty prices stay empty: "price not on file". */
export function PlanForm({ plan }: { plan?: PlanRow }) {
  const a = useAct();
  const [f, setF] = useState({ code: plan?.code ?? '', name: plan?.name ?? '', kind: plan?.kind ?? 'paid', currency: plan?.currency ?? '', base: String(plan?.base_price ?? ''), included: String(plan?.included_requests ?? '0'), over: String(plan?.overage_unit_price ?? ''), policy: plan?.overage_policy ?? 'bill', users: String(plan?.max_users ?? ''), boxes: String(plan?.max_mailboxes ?? ''), days: String(plan?.trial_days ?? '') });
  const [mods, setMods] = useState<Record<string, { included: boolean; addon: string; on: boolean }>>(Object.fromEntries(MODULES.map((m) => { const x = plan?.modules.find((y) => y.module === m); return [m, { on: !!x, included: x?.included ?? true, addon: String(x?.addon_price ?? '') }]; })));
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  return (
    <div data-testid={`plan-form-${plan?.code ?? 'new'}`}>
      <div className="grid-2" style={{ gap: 8 }}>
        <label className="field"><span>Code</span><input className="input" name="code" value={f.code} readOnly={!!plan} onChange={(e) => set('code', e.target.value)} /></label>
        <label className="field"><span>Name</span><input className="input" name="name" value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
        <label className="field"><span>Kind</span><select className="input" name="kind" value={f.kind} onChange={(e) => set('kind', e.target.value)}><option>paid</option><option>trial</option><option>internal</option></select></label>
        <label className="field"><span>Currency (needed with a price)</span><input className="input" name="currency" maxLength={3} value={f.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} /></label>
        <label className="field"><span>Price per month (empty = not on file)</span><input className="input" inputMode="decimal" name="base" value={f.base} onChange={(e) => set('base', e.target.value)} /></label>
        <label className="field"><span>Requests included</span><input className="input" inputMode="numeric" name="included" value={f.included} onChange={(e) => set('included', e.target.value)} /></label>
        <label className="field"><span>Each extra request (empty = not on file)</span><input className="input" inputMode="decimal" name="over" value={f.over} onChange={(e) => set('over', e.target.value)} /></label>
        <label className="field"><span>Past the included</span><select className="input" name="policy" value={f.policy} onChange={(e) => set('policy', e.target.value)}><option value="bill">bill the extra</option><option value="block">hold the extra</option></select></label>
        <label className="field"><span>Most people (empty = no limit)</span><input className="input" inputMode="numeric" name="users" value={f.users} onChange={(e) => set('users', e.target.value)} /></label>
        <label className="field"><span>Most mailboxes (empty = no limit)</span><input className="input" inputMode="numeric" name="boxes" value={f.boxes} onChange={(e) => set('boxes', e.target.value)} /></label>
        <label className="field"><span>Trial days (a trial plan)</span><input className="input" inputMode="numeric" name="days" value={f.days} onChange={(e) => set('days', e.target.value)} /></label>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: '8px 0' }}><legend className="small"><b>Modules</b></legend>
        {MODULES.map((m) => (<div className="actions" key={m}><label className="check"><input type="checkbox" checked={mods[m]!.on} onChange={(e) => setMods({ ...mods, [m]: { ...mods[m]!, on: e.target.checked } })} /> {m}</label>
          {mods[m]!.on && <><label className="check"><input type="checkbox" checked={mods[m]!.included} onChange={(e) => setMods({ ...mods, [m]: { ...mods[m]!, included: e.target.checked } })} /> included (else an add-on)</label>
            <input className="input" style={{ inlineSize: 140 }} inputMode="decimal" placeholder="add-on price" aria-label={`${m} add-on price`} value={mods[m]!.addon} onChange={(e) => setMods({ ...mods, [m]: { ...mods[m]!, addon: e.target.value } })} /></>}</div>))}
      </fieldset>
      <button className="button primary" data-testid="plan-save" onClick={() => a.run(() => post('/operator/plans', { code: f.code, name: f.name, kind: f.kind, currency: f.currency || null, base_price: numOrNull(f.base), included_requests: Number(f.included), overage_unit_price: numOrNull(f.over), overage_policy: f.policy, max_users: numOrNull(f.users), max_mailboxes: numOrNull(f.boxes), trial_days: numOrNull(f.days), modules: MODULES.filter((m) => mods[m]!.on).map((m) => ({ module: m, included: mods[m]!.included, addon_price: numOrNull(mods[m]!.addon) })) }))}>Save plan</button>
      <a.Note />
    </div>
  );
}

export interface Usage { plan: { code: string; name: string; kind: string; status: string } | null; requests: { used: number; included: number | null; overage: number; held: number }; limits: { users: { used: number; max: number | null }; mailboxes: { used: number; max: number | null } }; trial: { ends_at: string | null; seconds_left: number | null; requests_left: number; ended: boolean } | null; prices_on_file: boolean; note: string }
export interface Invoice { id: string; number: string; period_start: string; period_end: string; currency: string | null; subtotal: number | null; incomplete: boolean; status: string }

/** A company's plan, usage, trial and manual invoices. */
export function CompanyBilling({ id, usage, plans, invoices }: { id: string; usage: Usage; plans: Array<{ code: string; name: string; active: boolean }>; invoices: Invoice[] }) {
  const a = useAct();
  const base = `/operator/companies/${id}`;
  const [plan, setPlan] = useState(usage.plan?.code ?? '');
  const [extra, setExtra] = useState<string[]>([]);
  const [ext, setExt] = useState({ days: '0', reqs: '0', reason: '' });
  const [period, setPeriod] = useState('');
  return (
    <div className="stack" data-testid="company-billing">
      <p style={{ margin: 0 }} data-testid="op-plan"><b>{usage.plan ? `${usage.plan.name} (${usage.plan.kind}, ${usage.plan.status})` : 'No plan'}</b> · requests {usage.requests.used}{usage.requests.included != null ? ` of ${usage.requests.included}` : ''}{usage.requests.overage ? ` · ${usage.requests.overage} over` : ''}{usage.requests.held ? ` · ${usage.requests.held} held` : ''} · people {usage.limits.users.used}/{usage.limits.users.max ?? 'no limit'} · mailboxes {usage.limits.mailboxes.used}/{usage.limits.mailboxes.max ?? 'no limit'}</p>
      {usage.note && <p className="small muted">{usage.note}</p>}
      <div className="actions"><label className="field"><span>Put on plan</span><select className="input" name="assign-plan" value={plan} onChange={(e) => setPlan(e.target.value)}><option value="">—</option>{plans.filter((p) => p.active).map((p) => <option key={p.code} value={p.code}>{p.name} ({p.code})</option>)}</select></label>
        {MODULES.map((m) => <label className="check" key={m}><input type="checkbox" checked={extra.includes(m)} onChange={(e) => setExtra(e.target.checked ? [...extra, m] : extra.filter((x) => x !== m))} /> +{m}</label>)}
        <button className="button primary" data-testid="assign" disabled={!plan} onClick={() => a.run(() => post(`${base}/plan`, { plan, extra_modules: extra }), 'Plan set.')}>Set plan</button></div>
      {usage.trial && (
        <div data-testid="trial-box"><p style={{ margin: 0 }}>Trial: {usage.trial.ends_at ? `ends ${usage.trial.ends_at.slice(0, 16).replace('T', ' ')} UTC${usage.trial.ended ? ' (ended)' : ''}` : 'not started (email not confirmed)'} · {usage.trial.requests_left} requests left</p>
          <div className="actions"><input className="input" style={{ inlineSize: 90 }} inputMode="numeric" aria-label="Add days" placeholder="days" value={ext.days} onChange={(e) => setExt({ ...ext, days: e.target.value })} /><input className="input" style={{ inlineSize: 110 }} inputMode="numeric" aria-label="Add requests" placeholder="requests" value={ext.reqs} onChange={(e) => setExt({ ...ext, reqs: e.target.value })} /><input className="input" aria-label="Reason" placeholder="Reason (recorded)" value={ext.reason} onChange={(e) => setExt({ ...ext, reason: e.target.value })} />
            <button className="button" data-testid="extend" onClick={() => a.run(() => post(`${base}/trial/extend`, { add_days: Number(ext.days), add_requests: Number(ext.reqs), reason: ext.reason }), 'Trial extended.')}>Extend</button>
            <ReasonAction label="End trial now" danger path={`${base}/trial/end`} help="Requests are held from now and the erasure clock starts." /></div></div>)}
      <div><h3 style={{ margin: '8px 0' }}>Manual invoices</h3>
        <div className="actions"><input className="input" type="date" aria-label="Period start" data-testid="inv-period" value={period} onChange={(e) => setPeriod(e.target.value)} /><button className="button" data-testid="draft" disabled={!period} onClick={() => a.run(() => post(`${base}/invoices/draft`, { period_start: period }), 'Draft made.')}>Draft the invoice for that period</button></div>
        {invoices.length === 0 ? <p className="small muted">None.</p> : <table data-testid="op-invoices"><thead><tr><th>Number</th><th>Period</th><th>Total</th><th>Status</th><th /></tr></thead><tbody>{invoices.map((i) => (
          <tr key={i.id} data-status={i.status}><td>{i.number}</td><td>{i.period_start} – {i.period_end}</td><td>{i.subtotal == null ? 'price not on file' : `${i.currency} ${i.subtotal}`}{i.incomplete ? ' (incomplete)' : ''}</td><td>{i.status}</td>
            <td className="actions">{i.status === 'draft' && <button className="button" onClick={() => a.run(() => post(`${base}/invoices/${i.id}/issued`, {}), 'Issued.')}>Issue</button>}{i.status === 'issued' && <button className="button" onClick={() => a.run(() => post(`${base}/invoices/${i.id}/paid`, {}), 'Marked paid.')}>Mark paid</button>}{['draft', 'issued'].includes(i.status) && <button className="button" onClick={() => a.run(() => post(`${base}/invoices/${i.id}/void`, {}), 'Voided.')}>Void</button>}</td></tr>))}</tbody></table>}
      </div>
      <a.Note />
    </div>
  );
}
