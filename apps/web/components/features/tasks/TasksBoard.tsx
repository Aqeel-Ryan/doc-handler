'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Icon, type IconName } from '@/components/ui';
import { uiText } from '@/lib/tr';
import { T, TD, useTr, useTrD } from '@/components/T';
import { UnlinkedActions } from '@/components/features/tasks/UnlinkedActions';
import { AlertRow, MarkAllRead, type AlertData } from '@/components/features/alerts/Alerts';
import { ReassignTask } from '@/components/features/tasks/ReassignTask';

export type TaskTab = 'needs_you' | 'waiting' | 'ready';
export type Segment = 'review' | 'send' | 'errors' | 'other';
export interface BoardTask {
  id: string; source: string; segment?: Segment; actionable?: boolean; module: string; tab: TaskTab; reference: string; client: string | null; title: string; explanation: string;
  route: { origin: string | null; destination: string | null } | null; owner: { user_id: string; name: string; explicit: boolean }; since: string; deadline: string | null; href: string;
  title_code?: string; title_params?: Record<string, string>; explanation_code?: string; explanation_params?: Record<string, string>;
  alert?: AlertData & { kind: string };
  draft?: { id: string; job_id: string; kind: string; to: string[]; subject: string; body: string; content_hash: string };
  failure?: { reason: string; retry: { method: 'POST'; path: string } | null };
  conflict?: { id: string; field: string; label: string; a: { value: string | null; source: string }; b: { value: string | null; source: string } };
}
export interface TaskActivity { at: string; summary: string; href: string }
export interface SegmentCount { total: number; actionable: number; urgent: number }

