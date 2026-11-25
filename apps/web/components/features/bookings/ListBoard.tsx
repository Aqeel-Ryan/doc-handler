'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui';
import { uiText } from '@/lib/tr';
import { flagOf } from '@/lib/flags';
import { T, TD, useTr, useTrD } from '@/components/T';

export type { IconName };

/** What the list needs of a row, whatever it is a row of (a booking, a quote request). Anything else a screen needs for its own wording rides along. */
export interface BoardRowBase {
  id: string; reference: string; client_name: string | null; mode: string | null; direction: string | null; container_type: string | null; container_count: number | null;
  origin: { country: string | null; port: string | null }; destination: { country: string | null; port: string | null };
  stage: string; status: string; todo: boolean; who: string | null; who_id: string | null; changed?: boolean;
}
export interface BoardRow extends BoardRowBase { [k: string]: unknown }
export interface BoardActivity { at: string; summary: string; href: string }
export interface BoardKpi { value: string | number; label: string; note: string; filter?: { stage?: string; status?: string; changed?: boolean } }
/** What makes one screen different from another: its words, its stages and statuses, how a row's status reads, and where a row goes. Labels are marked with uiText where they are written. */
export interface BoardConfig {
  title: string; subtitle: string; refHeader: string; testid: string; idAttr: string; panelKey: string; noRows: string;
  stages: Array<{ key: string; label: string }>;
  statuses: Array<{ key: string; label: string; icon: IconName; tone: string }>;
  filterStatuses: string[];
  /** Quotes: show who each request is allocated to, and the "Mine" and "Unallocated" filters. */
  allocation?: boolean;
  href: (r: BoardRow) => string;
  sub: (r: BoardRow, tr: (t: string) => string, trd: (t: string) => string) => string;
}

const MODE: Record<string, string> = { FCL: uiText('Sea FCL'), LCL: uiText('Sea LCL'), AIR: uiText('Air'), FTL: uiText('Road FTL'), LTL: uiText('Road LTL') };
const DIRECTION: Record<string, string> = { import: uiText('import'), export: uiText('export'), transit: uiText('transit') };
const SORTS = [{ key: 'default', label: uiText('Default order') }, { key: 'status', label: uiText('Status') }, { key: 'who', label: uiText('Who') }] as const;
type SortKey = (typeof SORTS)[number]['key'];

