'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

interface Rule { id: string; client_name: string | null; partner_name: string | null; mode: string | null; origin_country: string | null; origin_key: string | null; destination_country: string | null; destination_key: string | null; margin_pct: number; note: string | null; active: boolean }
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function MarginRules({ t, rules, clients, partners, canManage }: { t: Record<string, string>; rules: Rule[]; clients: Array<{ id: string; name: string }>; partners: Array<{ id: string; name: string }>; canManage: boolean }) {
  const router = useRouter();
  const [f, setF] = useState({ client_id: '', partner_id: '', mode: '', from: '', to: '', margin_pct: '', note: '' });
  const [err, setErr] = useState<string | null>(null);
  const place = (v: string) => (/^[A-Za-z]{2}$/.test(v.trim()) ? { country: v.trim().toUpperCase() } : v.trim() ? { port: v.trim() } : {});
  return (
    <>
      <Card className="card-pad" style={{ marginBlockEnd: 16 }}>
        {rules.length === 0 ? <p data-testid="no-rules">{t.mr_none}</p> : (
          <table><tbody>{rules.map((r) => (
            <tr key={r.id} data-testid="margin-rule" data-active={r.active}>
              <td dir="auto">{r.client_name ?? t.mr_any}</td><td dir="auto">{r.partner_name ?? t.mr_any}</td><td>{r.mode ?? t.mr_any}</td>
              <td>{r.origin_key ?? r.origin_country ?? t.mr_any} → {r.destination_key ?? r.destination_country ?? t.mr_any}</td><td><b>{r.margin_pct}%</b></td><td dir="auto">{r.note}</td><td>{r.active ? t.mr_on : t.mr_off}</td>
              <td>{canManage && <button className="button" onClick={async () => { await post(`/margin-rules/${r.id}/active`, { active: !r.active }); router.refresh(); }}>{r.active ? t.mr_switch_off : t.mr_switch_on}</button>}</td>
            </tr>))}</tbody></table>
        )}
      </Card>
      {canManage && (
        <Card className="card-pad">
          <div className="grid-2" style={{ gap: 8 }}>
            <label className="field"><span>{t.mr_customer}</span><select className="input" name="rule-client" value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}><option value="">{t.mr_any}</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="field"><span>{t.mr_line}</span><select className="input" name="rule-partner" value={f.partner_id} onChange={(e) => setF({ ...f, partner_id: e.target.value })}><option value="">{t.mr_any}</option>{partners.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="field"><span>{t.mr_mode}</span><select className="input" name="rule-mode" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="">{t.mr_any}</option><option value="FCL"><T>FCL</T></option><option value="LCL"><T>LCL</T></option><option value="AIR"><T>AIR</T></option><option value="FTL"><T>FTL</T></option><option value="LTL"><T>LTL</T></option></select></label>
            <label className="field"><span>{t.mr_pct}</span><input className="input" name="rule-pct" inputMode="decimal" value={f.margin_pct} onChange={(e) => setF({ ...f, margin_pct: e.target.value })} /></label>
            <label className="field"><span>{t.mr_from}</span><input className="input" name="rule-from" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
            <label className="field"><span>{t.mr_to}</span><input className="input" name="rule-to" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
            <label className="field"><span>{t.mr_note}</span><input className="input" name="rule-note" dir="auto" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
          </div>
          <div className="actions" style={{ marginBlockStart: 8 }}><button className="button primary" data-testid="add-rule" onClick={async () => {
            setErr(null);
            const a = place(f.from), b = place(f.to);
            const r = await post('/margin-rules', { client_id: f.client_id || null, partner_id: f.partner_id || null, mode: f.mode || null, origin_country: a.country ?? null, origin_port: a.port ?? null, destination_country: b.country ?? null, destination_port: b.port ?? null, margin_pct: Number(f.margin_pct), note: f.note || null });
            if (!r.ok) return setErr(await errorText(r));
            setF({ client_id: '', partner_id: '', mode: '', from: '', to: '', margin_pct: '', note: '' });
            router.refresh();
          }}>{t.mr_add}</button></div>
          {err && <p className="form-error" role="alert">{err}</p>}
        </Card>
      )}
    </>
  );
}
