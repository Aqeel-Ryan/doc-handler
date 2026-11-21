'use client';
import { useState } from 'react';
import { computeDnD, type Tier } from '@/lib/tools/demurrage';
import { tt, type L } from '@/lib/tools/text';

interface Row { from: string; to: string; rate: string }
export function DemurrageCalc({ l }: { l: L }) {
  const t = tt(l);
  const [f, setF] = useState({ start: '', end: '', free: '3', containers: '1', currency: 'USD', count: 'calendar' as 'calendar' | 'working', weekend: '5,6' });
  const [rows, setRows] = useState<Row[]>([{ from: '1', to: '3', rate: '' }, { from: '4', to: '', rate: '' }]);
  const [out, setOut] = useState<ReturnType<typeof computeDnD> | null>(null);
  const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const run = () => {
    const tiers: Tier[] = rows.filter((r) => r.from.trim() || r.rate.trim()).map((r) => ({ fromDay: Number(r.from), toDay: r.to.trim() ? Number(r.to) : null, ratePerDay: Number(r.rate) }));
    setOut(computeDnD({ start: f.start, end: f.end, freeDays: Number(f.free), countDays: f.count, weekend: f.weekend.split(',').map(Number), containers: Number(f.containers), tiers, currency: f.currency }));
  };
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  return (
    <div>
      <div className="grid-2" style={{ gap: 8 }}>
        <label className="field"><span>{t.dnd_start}</span><input className="input" type="date" name="start" data-testid="dnd-start" value={f.start} onChange={(e) => set('start', e.target.value)} /></label>
        <label className="field"><span>{t.dnd_end}</span><input className="input" type="date" name="end" data-testid="dnd-end" value={f.end} onChange={(e) => set('end', e.target.value)} /></label>
        <label className="field"><span>{t.dnd_free}</span><input className="input" inputMode="numeric" name="free" data-testid="dnd-free" value={f.free} onChange={(e) => set('free', e.target.value)} /></label>
        <label className="field"><span>{t.dnd_containers}</span><input className="input" inputMode="numeric" name="containers" data-testid="dnd-containers" value={f.containers} onChange={(e) => set('containers', e.target.value)} /></label>
        <label className="field"><span>{t.dnd_currency}</span><input className="input" maxLength={3} name="currency" value={f.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} /></label>
        <label className="field"><span>{t.dnd_count}</span><select className="input" name="count" data-testid="dnd-count" value={f.count} onChange={(e) => set('count', e.target.value)}><option value="calendar">{t.dnd_cal}</option><option value="working">{t.dnd_work}</option></select></label>
        {f.count === 'working' && <label className="field"><span>{t.dnd_weekend}</span><select className="input" name="weekend" value={f.weekend} onChange={(e) => set('weekend', e.target.value)}><option value="5,6">{t.dnd_wk_fs}</option><option value="6,0">{t.dnd_wk_ss}</option></select></label>}
      </div>
      <h3 style={{ margin: '12px 0 4px' }}>{t.dnd_tiers}</h3>
      {rows.map((r, i) => (
        <div className="actions" key={i} style={{ marginBlockEnd: 6 }}>
          <input className="input" inputMode="numeric" aria-label={t.dnd_from} placeholder={t.dnd_from} name={`from-${i}`} data-testid={`tier-from-${i}`} value={r.from} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} style={{ inlineSize: 110 }} />
          <input className="input" inputMode="numeric" aria-label={t.dnd_to} placeholder={t.dnd_to} name={`to-${i}`} data-testid={`tier-to-${i}`} value={r.to} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} style={{ inlineSize: 190 }} />
          <input className="input" inputMode="decimal" aria-label={t.dnd_rate} placeholder={t.dnd_rate} name={`rate-${i}`} data-testid={`tier-rate-${i}`} value={r.rate} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} style={{ inlineSize: 130 }} />
          {rows.length > 1 && <button className="button" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{t.dnd_remove}</button>}
        </div>))}
      <div className="actions">
        <button className="button" onClick={() => setRows([...rows, { from: String((Number(rows.at(-1)?.to || rows.at(-1)?.from || 0) || 0) + 1), to: '', rate: '' }])}>{t.dnd_add}</button>
        <button className="button primary" data-testid="dnd-calc" onClick={run}>{t.dnd_calc}</button>
      </div>
      {out && !out.ok && <p className="form-error" role="alert" data-testid="dnd-error">{t[({ dates: 'e_dates', order: 'e_order', free: 'e_free', containers: 'e_containers', tiers: 'e_tiers', tier: 'e_tier', overlap: 'e_overlap' } as const)[out.error as 'dates']]}</p>}
      {out?.ok && (
        <div data-testid="dnd-result" style={{ marginBlockStart: 12 }}>
          <p style={{ margin: 0 }}>{t.dnd_days_used}: <b data-testid="dnd-used">{out.result.daysUsed}</b> · {t.dnd_chargeable}: <b data-testid="dnd-chargeable">{out.result.chargeableDays}</b></p>
          <table style={{ marginBlock: 8 }}><thead><tr><th>{t.dnd_breakdown}</th><th>{t.dnd_rate}</th><th /></tr></thead><tbody>{out.result.breakdown.map((b) => <tr key={b.fromDay}><td>{b.fromDay}–{b.toDay} ({b.days})</td><td>{money(b.ratePerDay, out.result.currency)}</td><td>{money(b.amount, out.result.currency)}</td></tr>)}</tbody></table>
          <p style={{ margin: 0 }}>{t.dnd_per}: <b data-testid="dnd-per">{money(out.result.perContainer, out.result.currency)}</b> · {t.dnd_total}: <b data-testid="dnd-total">{money(out.result.total, out.result.currency)}</b></p>
          {out.result.warnings.map((w) => <p key={w} className="small" role="alert">{w === 'uncovered_days' ? t.w_uncovered : t.w_first}</p>)}
        </div>)}
    </div>
  );
}
