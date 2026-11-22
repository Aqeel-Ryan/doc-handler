'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import type { TriageItem } from '@/lib/types';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

/** What kind of mail it is, from WHY it was put here (never "could not be read" unless it really could not be). */
const CAUSE: Record<string, string> = {
  documents: 'Documents, no request',
  follows_waiting: 'Follows a mail already waiting',
  unknown_thread: 'Reply on an unknown conversation',
  language: 'Could not be read (language)',
  maybe_enquiry: 'Might be an enquiry',
  forwarded_unreadable: 'Forwarded, could not be read',
  partner_unsolicited: 'From a freight partner',
  staff_note: 'From a colleague',
  unverified: 'Sender could not be verified',
  cc_only: 'Only copied on it',
};
const KIND: Record<TriageItem['kind'], string> = { unreadable: 'Needs a person', forwarded: 'Forwarded by a colleague', new_or_change: 'New shipment or a change?' };
const labelOf = (t: TriageItem) => (t.data.cause && CAUSE[t.data.cause]) || KIND[t.kind];

interface LiveMail { found: boolean; message?: string; mailbox?: string; from?: string | null; to?: string[]; cc?: string[]; date?: string | null; subject?: string; body?: string; truncated?: boolean; attachments?: Array<{ filename: string; mime_type: string; size: number }> }
interface Suggestion { job_id: string; reference: string; customer: string | null; route: string; department: string; stage: string; why: string[]; best: boolean }
interface Targets { suggestions: Suggestion[]; jobs: Array<{ job_id: string; reference: string; customer: string | null; route: string }>; by: 'rules' | 'model' }
const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Mail MARSA would not act on by itself. The person reads it HERE (fetched from the mailbox on request, never stored), then chooses:
 * ignore it, merge it into an existing job (MARSA reads it against what the job already holds), or make a new job.
 */
