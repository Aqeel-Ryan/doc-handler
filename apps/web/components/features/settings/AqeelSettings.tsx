'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Settings } from '@/lib/types';
import { Card, Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface AqeelUsage { days: number; people: Array<{ userId: string; name: string; calls: number; costUsd: number }> }

/** The assistant's switch and limits (the Admin edits), and how much each person used it: counts and cost, never what was asked. Aqeel is on to start with. */
export function AqeelSettings({ s, canEdit, usage }: { s: Settings; canEdit: boolean; usage: AqeelUsage | null }) {
  const tr = useTr();
  const router = useRouter();
  const [f, setF] = useState({ aqeelEnabled: s.aqeelEnabled !== false, aqeelDailyQuestions: String(s.aqeelDailyQuestions ?? 60), aqeelDailyUsd: String(s.aqeelDailyUsd ?? 0.25), aqeelRetentionDays: String(s.aqeelRetentionDays ?? 30) });
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string | boolean) => { setSaved(null); setF((x) => ({ ...x, [k]: v })); };
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const q = Number(f.aqeelDailyQuestions), usd = Number(f.aqeelDailyUsd.replace(',', '.')), days = Number(f.aqeelRetentionDays);
    if (!(Number.isInteger(q) && q >= 0 && q <= 1000 && usd >= 0 && usd <= 100 && Number.isInteger(days) && days >= 1 && days <= 365)) return setSaved({ ok: false, text: tr('Give whole numbers of questions (0 to 1000) and days (1 to 365), and an amount from 0 to 100 US dollars.') });
    setBusy(true); setSaved(null);
    const r = await apiFetch('/settings/system', json('PATCH', { aqeelEnabled: f.aqeelEnabled, aqeelDailyQuestions: q, aqeelDailyUsd: usd, aqeelRetentionDays: days }));
    setBusy(false);
    if (!r.ok) return setSaved({ ok: false, text: await errorText(r) });
    setSaved({ ok: true, text: tr('Saved') });
    router.refresh();
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="s-aqeel" data-testid="aqeel-settings">
      <h2 id="s-aqeel"><T>Aqeel, the assistant</T></h2>
      <p className="lead"><T>Aqeel answers questions and prepares drafts. It never sends or acts by itself.</T></p>
      <form onSubmit={save} className="stack" noValidate>
        <label className="switch-row">
          <span className="switch"><input type="checkbox" role="switch" name="aqeelEnabled" checked={f.aqeelEnabled} disabled={!canEdit} onChange={(e) => set('aqeelEnabled', e.target.checked)} /><i /></span>
          <span className="switch-text"><b><T>Aqeel is switched on</T></b></span>
        </label>
        <div className="row-2">
          <label className="field"><span><T>Questions per person per day</T></span><input className="input" type="number" min={0} max={1000} dir="ltr" name="aqeelDailyQuestions" value={f.aqeelDailyQuestions} disabled={!canEdit} onChange={(e) => set('aqeelDailyQuestions', e.target.value)} /></label>
          <label className="field"><span><T>Most spent per person per day (US dollars)</T></span><input className="input" inputMode="decimal" dir="ltr" name="aqeelDailyUsd" value={f.aqeelDailyUsd} disabled={!canEdit} onChange={(e) => set('aqeelDailyUsd', e.target.value)} /></label>
          <label className="field"><span><T>Days a conversation is kept</T></span><input className="input" type="number" min={1} max={365} dir="ltr" name="aqeelRetentionDays" value={f.aqeelRetentionDays} disabled={!canEdit} onChange={(e) => set('aqeelRetentionDays', e.target.value)} /></label>
        </div>
        {canEdit && <p style={{ margin: 0 }}><button type="submit" className="button primary" disabled={busy} data-testid="aqeel-save"><T>Save</T></button></p>}
        {saved && <span className={`status-line ${saved.ok ? 'ok' : 'bad'}`} role={saved.ok ? 'status' : 'alert'}><Icon name={saved.ok ? 'check' : 'alert'} size={18} />{saved.text}</span>}
      </form>
      {usage && (
        <div className="stack" data-testid="aqeel-usage">
          <h3><T vars={{ days: usage.days }}>{'Use in the last {days|day}'}</T></h3>
          {usage.people.length === 0 ? <p className="muted"><T>Nobody has used the model yet.</T></p> : (
            <div className="table-wrap">
              <table className="stack-table">
                <thead><tr><th><T>Person</T></th><th><T>Model calls</T></th><th><T>Cost (US dollars)</T></th></tr></thead>
                <tbody>{usage.people.map((p) => <tr key={p.userId}><td data-label={tr('Person')} dir="auto">{p.name}</td><td data-label={tr('Model calls')}>{p.calls}</td><td data-label={tr('Cost (US dollars)')} dir="ltr">{p.costUsd.toFixed(4)}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