const SEGMENTS: Array<{ key: Segment; label: string; icon: IconName; note: string; empty: string }> = [
  { key: 'review', label: uiText('Needs review'), icon: 'eye', note: uiText('Documents and values to confirm or decide'), empty: uiText('Nothing is waiting for you to confirm or decide.') },
  { key: 'send', label: uiText('Needs permission to send'), icon: 'send', note: uiText('Drafts waiting for you to approve'), empty: uiText('No message is waiting for your permission.') },
  { key: 'errors', label: uiText('Errors'), icon: 'alert', note: uiText('Something failed and needs a person'), empty: uiText('Nothing has failed.') },
  { key: 'other', label: uiText('Everything else'), icon: 'clipboardCheck', note: uiText('Jobs, mail, alerts and tasks'), empty: uiText('Nothing else needs you right now.') },
];
const PAGE = 10;
const initials = (s: string) => s.replace(/\(.*?\)/g, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const stamp = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** A draft waiting for permission to send: read exactly what will go out, then Approve (it is sent, once, with the text you read) or Reject (the draft is discarded). */
function DraftRow({ t }: { t: BoardTask }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const d = t.draft!;
  async function act(what: 'approve' | 'reject') {
    if (what === 'reject' && !window.confirm(tr('Reject this draft? It is discarded and nothing is sent.'))) return;
    setBusy(what); setErr(null);
    const r = await apiFetch(`/job-messages/${d.id}/${what === 'approve' ? 'send' : 'discard'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(what === 'approve' ? { content_hash: d.content_hash } : {}) });
    setBusy(null);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <li data-testid="task-row" data-source="draft" data-tone="ready" className="tk-draft">
      <span className="tk-ic"><Icon name="send" size={18} /></span>
      <span className="tk-who"><Link href={t.href} className="tk-ref">{t.reference}</Link><small dir="auto">{t.client ?? ''}</small></span>
      <span className="tk-what"><b dir="auto">{t.title}</b><small dir="auto">{t.explanation}</small></span>
      <span className="tk-owner">
        <button className="button small" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="draft-preview-toggle">{open ? <T>Hide</T> : <T>Preview</T>}</button>
        <button className="button primary small" disabled={!!busy} onClick={() => act('approve')} data-testid="draft-approve"><T>Approve</T></button>
        <button className="button small" disabled={!!busy} onClick={() => act('reject')} data-testid="draft-reject"><T>Reject</T></button>
      </span>
      {open && (
        <div className="tk-extra" data-testid="draft-preview">
          <p className="small muted" dir="auto"><T>To</T> {d.to.join(', ')}</p>
          <p dir="auto"><b>{d.subject}</b></p>
          <pre dir="auto" className="tk-pre">{d.body}</pre>
        </div>
      )}
      {err && <p className="form-error tk-extra" role="alert">{err}</p>}
    </li>
  );
}

/** A failure: why it failed, and a retry only where repeating it is safe. */
function FailureRow({ t }: { t: BoardTask }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  async function retry() {
    setBusy(true); setErr(null);
    const r = await apiFetch(t.failure!.retry!.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setDone(true); router.refresh();
  }
  return (
    <li data-testid="task-row" data-source="failure" data-tone="needs_you" onClick={() => router.push(t.href)}>
      <span className="tk-ic"><Icon name="alert" size={18} /></span>
      <span className="tk-who"><Link href={t.href} onClick={(e) => e.stopPropagation()} className="tk-ref">{t.reference}</Link><small dir="auto">{t.client ?? ''}</small></span>
      <span className="tk-what"><b dir="auto">{t.title_code ? <TD vars={t.title_params}>{t.title_code}</TD> : t.title}</b><small dir="auto" data-testid="failure-reason">{t.failure?.reason ?? t.explanation}</small></span>
      <span className="tk-owner" onClick={(e) => e.stopPropagation()}>
        {t.failure?.retry && <button className="button small" disabled={busy || done} onClick={retry} data-testid="failure-retry">{done ? tr('Queued again') : tr('Try again')}</button>}
        <Link className="button small" href={t.href}><T>Open</T></Link>
      </span>
      {err && <p className="form-error tk-extra" role="alert">{err}</p>}
    </li>
  );
}

/** Two sources disagree on a field: both values and where each came from, settled in one click (keep A, keep B) or by typing the right value. */
function ConflictRow({ t }: { t: BoardTask }) {
  const tr = useTr();
  const router = useRouter();
  const c = t.conflict!;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  async function settle(take: 'current' | 'proposed' | 'edit') {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/hub/conflicts/${c.id}/resolve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(take === 'edit' ? { take, value } : { take }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  const shown = (v: string | null) => v ?? tr('empty');
  return (
    <li data-testid="task-row" data-source="conflict" data-tone={t.tab} onClick={() => router.push(t.href)}>
      <span className="tk-ic"><Icon name="alert" size={18} /></span>
      <span className="tk-who"><Link href={t.href} onClick={(e) => e.stopPropagation()} className="tk-ref">{t.reference}</Link><small dir="auto">{t.client ?? ''}</small></span>
      <span className="tk-what"><b dir="auto">{t.title_code ? <TD vars={t.title_params}>{t.title_code}</TD> : t.title}</b><small dir="auto">{t.explanation}</small></span>
      <span className="tk-owner" onClick={(e) => e.stopPropagation()}>
        <button className="button small" disabled={busy} onClick={() => settle('current')} data-testid="conflict-keep-a" title={c.a.source}>{tr('Keep A: {v}', { v: shown(c.a.value) })}</button>
        <button className="button small" disabled={busy} onClick={() => settle('proposed')} data-testid="conflict-keep-b" title={c.b.source}>{tr('Keep B: {v}', { v: shown(c.b.value) })}</button>
        <button className="button small" disabled={busy} onClick={() => setEditing(!editing)} aria-expanded={editing} data-testid="conflict-edit"><T>Edit</T></button>
        <span className="bk-who" title={t.owner.name} aria-label={tr('Owner: {name}', { name: t.owner.name })} style={{ background: `hsl(${hue(t.owner.name)} 38% 42%)` }}>{initials(t.owner.name)}</span>
      </span>
      {editing && (
        <div className="tk-extra" onClick={(e) => e.stopPropagation()}>
          <input aria-label={tr('The right value')} dir="auto" value={value} onChange={(e) => setValue(e.target.value)} data-testid="conflict-value" />
          <button className="button primary small" disabled={busy || !value.trim()} onClick={() => settle('edit')} data-testid="conflict-save"><T>Save</T></button>
        </div>
      )}
      {err && <p className="form-error tk-extra" role="alert">{err}</p>}
    </li>
  );
}

/**
 * The Tasks screen: four segments with live counts (Needs review, Needs permission to send, Errors, Everything else), each showing only what the person's role may see. The segment with the most urgent
 * items opens first. A row links straight to its item. Alerts live here too (in Everything else, with Mark read and Restore), so nothing has to be looked for in two places.
 */
export function TasksBoard({ tasks, segments, activity, meId, canAssign, isManager, people, initial, zone, t }: {
  tasks: BoardTask[]; segments: Record<Segment, SegmentCount>; activity: TaskActivity[]; meId: string; canAssign: boolean; isManager: boolean;
  people: Array<{ id: string; display_name: string }> | undefined; initial: Segment; zone: string; t: Record<string, string>;
}) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [seg, setSeg] = useState<Segment>(initial);
  const [page, setPage] = useState(0);
  const [help, setHelp] = useState(false);
  const [feed, setFeed] = useState(false);   // the recent-activity panel is one click away, not on screen
  const [showRead, setShowRead] = useState(false);
  const [panel, setPanel] = useState(340);
  useEffect(() => { try { const w = Number(localStorage.getItem('marsa.tasks.panel')); if (w) setPanel(Math.min(560, Math.max(260, w))); } catch { /* none saved */ } }, []);
  useEffect(() => { try { localStorage.setItem('marsa.tasks.panel', String(panel)); } catch { /* private window */ } }, [panel]);
  // The counts are live: the screen reads itself again every half minute (and when the window comes back into view).
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') router.refresh(); };
    const id = window.setInterval(again, 30_000);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', again); };
  }, [router]);

  const inSeg = tasks.filter((x) => (x.segment ?? 'other') === seg);
  const shown = inSeg.filter((x) => showRead || !(x.source === 'alert' && x.alert?.read_at));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages - 1);
  const slice = shown.slice(at * PAGE, at * PAGE + PAGE);
  const choose = (k: Segment) => { setSeg(k); setPage(0); window.history.replaceState(null, '', `/tasks?segment=${k}`); };
  const meta = SEGMENTS.find((s) => s.key === seg)!;
  const unreadAlerts = tasks.filter((x) => x.source === 'alert' && !x.alert?.read_at).length;
  const dragStart = (e: React.PointerEvent) => {
    const x0 = e.clientX, w0 = panel; const rtl = document.documentElement.dir === 'rtl';
    const move = (ev: PointerEvent) => setPanel(Math.min(560, Math.max(260, w0 + (x0 - ev.clientX) * (rtl ? -1 : 1))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.style.userSelect = ''; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); document.body.style.userSelect = 'none'; e.preventDefault();
  };

  return (
    <div className="tk">
      <header className="tk-head">
        <h1><T>Tasks</T></h1>
        <button type="button" className="bk-icon" style={{ marginInlineStart: 'auto' }} aria-pressed={feed} aria-label={tr('Recent activity')} title={tr('Recent activity')} data-testid="activity-toggle" onClick={() => setFeed(!feed)}><Icon name="clock" size={18} /></button>
        <button type="button" className="bk-icon" aria-expanded={help} aria-label={tr('Show how this works')} onClick={() => setHelp(!help)}><Icon name="help" size={18} /></button>
        {help && (
          <div className="tk-help" role="note">
            <b><T>How this works</T></b>
            <p><T>The four figures are what is on your desk. The big number is what needs you; click one to open its list.</T></p>
            <p><T>Needs permission to send holds every draft waiting for you: read it, then Approve to send or Reject to discard. Errors say why something failed.</T></p>
            <p><T>Alerts are in Everything else. Click a row to open its item.</T></p>
          </div>
        )}
      </header>

      <div className="tk-strip" role="tablist" aria-label={tr('Tasks')} data-testid="segments">
        {SEGMENTS.map((x) => {
          const c = segments[x.key];
          return (
            <button key={x.key} type="button" role="tab" className="tk-fig" data-tone={x.key} data-testid={`segment-${x.key}`} aria-selected={seg === x.key} onClick={() => choose(x.key)}>
              <Icon name={x.icon} size={20} /><b data-testid={`count-${x.key}`}>{c.actionable}</b>
              <span><i><TD>{x.label}</TD></i><small>{c.total > c.actionable ? tr('{n} in all', { n: c.total }) : <TD>{x.note}</TD>}</small></span>
            </button>
          );
        })}
      </div>

      <div className="tk-body" style={{ ['--tk-panel' as string]: `${panel}px` }} data-activity={feed ? 'on' : 'off'}>
        <section className="tk-list" aria-label={trd(meta.label)}>
          {seg === 'other' && (
            <div className="tk-listhead"><span className="muted small">{unreadAlerts > 0 ? tr('{n} unread alerts', { n: unreadAlerts }) : ''}</span>
              <span className="actions">
                <button type="button" className="button small" aria-pressed={showRead} onClick={() => setShowRead(!showRead)} data-testid="show-read">{showRead ? tr('Hide read alerts') : tr('Show read alerts')}</button>
                <MarkAllRead disabled={unreadAlerts === 0} label={t.al_mark_all ?? tr('Mark all as read')} />
              </span></div>
          )}
          {shown.length === 0 ? <p className="bk-empty" data-testid="segment-empty"><TD>{meta.empty}</TD></p> : (
            <ul className="tk-rows">
              {slice.map((x) => {
                if (x.source === 'draft') return <DraftRow key={x.id} t={x} />;
                if (x.source === 'failure') return <FailureRow key={x.id} t={x} />;
                if (x.conflict) return <ConflictRow key={x.id} t={x} />;
                if (x.source === 'alert' && x.alert) return <AlertRow key={x.id} a={{ ...x.alert, data: x.alert.data as AlertData['data'] }} zone={zone} t={t} />;
                const canHand = !!people && ['finding', 'review', 'triage', 'job'].includes(x.source) && (isManager || x.owner.user_id === meId) && canAssign;
                return (
                  <li key={x.id} data-testid="task-row" data-source={x.source} data-tone={x.actionable === false || x.tab === 'waiting' ? 'waiting' : x.tab} onClick={() => router.push(x.href)}>
                    <span className="tk-ic"><Icon name={x.module === 'inbox' ? 'mail' : x.tab === 'waiting' ? 'clock' : 'alert'} size={18} /></span>
                    <span className="tk-who"><Link href={x.href} onClick={(e) => e.stopPropagation()} className="tk-ref">{x.reference}</Link><small dir="auto">{x.client ?? (x.route ? `${x.route.origin ?? '?'} → ${x.route.destination ?? '?'}` : '')}</small></span>
                    <span className="tk-what"><b dir="auto">{x.title_code ? <TD vars={x.title_params}>{x.title_code}</TD> : x.title}</b>
                      <small dir="auto">{x.explanation_code ? <TD vars={x.explanation_params}>{x.explanation_code}</TD> : x.explanation}</small></span>
                    <span className="tk-owner" onClick={(e) => e.stopPropagation()}>
                      {x.id.startsWith('unlinked:') && <UnlinkedActions shipmentId={x.id.slice('unlinked:'.length)} />}
                      {x.source === 'task' && <button className="button small" data-testid="task-done" onClick={async () => { await apiFetch(`/tasks/${x.id}/done`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); router.refresh(); }}><T>Done</T></button>}
                      {canHand && <ReassignTask taskId={x.id} ownerId={x.owner.user_id} people={people!} />}
                      <span className="bk-who" title={`${x.owner.name}${x.owner.explicit ? '' : ` (${tr('default owner')})`}`} aria-label={tr('Owner: {name}', { name: x.owner.name })} style={{ background: `hsl(${hue(x.owner.name)} 38% 42%)` }}>{initials(x.owner.name)}</span>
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
        {feed && (
          <aside className="bk-activity tk-activity" aria-label={tr('Recent activity')}>
            <h2><T>Recent activity</T></h2>
            {activity.length === 0 ? <p className="muted"><T>Nothing has happened yet.</T></p> : <ol>{activity.map((a, i) => <li key={i}><time>{stamp(a.at)}</time><Link href={a.href} dir="auto">{a.summary}</Link></li>)}</ol>}
          </aside>
        )}
      </div>
    </div>
  );
}