export function TriageList({ items }: { items: TriageItem[] }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mail, setMail] = useState<Record<string, LiveMail | 'loading'>>({});
  const [merge, setMerge] = useState<Record<string, Targets | 'loading' | undefined>>({});
  const [pick, setPick] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string | null>(null);

  async function act(id: string, action: string) {
    setBusy(`${id}:${action}`); setErr(null);
    const r = await apiFetch(`/inbound-triage/${id}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(null);
    if (!r.ok) return setErr(await errorText(r));
    const b = await r.json().catch(() => ({}));
    if (b?.jobId && action !== 'dismiss') router.push(`/jobs/${b.jobId}`); else router.refresh();
  }
  async function showMail(id: string) {
    if (mail[id] && mail[id] !== 'loading') { setMail((m) => { const n = { ...m }; delete n[id]; return n; }); return; }
    setMail((m) => ({ ...m, [id]: 'loading' }));
    const r = await apiFetch(`/inbound-triage/${id}/mail`);
    if (!r.ok) { setMail((m) => { const n = { ...m }; delete n[id]; return n; }); return setErr(await errorText(r)); }
    const live = (await r.json()) as LiveMail;
    setMail((m) => ({ ...m, [id]: live }));
  }
  async function openMerge(id: string) {
    if (merge[id]) { setMerge((m) => ({ ...m, [id]: undefined })); return; }
    setMerge((m) => ({ ...m, [id]: 'loading' }));
    const r = await apiFetch(`/inbound-triage/${id}/merge-targets`);
    if (!r.ok) { setMerge((m) => ({ ...m, [id]: undefined })); return setErr(await errorText(r)); }
    const t = (await r.json()) as Targets;
    setMerge((m) => ({ ...m, [id]: t }));
    const best = t.suggestions.find((s) => s.best);
    if (best) setPick((p) => ({ ...p, [id]: best.job_id }));
  }
  async function doMerge(id: string) {
    const job_id = pick[id];
    if (!job_id) return;
    setBusy(`${id}:merge`); setErr(null); setDone(null);
    const r = await apiFetch(`/inbound-triage/${id}/merge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ job_id }) });
    setBusy(null);
    if (!r.ok) return setErr(await errorText(r));
    const b = await r.json().catch(() => ({}));
    setDone(`Merged into ${b.reference ?? 'the job'}: ${b.detail ?? 'done'}${typeof b.filed === 'number' ? `; ${b.filed} document${b.filed === 1 ? '' : 's'} filed on the shipment` : ''}.`);
    if (b?.jobId) router.push(`/jobs/${b.jobId}`); else router.refresh();
  }

  if (!items.length) return null;
  return (
    <Card className="card-pad" id="triage" style={{ marginBlockEnd: 16 }}>
      <h2 className="card-title" style={{ marginBlockEnd: 4 }}><T>Mail that needs a person (</T>{items.length})</h2>
      <p className="secondary" style={{ marginBlockStart: 0 }}><T>MARSA would not guess about these, so nothing has happened yet. Read the mail here, then ignore it, merge it into a job that already exists, or make a new job.</T></p>
      {err && <p className="form-error" role="alert">{err}</p>}
      {done && <p className="small" role="status">{done}</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 12 }}>
        {items.map((t) => {
          const m = mail[t.id];
          const mg = merge[t.id];
          return (
            <li key={t.id} style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r-button)', padding: 12, display: 'grid', gap: 6 }}>
              <div><b>{labelOf(t)}</b> · <span className="small muted">{t.from_addr ?? tr('unknown sender')}{t.received_at ? ` · ${fmtInZone(t.received_at)}` : ''}</span></div>
              <div className="small">“{t.subject ?? tr('(no subject)')}”</div>
              <div className="small muted">{t.reason}{t.job_reference && <> <T>Job:</T> <Link href={`/jobs/${t.job_id}`} className="task-link">{t.job_reference}</Link>.</>}</div>
              {t.kind === 'new_or_change' && t.data.enquiry && <div className="small"><T>It states:</T> {[t.data.enquiry.origin_port ?? t.data.enquiry.origin_country, t.data.enquiry.destination_port ?? t.data.enquiry.destination_country].join(' → ')}{t.data.enquiry.commodity ? ` · ${t.data.enquiry.commodity}` : ''}</div>}

              {m && (
                <div style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r-button)', padding: 10, display: 'grid', gap: 6, background: 'var(--surface-subtle, transparent)' }}>
                  {m === 'loading' ? <span className="small muted"><T>Fetching the mail from the mailbox…</T></span> : !m.found ? <span className="small">{m.message}</span> : (
                    <>
                      <div className="small muted"><T>From</T> {m.from ?? '?'} <T>· To</T> {(m.to ?? []).join(', ') || '?'}{m.cc?.length ? tr(' · Cc {v0}', { v0: m.cc.join(', ') }) : ''}{m.date ? ` · ${fmtInZone(m.date)}` : ''}</div>
                      <div className="small"><b>{m.subject || tr('(no subject)')}</b></div>
                      <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: 0, maxBlockSize: 320, overflow: 'auto', fontFamily: 'inherit' }}>{m.body?.trim() || tr('(no text in the mail)')}</pre>
                      {m.truncated && <span className="small muted"><T>Shortened: open the mail in your mailbox for the rest.</T></span>}
                      {!!m.attachments?.length && (
                        <div className="small"><b><T>Attachments (</T>{m.attachments.length})</b>
                          <ul style={{ margin: '4px 0 0', paddingInlineStart: 18 }}>{m.attachments.map((a, i) => <li key={i}>{a.filename} <span className="muted">· {size(a.size)}</span></li>)}</ul>
                        </div>
                      )}
                      <span className="small muted"><T>Read from the mailbox just now; MARSA does not keep a copy.</T></span>
                    </>
                  )}
                </div>
              )}

              {mg && (
                <div style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r-button)', padding: 10, display: 'grid', gap: 8 }}>
                  {mg === 'loading' ? <span className="small muted"><T>Looking at the open jobs…</T></span> : (
                    <>
                      <div className="small"><b>{mg.suggestions.length ? tr('Likely job{v0}', { v0: mg.suggestions.length === 1 ? '' : 's' }) : tr('No open job clearly matches this mail.')}</b>{mg.suggestions.length > 0 && <span className="muted"> <T>· picked</T> {mg.by === 'model' ? tr('by reading the mail against each job') : tr('by matching references, sender, ports and goods')}</span>}</div>
                      {mg.suggestions.map((s) => (
                        <label key={s.job_id} className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                          <input type="radio" name={`pick-${t.id}`} checked={pick[t.id] === s.job_id} onChange={() => setPick((p) => ({ ...p, [t.id]: s.job_id }))} />
                          <span><b>{s.reference}</b>{s.best && tr(' · best match')} · {s.customer ?? tr('customer unknown')} · {s.route} · {s.department}/{s.stage}<br /><span className="muted">{s.why.join('; ')}.</span></span>
                        </label>
                      ))}
                      <label className="small">{mg.suggestions.length ? tr('Or another open job: ') : tr('Choose the job: ')}
                        <select value={mg.suggestions.some((s) => s.job_id === pick[t.id]) ? '' : (pick[t.id] ?? '')} onChange={(e) => e.target.value && setPick((p) => ({ ...p, [t.id]: e.target.value }))}>
                          <option value=""><T>Select…</T></option>
                          {mg.jobs.map((j) => <option key={j.job_id} value={j.job_id}>{j.reference} · {j.customer ?? tr('customer unknown')} · {j.route}</option>)}
                        </select>
                      </label>
                      <div className="small muted"><T>MARSA reads the mail against what that job already holds. Differences become proposed changes for the job&apos;s people to approve, documents are noted (and filed on the shipment if it is open), a question gets a drafted reply. Nothing is sent.</T></div>
                      <div className="actions">
                        <button className="button primary" type="button" disabled={!!busy || !pick[t.id]} onClick={() => doMerge(t.id)}>{busy === `${t.id}:merge` ? tr('Merging…') : tr('Merge into this job')}</button>
                        <button className="button" type="button" disabled={!!busy} onClick={() => openMerge(t.id)}><T>Cancel</T></button>
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="actions">
                <button className="button" type="button" disabled={!!busy} onClick={() => showMail(t.id)}>{m ? tr('Hide mail') : tr('Show mail')}</button>
                {t.kind === 'new_or_change' ? (
                  <>
                    <button className="button primary" type="button" disabled={!!busy} onClick={() => act(t.id, 'as-new')}><T>It is a new shipment: open a job</T></button>
                    <button className="button" type="button" disabled={!!busy} onClick={() => act(t.id, 'as-change')}><T>It is a change to</T> {t.job_reference}</button>
                  </>
                ) : (
                  <>
                    <button className="button" type="button" disabled={!!busy} onClick={() => openMerge(t.id)}><T>Merge into a job</T></button>
                    <button className="button primary" type="button" disabled={!!busy} onClick={() => act(t.id, 'make-job')}><T>Make a new job</T></button>
                  </>
                )}
                <button className="button" type="button" disabled={!!busy} onClick={() => act(t.id, 'dismiss')}><T>Ignore</T></button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
