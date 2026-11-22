import { api, t as getT } from '@/lib/api';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

interface Usage {
  plan: { code: string; name: string; kind: string; status: string; currency: string | null; base_price: number | null; overage_unit_price: number | null; overage_policy: string } | null;
  period: { start: string; end: string | null } | null;
  requests: { used: number; included: number | null; overage: number; held: number; excluded: number; by_kind: Record<string, number>; left: number | null };
  limits: { users: { used: number; max: number | null }; mailboxes: { used: number; max: number | null } };
  modules: Array<{ module: string; included: boolean; addon_price: number | null; enabled: boolean }>;
  trial: { ends_at: string | null; seconds_left: number | null; requests_left: number; ended: boolean } | null;
  prices_on_file: boolean; note: string;
}
interface Inv { id: string; number: string; period_start: string; period_end: string; currency: string | null; subtotal: number | null; status: string }

export default async function BillingPage() {
  const [d, u, inv] = await Promise.all([getT(), api<Usage>('/billing/usage'), api<Inv[]>('/billing/invoices')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^bl_/.test(k))) as Record<string, string>;
  const mod = (m: string) => (d as Record<string, string>)[`bl_mod_${m}`] ?? m;
  const pct = u.requests.included ? Math.min(100, Math.round((u.requests.used / u.requests.included) * 100)) : 0;
  const days = u.trial?.seconds_left != null ? Math.ceil(u.trial.seconds_left / 86400) : null;
  return (
    <>
      <div className="page-head"><h1>{t.bl_title}</h1><p dir="auto">{t.bl_intro}</p></div>
      <div className="stack" style={{ maxInlineSize: 760 }}>
        <Card className="card-pad" data-testid="plan-card">
          <h2 className="card-title">{t.bl_plan}</h2>
          {u.plan ? <p style={{ margin: 0 }}><b data-testid="plan-name">{u.plan.name}</b> · {u.plan.kind}{u.plan.status !== 'active' && u.plan.kind !== 'trial' ? ` · ${u.plan.status}` : ''}</p> : <p data-testid="no-plan" style={{ margin: 0 }}>{t.bl_no_plan}</p>}
          {u.note && <p className="small muted" dir="auto" data-testid="plan-note">{u.note}</p>}
          {u.plan && <p className="small muted" style={{ margin: '4px 0 0' }}>{u.plan.overage_policy === 'bill' ? t.bl_policy_bill : t.bl_policy_block}</p>}
          {u.plan && u.prices_on_file && <p className="small" style={{ margin: '4px 0 0' }}>{t.bl_base}: {u.plan.currency} {u.plan.base_price} · {t.bl_overage_price}: {u.plan.currency} {u.plan.overage_unit_price}</p>}
        </Card>
        {u.trial && (
          <Card className="card-pad" data-testid="trial-card">
            <h2 className="card-title">{t.bl_trial}</h2>
            {u.trial.ends_at == null ? <p style={{ margin: 0 }}>{t.bl_trial_not_started}</p> : u.trial.ended ? <p role="alert" style={{ margin: 0 }} dir="auto">{t.bl_trial_ended}</p> : <p style={{ margin: 0 }}>{t.bl_trial_ends}: {u.trial.ends_at.slice(0, 16).replace('T', ' ')} <T>UTC ·</T> {days} {t.bl_trial_left} · {u.trial.requests_left} {t.bl_requests} {t.bl_left}</p>}
          </Card>
        )}
        <Card className="card-pad">
          <h2 className="card-title">{t.bl_requests}</h2>
          <p style={{ margin: 0 }} data-testid="requests-used"><b>{u.requests.used}</b> {t.bl_used}{u.requests.included != null ? <> {t.bl_of} <b>{u.requests.included}</b> {t.bl_included} · {u.requests.left} {t.bl_left}</> : null}</p>
          {u.requests.included != null && <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ blockSize: 8, background: 'var(--line, #ddd)', borderRadius: 4, marginBlock: 8 }}><div style={{ inlineSize: `${pct}%`, blockSize: 8, background: 'var(--accent, #0b5d66)', borderRadius: 4 }} /></div>}
          {u.requests.overage > 0 && <p className="small" data-testid="overage">{u.requests.overage} {t.bl_overage}</p>}
          {u.requests.held > 0 && <p className="small" role="alert" data-testid="held" dir="auto">{u.requests.held} {t.bl_held}</p>}
          {u.requests.excluded > 0 && <p className="small muted" dir="auto">{u.requests.excluded} {t.bl_excluded}</p>}
          {Object.keys(u.requests.by_kind).length > 0 && <p className="small muted">{t.bl_by_kind}: {Object.entries(u.requests.by_kind).map(([k, n]) => `${t[`bl_kind_${k}`] ?? k} ${n}`).join(' · ')}</p>}
        </Card>
        <Card className="card-pad">
          <h2 className="card-title">{t.bl_limits}</h2>
          <p style={{ margin: 0 }}>{t.bl_users}: {u.limits.users.used} / {u.limits.users.max ?? t.bl_unlimited} · {t.bl_mailboxes}: {u.limits.mailboxes.used} / {u.limits.mailboxes.max ?? t.bl_unlimited}</p>
        </Card>
        <Card className="card-pad">
          <h2 className="card-title">{t.bl_modules}</h2>
          <ul style={{ margin: 0 }}>{u.modules.map((m) => <li key={m.module} data-testid="module" data-enabled={m.enabled}>{mod(m.module)}: {m.enabled ? t.bl_on : t.bl_off}{!m.included && m.addon_price != null ? ` (${t.bl_addon}: ${m.addon_price})` : ''}</li>)}</ul>
        </Card>
        <Card className="card-pad">
          <h2 className="card-title">{t.bl_invoices}</h2>
          {inv.length === 0 ? <p className="small muted" style={{ margin: 0 }}>{t.bl_no_invoices}</p> : (
            <table><thead><tr><th>{t.bl_inv_no}</th><th>{t.bl_inv_period}</th><th>{t.bl_inv_total}</th><th>{t.bl_inv_status}</th></tr></thead><tbody>{inv.map((i) => <tr key={i.id}><td>{i.number}</td><td>{i.period_start} – {i.period_end}</td><td>{i.currency} {i.subtotal}</td><td>{i.status}</td></tr>)}</tbody></table>
          )}
        </Card>
      </div>
    </>
  );
}
