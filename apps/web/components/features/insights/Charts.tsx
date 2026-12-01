'use client';
import { useState } from 'react';
import { T, useTr } from '@/components/T';

export interface Point { week: number; value: number | null }
export type Unit = 'hours' | 'pct' | 'count';
const FORMAT: Record<Unit, (n: number) => string> = {
  hours: (n) => (n < 1 ? `${Math.max(1, Math.round(n * 60))} min` : n < 10 ? `${n.toFixed(1)} h` : `${Math.round(n)} h`),
  pct: (n) => `${Math.round(n)}%`,
  count: (n) => String(Math.round(n)),
};

const W = 300, H = 128, PL = 10, PR = 26, PT = 18, PB = 22;

/** Plain scales for a six-week series: x by position, y from zero to a little above the biggest value, so a bar is always honest and a line never exaggerates. */
function scales(points: Point[], zeroBased: boolean) {
  const vals = points.map((p) => p.value).filter((v): v is number => v != null);
  const hi = vals.length ? Math.max(...vals) : 1;
  const lo = zeroBased ? 0 : vals.length ? Math.min(...vals) : 0;
  const span = Math.max(hi - lo, 1e-9);
  const top = zeroBased ? hi * 1.15 || 1 : hi + span * 0.25;
  const bottom = zeroBased ? 0 : Math.max(0, lo - span * 0.25);
  const x = (i: number) => PL + (i * (W - PL - PR)) / Math.max(points.length - 1, 1);
  const y = (v: number) => PT + (1 - (v - bottom) / Math.max(top - bottom, 1e-9)) * (H - PT - PB);
  return { x, y, base: H - PB, top, bottom };
}

function AsTable({ points, format, label }: { points: Point[]; format: (n: number) => string; label: string }) {
  return (
    <details className="in-table">
      <summary><T>As table</T></summary>
      <table><thead><tr><th scope="col"><T>Week</T></th><th scope="col">{label}</th></tr></thead>
        <tbody>{points.map((p) => <tr key={p.week}><th scope="row">{p.week}</th><td>{p.value == null ? '—' : format(p.value)}</td></tr>)}</tbody></table>
    </details>
  );
}

/** A six-week line: 2px line, 8px markers with a surface ring, the last value labelled, a hover guide with its value. Gaps in the data are gaps in the line. */
export function LineChart({ points, unit, label }: { points: Point[]; unit: Unit; label: string }) {
  const format = FORMAT[unit];
  const tr = useTr();
  const [hover, setHover] = useState<number | null>(null);
  const s = scales(points, false);
  const have = points.map((p, i) => ({ ...p, i })).filter((p): p is { week: number; value: number; i: number } => p.value != null);
  const segs: string[] = [];
  let cur = '';
  points.forEach((p, i) => { if (p.value == null) { if (cur) segs.push(cur); cur = ''; } else cur += `${cur ? 'L' : 'M'}${s.x(i).toFixed(1)},${s.y(p.value).toFixed(1)}`; });
  if (cur) segs.push(cur);
  const lastHave = have.at(-1);
  const near = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W;
    let best: number | null = null, d = 1e9;
    for (const p of have) { const dd = Math.abs(s.x(p.i) - px); if (dd < d) { d = dd; best = p.i; } }
    setHover(best);
  };
  const hv = hover != null ? points[hover] : null;
  return (
    <figure className="in-chart">
      <div className="in-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${have.length ? have.map((p) => `${tr('Week')} ${p.week} ${format(p.value)}`).join(', ') : tr('No data yet')}`} onPointerMove={near} onPointerLeave={() => setHover(null)}>
          {[0.25, 0.6, 1].map((f, k) => <line key={k} x1={PL} x2={W - PR + 6} y1={s.base - f * (s.base - PT)} y2={s.base - f * (s.base - PT)} className="in-grid" />)}
          {segs.map((d, k) => <path key={k} d={d} className="in-line" />)}
          {hover != null && points[hover]?.value != null && <line x1={s.x(hover)} x2={s.x(hover)} y1={PT - 6} y2={s.base} className="in-guide" />}
          {have.map((p) => <circle key={p.i} cx={s.x(p.i)} cy={s.y(p.value)} r={p.i === hover || p === lastHave ? 4.5 : 4} className="in-dot" />)}
          {lastHave && <text x={s.x(lastHave.i)} y={s.y(lastHave.value) - 9} textAnchor="end" className="in-last">{format(lastHave.value)}</text>}
          {points.map((p, i) => <text key={i} x={s.x(i)} y={H - 6} textAnchor="middle" className="in-axis">{p.week}</text>)}
        </svg>
        {have.length === 0 && <p className="in-none"><T>No data yet</T></p>}
        {hv && hv.value != null && <div className="in-tip" style={{ insetInlineStart: `${(s.x(hover!) / W) * 100}%` }}><b>{format(hv.value)}</b><span>{tr('Week')} {hv.week}</span></div>}
      </div>
      <AsTable points={points} format={format} label={label} />
    </figure>
  );
}