const initials = (s: string | null) => (s ?? '?').replace(/\(.*?\)/g, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
const stamp = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hue = (s: string | null) => { let h = 0; for (const c of s ?? '?') h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

/** A list screen (Bookings, Quotes): a calm list with the numbers that matter above it, filters and sorting on the right of the heading, and what happened lately beside it. */
export function ListBoard({ config, rows, activity, kpis, initial, actions, meId }: { meId?: string; config: BoardConfig; rows: BoardRow[]; activity: BoardActivity[]; kpis: BoardKpi[]; initial: { tab: 'todo' | 'all'; stages: string[]; statuses: string[] }; actions: ReactNode }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [tab, setTab] = useState(initial.tab);
  const [stages, setStages] = useState<Set<string>>(new Set(initial.stages));
  const [statuses, setStatuses] = useState<Set<string>>(new Set(initial.statuses));
  const [customers, setCustomers] = useState<Set<string>>(new Set());
  const [changedOnly, setChangedOnly] = useState(false);
  const [alloc, setAlloc] = useState<'all' | 'mine' | 'unallocated'>('all');
  const [sort, setSort] = useState<SortKey>('default');
  const [menu, setMenu] = useState<'filter' | 'sort' | null>(null);
  const [find, setFind] = useState('');
  const [panel, setPanel] = useState(320);
  const popRef = useRef<HTMLDivElement>(null);
  useEffect(() => { try { const w = Number(localStorage.getItem(config.panelKey)); if (w) setPanel(Math.min(560, Math.max(260, w))); } catch { /* none saved */ } }, []);
  useEffect(() => { try { localStorage.setItem(config.panelKey, String(panel)); } catch { /* private window */ } }, [panel]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !popRef.current?.contains(e.target as Node)) setMenu(null); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [menu]);

  const count = <K extends string>(by: (r: BoardRow) => K | null) => { const m = new Map<K, number>(); for (const r of rows) { const k = by(r); if (k) m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const byStage = useMemo(() => count((r) => r.stage), [rows]);
  const byStatus = useMemo(() => count((r) => (config.filterStatuses.includes(r.status) ? r.status : null)), [rows]);
  const byCustomer = useMemo(() => [...count((r) => r.client_name)].sort((a, b) => a[0].localeCompare(b[0])), [rows]);
  const todoCount = rows.filter((r) => r.todo).length;

  const shown = useMemo(() => {
    let out = rows.filter((r) => (tab === 'all' || r.todo) && (alloc === 'all' || (alloc === 'mine' ? !!meId && (r.allocated_to_id === meId) : !r.allocated_to_id)) && (!stages.size || stages.has(r.stage)) && (!statuses.size || statuses.has(r.status)) && (!customers.size || (r.client_name && customers.has(r.client_name))) && (!changedOnly || r.changed));
    if (sort === 'status') { const order = config.statuses.map((x) => x.key); out = [...out].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status)); }
    if (sort === 'who') out = [...out].sort((a, b) => (a.who ?? '~').localeCompare(b.who ?? '~'));
    return out;
  }, [rows, tab, stages, statuses, customers, changedOnly, sort, alloc]);
  const active = stages.size + statuses.size + customers.size + (changedOnly ? 1 : 0);
  const flip = <X,>(set: Set<X>, set_: (s: Set<X>) => void, v: X) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); set_(n); };
  const clearAll = () => { setStages(new Set()); setStatuses(new Set()); setCustomers(new Set()); setChangedOnly(false); };

  const kind = (r: BoardRow) => [MODE[r.mode ?? ''] ? trd(MODE[r.mode ?? '']!) : r.mode, r.direction ? trd(DIRECTION[r.direction] ?? r.direction) : null].filter(Boolean).join(' ') + (r.container_count && r.container_type ? ` · ${r.container_count} × ${r.container_type}` : r.container_type ? ` · ${r.container_type}` : '');
  const meta = (k: string) => config.statuses.find((x) => x.key === k);
  const fact = (value: string | number, label: string, note: string, onClick: (() => void) | undefined, on: boolean, key: number) => {
    const inner = <><b>{value}</b><span>{label}</span><small>{note}</small></>;
    return onClick ? <button key={key} type="button" className="bk-kpi" aria-pressed={on} onClick={onClick}>{inner}</button> : <div key={key} className="bk-kpi" data-static>{inner}</div>;
  };
  const dragStart = (e: React.PointerEvent) => {
    const x0 = e.clientX, w0 = panel; const rtl = document.documentElement.dir === 'rtl';
    const move = (ev: PointerEvent) => setPanel(Math.min(560, Math.max(260, w0 + (x0 - ev.clientX) * (rtl ? -1 : 1))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.style.userSelect = ''; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); document.body.style.userSelect = 'none'; e.preventDefault();
  };
  const q = find.trim().toLowerCase();
  const custShown = byCustomer.filter(([n]) => !q || n.toLowerCase().includes(q));

  return (
    <div className="bk">
      <header className="bk-head">
        <div><h1><TD>{config.title}</TD></h1><p className="muted"><TD>{config.subtitle}</TD></p></div>
        <div className="bk-tools" ref={popRef}>
          <div className="bk-act">{actions}</div>
          <button type="button" className="bk-icon" aria-haspopup="true" aria-expanded={menu === 'filter'} aria-label={tr('Filter')} data-on={active > 0 ? '' : undefined} onClick={() => setMenu(menu === 'filter' ? null : 'filter')}><Icon name="filter" size={18} />{active > 0 && <span className="bk-dot">{active}</span>}</button>
          <button type="button" className="bk-icon" aria-haspopup="true" aria-expanded={menu === 'sort'} aria-label={`${tr('Sort')}: ${trd(SORTS.find((s) => s.key === sort)!.label)}`} onClick={() => setMenu(menu === 'sort' ? null : 'sort')}><Icon name="sort" size={18} /></button>
          {config.allocation && (
            <div className="bk-tabs" role="group" aria-label={tr('Allocated to')} data-testid="alloc-filter">
              <button type="button" aria-pressed={alloc === 'mine'} data-on={alloc === 'mine' ? '' : undefined} data-testid="alloc-mine" onClick={() => setAlloc(alloc === 'mine' ? 'all' : 'mine')}><T>Mine</T></button>
              <button type="button" aria-pressed={alloc === 'unallocated'} data-on={alloc === 'unallocated' ? '' : undefined} data-testid="alloc-unallocated" onClick={() => setAlloc(alloc === 'unallocated' ? 'all' : 'unallocated')}><T>Unallocated</T></button>
            </div>
          )}
          <div className="bk-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'todo'} data-testid="tab-todo" onClick={() => setTab('todo')}><T>To do</T> <b>{todoCount}</b></button>
            <button role="tab" aria-selected={tab === 'all'} data-testid="tab-all" onClick={() => setTab('all')}><T>All</T> <b>{rows.length}</b></button>
          </div>
          {menu === 'filter' && (
            <div className="bk-pop" role="dialog" aria-label={tr('Filter')}>
              <h3><T>Stage</T></h3>
              {config.stages.map((s) => <label key={s.key}><input type="checkbox" checked={stages.has(s.key)} onChange={() => flip(stages, setStages, s.key)} /><TD>{s.label}</TD><i>{byStage.get(s.key) ?? 0}</i></label>)}
              <h3><T>Status</T></h3>
              {config.filterStatuses.map((k) => <label key={k}><input type="checkbox" checked={statuses.has(k)} onChange={() => flip(statuses, setStatuses, k)} /><TD>{meta(k)?.label ?? k}</TD><i>{byStatus.get(k) ?? 0}</i></label>)}
              <h3><T>Customer</T></h3>
              <input className="bk-find" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={tr('Search customer')} aria-label={tr('Search customer')} />
              <div className="bk-custs">{custShown.map(([n, c]) => <label key={n}><input type="checkbox" checked={customers.has(n)} onChange={() => flip(customers, setCustomers, n)} />{n}<i>{c}</i></label>)}</div>
              {active > 0 && <button type="button" className="bk-clear" onClick={clearAll}><T>Clear filters</T></button>}
            </div>
          )}
          {menu === 'sort' && (
            <div className="bk-pop bk-sortmenu" role="menu">
              {SORTS.map((s) => <button key={s.key} role="menuitemradio" aria-checked={sort === s.key} onClick={() => { setSort(s.key); setMenu(null); }}><TD>{s.label}</TD>{sort === s.key && <Icon name="check" size={16} />}</button>)}
            </div>
          )}
        </div>
      </header>

      <div className="bk-kpis">
        {kpis.map((k, i) => {
          const f = k.filter;
          const on = !!f && ((f.changed && changedOnly) || (f.stage !== undefined && stages.size === 1 && stages.has(f.stage)) || (f.status !== undefined && statuses.size === 1 && statuses.has(f.status)));
          const click = f ? () => { if (f.changed) setChangedOnly(!changedOnly); else if (f.stage !== undefined) setStages(on ? new Set() : new Set([f.stage])); else if (f.status !== undefined) setStatuses(on ? new Set() : new Set([f.status])); setTab('all'); } : undefined;
          return fact(k.value, trd(k.label), trd(k.note), click, on, i);
        })}
      </div>

      <div className="bk-body" style={{ ['--bk-panel' as string]: `${panel}px` }}>
        <div className="bk-tablewrap">
          {shown.length === 0 ? (
            <p className="bk-empty">{rows.length === 0 ? <TD>{config.noRows}</TD> : <T>No booking matches this view.</T>} {active > 0 && <button type="button" className="bk-clear" onClick={clearAll}><T>Clear filters</T></button>}</p>
          ) : (
            <table className="bk-table">
              <thead><tr>
                <th scope="col"><TD>{config.refHeader}</TD></th><th scope="col"><T>Customer</T></th><th scope="col"><T>Route</T></th>
                <th scope="col" aria-sort={sort === 'status' ? 'ascending' : undefined}><button type="button" onClick={() => setSort(sort === 'status' ? 'default' : 'status')}><T>Status</T> <Icon name="sort" size={12} /></button></th>
                <th scope="col" aria-sort={sort === 'who' ? 'ascending' : undefined}><button type="button" onClick={() => setSort(sort === 'who' ? 'default' : 'who')}><T>Who</T> <Icon name="sort" size={12} /></button></th>
                {config.allocation && <th scope="col"><T>Allocated to</T></th>}
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} data-testid={config.testid} {...{ [config.idAttr]: r.id }} data-status={r.status} onClick={() => router.push(config.href(r))}>
                    <td><Link href={config.href(r)} onClick={(e) => e.stopPropagation()} className="bk-ref">{r.reference}</Link><span className="bk-kind">{kind(r)}</span></td>
                    <td dir="auto">{r.client_name ?? tr('Unknown client')}</td>
                    <td><span className="bk-route"><span>{flagOf(r.origin.country)} {r.origin.port ?? '—'}</span><Icon name="arrow" size={14} /><span>{flagOf(r.destination.country)} {r.destination.port ?? '—'}</span></span></td>
                    <td><span className="bk-status" data-status={r.status}><Icon name={meta(r.status)?.icon ?? 'check'} size={16} /><span><b><TD>{meta(r.status)?.label ?? r.status}</TD></b><small dir="auto">{config.sub(r, tr, trd)}</small></span></span></td>
                    <td>{r.who ? <span className="bk-who" title={r.who} style={{ background: `hsl(${hue(r.who)} 38% 42%)` }}>{initials(r.who)}</span> : <span className="muted">—</span>}</td>
                    {config.allocation && <td data-testid="allocated-cell">{r.allocated_to ? <span dir="auto">{String(r.allocated_to)}</span> : <span className="muted"><T>Unallocated</T></span>}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="bk-split" role="separator" aria-orientation="vertical" aria-label={tr('Width of side panel')} aria-valuenow={panel} aria-valuemin={260} aria-valuemax={560} tabIndex={0} onPointerDown={dragStart}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft') setPanel(Math.min(560, panel + 20)); if (e.key === 'ArrowRight') setPanel(Math.max(260, panel - 20)); }} />
        <aside className="bk-activity" aria-label={tr('Activity')}>
          <h2><T>Activity</T></h2>
          {activity.length === 0 ? <p className="muted"><T>Nothing has happened yet.</T></p> : (
            <ol>{activity.map((a, i) => <li key={i}><time>{stamp(a.at)}</time><Link href={a.href} dir="auto">{a.summary}</Link></li>)}</ol>
          )}
        </aside>
      </div>
    </div>
  );
}
