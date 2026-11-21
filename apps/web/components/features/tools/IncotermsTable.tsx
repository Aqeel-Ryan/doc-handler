'use client';
import { useState } from 'react';
import { INCOTERMS } from '@/lib/tools/incoterms';
import { tt, type L } from '@/lib/tools/text';

export function IncotermsTable({ l }: { l: L }) {
  const t = tt(l);
  const [mode, setMode] = useState<'all' | 'any' | 'sea'>('all');
  const rows = INCOTERMS.filter((i) => mode === 'all' || i.modes === mode);
  const who = (p: 'seller' | 'buyer') => <span data-who={p} className={`pill ${p === 'seller' ? 'pill-seller' : ''}`}>{t[p]}</span>;
  return (
    <div>
      <div className="actions tools-noprint" style={{ marginBlockEnd: 12 }}>
        <label className="field"><span>{t.inc_filter}</span>
          <select className="input" name="inc-filter" data-testid="inc-filter" value={mode} onChange={(e) => setMode(e.target.value as 'all' | 'any' | 'sea')}>
            <option value="all">{t.inc_all}</option><option value="any">{t.inc_any}</option><option value="sea">{t.inc_sea}</option>
          </select></label>
        <button className="button" data-testid="print" onClick={() => window.print()}>{t.print}</button>
      </div>
      <table data-testid="incoterms" className="inc-table">
        <thead><tr><th>{t.inc_rule}</th><th>{t.inc_modes}</th><th>{t.inc_risk}</th><th>{t.inc_export}</th><th>{t.inc_carriage}</th><th>{t.inc_ins}</th><th>{t.inc_unload}</th><th>{t.inc_import}</th></tr></thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.code} data-testid="incoterm" data-code={i.code}>
              <td><b dir="ltr">{i.code}</b><div className="small">{l === 'ar' ? i.ar : i.en}</div></td>
              <td>{i.modes === 'any' ? t.inc_any_mode : t.inc_sea_mode}</td>
              <td className="small" dir="auto">{i.risk[l]}<div className="muted" style={{ marginBlockStart: 4 }}><b>{t.inc_note}:</b> {i.note[l]}</div></td>
              <td>{who(i.exportClearance)}</td><td>{who(i.mainCarriage)}</td>
              <td>{i.insurance === 'seller_minimum' ? <span data-who="seller" className="pill pill-seller">{t.ins_seller}</span> : <span className="muted">{t.ins_none}</span>}</td>
              <td>{who(i.unloadingAtDestination)}</td><td>{who(i.importClearance)}</td>
            </tr>))}
        </tbody>
      </table>
    </div>
  );
}