/** Six weekly bars on a baseline: rounded data ends, a gap between them, this week in the full colour and earlier weeks lighter, the last value labelled. */
export function BarChart({ points, unit, label }: { points: Point[]; unit: Unit; label: string }) {
  const format = FORMAT[unit];
  const tr = useTr();
  const [hover, setHover] = useState<number | null>(null);
  const s = scales(points, true);
  const bw = ((W - PL - PR) / points.length) * 0.62;
  const any = points.some((p) => p.value != null && p.value > 0);
  return (
    <figure className="in-chart">
      <div className="in-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${any ? points.map((p) => `${tr('Week')} ${p.week} ${p.value == null ? '—' : format(p.value)}`).join(', ') : tr('No data yet')}`} onPointerLeave={() => setHover(null)}>
          {[0.25, 0.6, 1].map((f, k) => <line key={k} x1={PL} x2={W - PR + 6} y1={s.base - f * (s.base - PT)} y2={s.base - f * (s.base - PT)} className="in-grid" />)}
          {points.map((p, i) => {
            const cx = PL + ((i + 0.5) * (W - PL - PR)) / points.length;
            const h = p.value ? Math.max(2, s.base - s.y(p.value)) : 0;
            const r = Math.min(4, bw / 2, h);
            return (
              <g key={i} onPointerEnter={() => setHover(i)}>
                <rect x={cx - (W - PL - PR) / points.length / 2} y={PT - 6} width={(W - PL - PR) / points.length} height={s.base - PT + 6} fill="transparent" />
                {h > 0 && <path d={`M${cx - bw / 2},${s.base} V${s.base - h + r} Q${cx - bw / 2},${s.base - h} ${cx - bw / 2 + r},${s.base - h} H${cx + bw / 2 - r} Q${cx + bw / 2},${s.base - h} ${cx + bw / 2},${s.base - h + r} V${s.base} Z`} className={i === points.length - 1 ? 'in-bar now' : 'in-bar'} data-hover={i === hover ? '' : undefined} />}
                <text x={cx} y={H - 6} textAnchor="middle" className="in-axis">{p.week}</text>
              </g>
            );
          })}
          {points.at(-1)?.value ? <text x={PL + ((points.length - 0.5) * (W - PL - PR)) / points.length} y={s.y(points.at(-1)!.value!) - 6} textAnchor="middle" className="in-last">{format(points.at(-1)!.value!)}</text> : null}
        </svg>
        {!any && <p className="in-none"><T>No data yet</T></p>}
        {hover != null && points[hover] && <div className="in-tip" style={{ insetInlineStart: `${((PL + ((hover + 0.5) * (W - PL - PR)) / points.length) / W) * 100}%` }}><b>{points[hover]!.value == null ? '—' : format(points[hover]!.value!)}</b><span>{tr('Week')} {points[hover]!.week}</span></div>}
      </div>
      <AsTable points={points} format={format} label={label} />
    </figure>
  );
}
