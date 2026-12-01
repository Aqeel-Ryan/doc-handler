'use client';
import { useCallback, useEffect, useState } from 'react';
import { Icon, StatusPill } from '@/components/ui';
import { T, useLang, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

interface Item {
  id: string; doc_type: string; label: string; status: 'not_requested' | 'requested' | 'promised' | 'received' | 'received_problem' | 'not_needed';
  requested_at: string | null; promised_by: string | null; promise_quote: string | null; received_at: string | null; received_via: string | null;
  next_followup_at: string | null; followup_count: number; paused_until: string | null; paused_reason: string | null; escalated_at: string | null;
}
interface View { items: Item[]; received: number; total: number; nextReminder: string | null; followup: { hold_reason: string | null; hold_until: string | null; stopped_reason: string | null } | null }

/**
 * The job's document checklist, on its Documents step: one line per document (received on…, promised by…, waiting since…, next reminder…), what the customer said on hover,
 * and the actions in a More menu. The header says how many are in and when the next reminder is due. A person works the list; MARSA only drafts the reminders.
 */
export function DocumentChecklist({ jobId, canWork }: { jobId: string; canWork: boolean }) {
  const tr = useTr();
  const lang = useLang();
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ id: string; kind: 'promise' | 'pause' } | null>(null);
  const [day, setDay] = useState('');
  const load = useCallback(async () => { const r = await apiFetch(`/jobs/${jobId}/checklist`); if (r.ok) setV(await r.json()); }, [jobId]);
  useEffect(() => { load().catch(() => undefined); }, [load]);
  const when = (iso: string) => new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const act = async (id: string, body: Record<string, unknown>) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/checklist/items/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setEdit(null); setDay(''); await load();
  };
  const request = async () => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/checklist/request`, { method: 'POST' });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    await load();
  };
  if (!v || v.items.length === 0) return null;

  const line = (i: Item): string => {
    switch (i.status) {
      case 'received': return tr('Received {date}', { date: i.received_at ? when(i.received_at) : '' });
      case 'received_problem': return tr('Received, but it could not be used. Ask for it again.');
      case 'promised': return tr('Promised by {date}', { date: i.promised_by ? when(`${i.promised_by}T12:00:00Z`) : '' });
      case 'not_needed': return tr('Not needed');
      case 'not_requested': return tr('Not asked for yet');
      default:
        if (i.paused_until && new Date(i.paused_until) > new Date()) return tr('Waiting since {date}, reminders paused', { date: i.requested_at ? when(i.requested_at) : '' });
        return i.next_followup_at ? tr('Waiting since {date}, next reminder {next}', { date: i.requested_at ? when(i.requested_at) : '', next: when(i.next_followup_at) }) : tr('Waiting since {date}', { date: i.requested_at ? when(i.requested_at) : '' });
    }
  };
  const tone = (s: Item['status']) => (s === 'received' ? 'ok' : s === 'not_needed' ? 'neutral' : s === 'received_problem' ? 'need' : 'wait');
  const notAsked = v.items.filter((i) => i.status === 'not_requested').length;
  const stopped = v.followup?.stopped_reason || (v.followup?.hold_reason ? v.followup.hold_reason : null);

  return (
    <section className="panel" data-testid="doc-checklist">
      <h2><T>Documents to collect</T></h2>
      <div className="body">
        <p className="secondary" style={{ marginBlockStart: 0 }} data-testid="checklist-header">
          {tr('{n} of {total} received', { n: v.received, total: v.total })}
          {v.nextReminder && !stopped ? ` · ${tr('next reminder {next}', { next: when(v.nextReminder) })}` : ''}
          {stopped ? ` · ${tr('reminders are on hold until a person decides')}` : ''}
        </p>
        <ul className="plain" style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
          {v.items.map((i) => (
            <li key={i.id} data-testid="checklist-item" data-doc={i.doc_type} data-status={i.status} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <StatusPill tone={tone(i.status)} icon={i.status === 'received' ? 'check' : i.status === 'received_problem' ? 'alert' : 'clock'}>{i.label}</StatusPill>
              <span className="secondary" title={i.promise_quote ?? undefined} data-testid="checklist-line">{line(i)}</span>
              {canWork && i.status !== 'received' && i.status !== 'not_needed' && (
                <details className="disclosure" style={{ marginInlineStart: 'auto' }}>
                  <summary aria-label={tr('More')}><Icon name="more" size={18} /></summary>
                  <div className="actions" style={{ flexWrap: 'wrap', gap: 6, marginBlockStart: 6 }}>
                    <button className="button" disabled={busy} onClick={() => act(i.id, { action: 'received' })}><T>Mark received</T></button>
                    <button className="button" disabled={busy} onClick={() => act(i.id, { action: 'not_needed' })}><T>Not needed</T></button>
                    <button className="button" disabled={busy} onClick={() => { setEdit({ id: i.id, kind: 'promise' }); setDay(i.promised_by ?? ''); }}><T>Change promised date</T></button>
                    <button className="button" disabled={busy} onClick={() => { setEdit({ id: i.id, kind: 'pause' }); setDay(''); }}><T>Pause</T></button>
                    {(i.paused_until || i.escalated_at || stopped) && <button className="button" disabled={busy} onClick={() => act(i.id, { action: 'resume' })}><T>Resume</T></button>}
                    <button className="button" disabled={busy} onClick={() => act(i.id, { action: 'chase_now' })} data-testid="chase-now"><T>Chase now</T></button>
                  </div>
                  {edit?.id === i.id && (
                    <div className="actions" style={{ marginBlockStart: 6 }}>
                      <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label={edit.kind === 'promise' ? tr('Promised date') : tr('Resume on (optional)')} data-testid="checklist-date" />
                      <button className="button primary" disabled={busy || (edit.kind === 'promise' && !day)} onClick={() => act(i.id, edit.kind === 'promise' ? { action: 'promise', date: day } : { action: 'pause', date: day || null })}><T>Save</T></button>
                    </div>
                  )}
                </details>
              )}
            </li>
          ))}
        </ul>
        {canWork && notAsked > 0 && <div className="actions" style={{ marginBlockStart: 12 }}><button className="button" disabled={busy} onClick={request} data-testid="request-docs"><T>Request these documents</T></button></div>}
        {err && <p className="form-error" role="alert">{err}</p>}
      </div>
    </section>
  );
}
