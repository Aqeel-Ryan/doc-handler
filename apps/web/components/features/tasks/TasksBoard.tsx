'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon, type IconName } from '@/components/ui';
import { uiText } from '@/lib/tr';
import { T, TD, useTr } from '@/components/T';
import { ReassignTask } from '@/components/features/tasks/ReassignTask';

export type TaskTab = 'needs_you' | 'waiting' | 'ready';
export interface BoardTask {
  id: string; module: string; tab: TaskTab; reference: string; client: string | null; title: string; explanation: string;
  route: { origin: string | null; destination: string | null } | null; owner: { user_id: string; name: string; explicit: boolean }; since: string; deadline: string | null; href: string;
  title_code?: string; title_params?: Record<string, string>; explanation_code?: string; explanation_params?: Record<string, string>;
}
export interface TaskActivity { at: string; summary: string; href: string }

const PAGE = 10;
const TABS: Array<{ key: TaskTab; label: string; icon: IconName; note: string }> = [
  { key: 'needs_you', label: uiText('To check'), icon: 'alert', note: uiText('open tasks') },
  { key: 'waiting', label: uiText('Waiting on others'), icon: 'clock', note: uiText('Nothing to do now') },
  { key: 'ready', label: uiText('Ready to send'), icon: 'check', note: uiText('Drafts to read and send') },
];
const EMPTY: Record<TaskTab, string> = { needs_you: uiText('Nothing needs you right now.'), waiting: uiText('You are not waiting on anyone.'), ready: uiText('No message is waiting for you to send.') };
const initials = (s: string) => s.replace(/\(.*?\)/g, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const stamp = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * The Tasks screen: five figures across the top, the three lists as tabs, one quiet row per task (what it is, what to do, who has it), and what happened lately beside it.
 * A task can be handed over by an Owner or Manager, or by the person who has it; the button shows when the row is hovered or focused.
 */
export function TasksBoard({ tasks, counts, activity, meId, canAssign, isManager, people, initialTab }: {
  tasks: BoardTask[]; counts: Record<TaskTab, number>; activity: TaskActivity[]; meId: string; canAssign: boolean; isManager: boolean;
  people: Array<{ id: string; display_name: string }> | undefined; initialTab: TaskTab;
}) {
  const tr = useTr();
  const router = useRouter();
  const [tab, setTab] = useState<TaskTab>(initialTab);
  const [page, setPage] = useState(0);
  const [help, setHelp] = useState(false);
  const [feed, setFeed] = useState(true);
  const [panel, setPanel] = useState(340);
  useEffect(() => { try { const w = Number(localStorage.getItem('marsa.tasks.panel')); if (w) setPanel(Math.min(560, Math.max(260, w))); } catch { /* none saved */ } }, []);
  useEffect(() => { try { localStorage.setItem('marsa.tasks.panel', String(panel)); } catch { /* private window */ } }, [panel]);

  const open = counts.needs_you + counts.waiting + counts.ready;
  const mine = tasks.filter((t) => t.owner.user_id === meId && t.tab !== 'waiting').length;
  const soon = tasks.filter((t) => t.deadline && new Date(t.deadline).getTime() - Date.now() < 3 * 86_400_000).length;
  const shown = tasks.filter((t) => t.tab === tab);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages - 1);
  const slice = shown.slice(at * PAGE, at * PAGE + PAGE);
  const choose = (k: TaskTab) => { setTab(k); setPage(0); };
  const dragStart = (e: React.PointerEvent) => {
    const x0 = e.clientX, w0 = panel; const rtl = document.documentElement.dir === 'rtl';
    const move = (ev: PointerEvent) => setPanel(Math.min(560, Math.max(260, w0 + (x0 - ev.clientX) * (rtl ? -1 : 1))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.style.userSelect = ''; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); document.body.style.userSelect = 'none'; e.preventDefault();
  };
  const rowIcon = (t: BoardTask): IconName => (t.module === 'inbox' ? 'mail' : t.tab === 'waiting' ? 'clock' : t.tab === 'ready' ? 'check' : 'alert');

  return (
    <div className="tk">
      <header className="tk-head">
        <h1><T>Tasks</T></h1>
        <button type="button" className="bk-icon" aria-expanded={help} aria-label={tr('Show how this works')} onClick={() => setHelp(!help)}><Icon name="help" size={18} /></button>
        {help && (
          <div className="tk-help" role="note">
            <b><T>How this works</T></b>
            <p><T>At the top: what is on your desk now. Click a figure to open that list.</T></p>
            <p><T>To check is what needs you. Waiting on others is what someone else has to answer. Ready to send is a message that waits for your approval.</T></p>
            <p><T>Click a task to open it. Hand over passes it to a colleague.</T></p>
          </div>
        )}
      </header>

      <div className="tk-strip">
        {TABS.map((x) => {
          const n = counts[x.key];
          return (
            <button key={x.key} type="button" className="tk-fig" data-tone={x.key} aria-pressed={tab === x.key} onClick={() => choose(x.key)}>
              <Icon name={x.icon} size={20} /><b>{n}</b><span><i><TD>{x.label}</TD></i><small>{x.key === 'needs_you' ? `${open} ${tr('open tasks')}` : x.key === 'ready' && n === 0 ? tr('All sent') : <TD>{x.note}</TD>}</small></span>
            </button>
          );
        })}
        <div className="tk-fig" data-static><Icon name="users" size={20} /><b>{mine}</b><span><i><T>Yours</T></i><small><T>to check or send</T></small></span></div>
        <div className="tk-fig" data-static><Icon name="calendarCheck" size={20} /><b>{soon}</b><span><i><T>Due soon</T></i><small><T>within 3 days</T></small></span></div>
      </div>

      <div className="tk-body" style={{ ['--tk-panel' as string]: feed ? `${panel}px` : '48px' }}>
        <section className="tk-list" aria-label={tr('Tasks')}>
          <div className="tk-tabs" role="tablist">
            {TABS.map((x) => (
              <button key={x.key} role="tab" aria-selected={tab === x.key} data-testid={`tab-${x.key}`} data-tone={x.key} onClick={() => choose(x.key)}>
                <Icon name={x.icon} size={16} /><TD>{x.label}</TD> <span className="tk-count" aria-label={tr('{v0} tasks', { v0: counts[x.key] })}>{counts[x.key]}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 ? <p className="bk-empty"><TD>{EMPTY[tab]}</TD></p> : (
            <ul className="tk-rows">
              {slice.map((t) => {
                const canHand = !!people && (isManager || t.owner.user_id === meId) && canAssign;
                return (
                  <li key={t.id} data-testid="task-row" data-tone={t.tab} onClick={() => router.push(t.href)}>
                    <span className="tk-ic"><Icon name={rowIcon(t)} size={18} /></span>
                    <span className="tk-who"><Link href={t.href} onClick={(e) => e.stopPropagation()} className="tk-ref">{t.reference}</Link><small dir="auto">{t.client ?? (t.route ? `${t.route.origin ?? '?'} → ${t.route.destination ?? '?'}` : '')}</small></span>
                    <span className="tk-what"><b dir="auto">{t.title_code ? <TD vars={t.title_params}>{t.title_code}</TD> : t.title}</b>
                      <small dir="auto">{t.explanation_code ? <TD vars={t.explanation_params}>{t.explanation_code}</TD> : t.explanation}</small></span>
                    <span className="tk-owner" onClick={(e) => e.stopPropagation()}>
                      {canHand && <ReassignTask taskId={t.id} ownerId={t.owner.user_id} people={people!} />}
                      <span className="bk-who" title={`${t.owner.name}${t.owner.explicit ? '' : ` (${tr('default owner')})`}`} aria-label={tr('Owner: {name}', { name: t.owner.name })} style={{ background: `hsl(${hue(t.owner.name)} 38% 42%)` }}>{initials(t.owner.name)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {shown.length > PAGE && (
            <div className="tk-page">
              <span>{at * PAGE + 1}–{Math.min(shown.length, at * PAGE + PAGE)} {tr('of')} {shown.length}</span>
              <button type="button" aria-label={tr('Previous page')} disabled={at === 0} onClick={() => setPage(at - 1)}>‹</button>
              <button type="button" aria-label={tr('Next page')} disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>›</button>
            </div>
          )}
        </section>
        {feed && <div className="bk-split" role="separator" aria-orientation="vertical" aria-label={tr('Width of side panel')} aria-valuenow={panel} aria-valuemin={260} aria-valuemax={560} tabIndex={0} onPointerDown={dragStart}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft') setPanel(Math.min(560, panel + 20)); if (e.key === 'ArrowRight') setPanel(Math.max(260, panel - 20)); }} />}
        <aside className="bk-activity tk-activity" aria-label={tr('Recent activity')} data-closed={feed ? undefined : ''}>
          <button type="button" className="tk-feedhead" aria-expanded={feed} onClick={() => setFeed(!feed)}><span aria-hidden>{feed ? '▾' : '▸'}</span>{feed && <T>Recent activity</T>}<span className="visually-hidden"><T>Recent activity</T></span></button>
          {feed && (activity.length === 0 ? <p className="muted"><T>Nothing has happened yet.</T></p> : <ol>{activity.map((a, i) => <li key={i}><time>{stamp(a.at)}</time><Link href={a.href} dir="auto">{a.summary}</Link></li>)}</ol>)}
        </aside>
      </div>
    </div>
  );
}
