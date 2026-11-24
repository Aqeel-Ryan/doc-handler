'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

interface Rule { id: string; name: string; doc_type: string; anchor_kind: string; hours_before: number; direction: string; chase: boolean; enabled: boolean; example: boolean; hits: number }
const post = (p: string, b: unknown) => apiFetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

export function DeadlineRules({ rules, types, t }: { rules: Rule[]; types: Array<[string, string]>; t: Record<string, string> }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({ name: '', doc_type: types[0]?.[0] ?? 'vgm_declaration', anchor_kind: 'vgm_cutoff', hours_before: '24', direction: 'any', chase: true });
  return (
    <div className="stack" style={{ maxInlineSize: 900 }}>
      <Card className="card-pad">
        <div className="table-wrap"><table data-testid="rules"><thead><tr><th>{t.ed_name}</th><th>{t.ed_doc}</th><th>{t.ed_anchor}</th><th>{t.ed_hours}</th><th>{t.ed_dir}</th><th>{t.ed_hits}</th><th>{t.ed_on}</th></tr></thead>
          <tbody>{rules.map((r) => (
            <tr key={r.id} data-testid="rule" data-enabled={r.enabled}>
              <td dir="auto">{r.name}{r.example && <span className="pill"> {t.ed_example}</span>}</td><td>{types.find(([k]) => k === r.doc_type)?.[1] ?? r.doc_type}</td><td dir="ltr">{r.anchor_kind}</td><td>{r.hours_before}</td><td>{t[`ed_${r.direction}`]}</td><td>{r.hits}</td>
              <td><input type="checkbox" aria-label={r.name} data-testid={`toggle-${r.id}`} checked={r.enabled} onChange={async (e) => { const x = await post(`/doc-deadlines/${r.id}`, { enabled: e.target.checked }); if (!x.ok) setErr(await errorText(x)); router.refresh(); }} /></td>
            </tr>))}</tbody></table></div>
      </Card>
      <Card className="card-pad">
        <h2 className="card-title">{t.ed_add}</h2>
        <div className="grid-2" style={{ gap: 8 }}>
          <label className="field"><span>{t.ed_name}</span><input className="input" dir="auto" name="rule-name" data-testid="rule-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field"><span>{t.ed_doc}</span><select className="input" name="rule-doc" value={f.doc_type} onChange={(e) => setF({ ...f, doc_type: e.target.value })}>{types.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field"><span>{t.ed_anchor}</span><input className="input" dir="ltr" name="rule-anchor" title={t.ed_anchor_hint} value={f.anchor_kind} onChange={(e) => setF({ ...f, anchor_kind: e.target.value })} /></label>
          <label className="field"><span>{t.ed_hours}</span><input className="input" inputMode="numeric" name="rule-hours" value={f.hours_before} onChange={(e) => setF({ ...f, hours_before: e.target.value })} /></label>
          <label className="field"><span>{t.ed_dir}</span><select className="input" name="rule-dir" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="any">{t.ed_any}</option><option value="import">{t.ed_import}</option><option value="export">{t.ed_export}</option></select></label>
          <label className="check"><input type="checkbox" checked={f.chase} onChange={(e) => setF({ ...f, chase: e.target.checked })} /> {t.ed_chase}</label>
        </div>
        <p className="small muted">{t.ed_anchor_hint}</p>
        <button className="button primary" data-testid="rule-save" onClick={async () => { setErr(null); const r = await post('/doc-deadlines', { ...f, hours_before: Number(f.hours_before) }); if (!r.ok) return setErr(await errorText(r)); router.refresh(); setF({ ...f, name: '' }); }}>{t.ed_save}</button>
        {err && <p className="form-error" role="alert">{err}</p>}
      </Card>
    </div>
  );
}
