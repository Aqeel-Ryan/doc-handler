'use client';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import { T, useTr } from '@/components/T';

interface LiveMail { found: boolean; remembered?: boolean; message?: string; mailbox?: string; from?: string | null; to?: string[]; cc?: string[]; date?: string | null; subject?: string; body?: string; truncated?: boolean; attachments?: Array<{ filename: string; mime_type: string; size: number }> }
const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Where the job came from: who asked, the subject and when, always visible; the full mail only when the person asks for it. It is fetched from the
 * mailbox for that click and never stored, so the rule that MARSA keeps no customer mail text still holds.
 */
export function EnquiryMail({ jobId, from, subject, receivedAt, canRead }: { jobId: string; from: string | null; subject: string | null; receivedAt: string | null; canRead: boolean }) {
  const tr = useTr();
  const [mail, setMail] = useState<LiveMail | 'loading' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function toggle() {
    if (mail && mail !== 'loading') return setMail(null);
    setMail('loading'); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/enquiry-mail`);
    if (!r.ok) { setMail(null); return setErr(await errorText(r)); }
    setMail((await r.json()) as LiveMail);
  }
  return (
    <div style={{ borderBlockStart: '1px solid var(--hairline)', marginBlockStart: 14, paddingBlockStart: 12, display: 'grid', gap: 8 }}>
      <div className="small"><b><T>The enquiry</T></b> <span className="muted"><T>· from</T> {from ?? tr('unknown sender')}{receivedAt ? ` · ${fmtInZone(receivedAt)}` : ''}</span></div>
      <div className="small">“{subject || tr('(no subject)')}”</div>
      {canRead && <div><button className="button" type="button" onClick={toggle} disabled={mail === 'loading'}>{mail === 'loading' ? tr('Fetching the mail…') : mail ? tr('Hide the original mail') : tr('View the original mail')}</button></div>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {mail && mail !== 'loading' && (!mail.found ? <p className="small" style={{ margin: 0 }}>{mail.message}</p> : (
        <div style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r-button)', padding: 10, display: 'grid', gap: 6 }}>
          <div className="small muted"><T>From</T> {mail.from ?? '?'} <T>· To</T> {(mail.to ?? []).join(', ') || '?'}{mail.cc?.length ? tr(' · Cc {v0}', { v0: mail.cc.join(', ') }) : ''}{mail.date ? ` · ${fmtInZone(mail.date)}` : ''}</div>
          <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: 0, maxBlockSize: 320, overflow: 'auto', fontFamily: 'inherit' }}>{mail.body?.trim() || tr('(no text in the mail)')}</pre>
          {mail.truncated && <span className="small muted"><T>Shortened: open the mail in your mailbox</T>{mail.mailbox ? ` (${mail.mailbox})` : ''} <T>for the rest.</T></span>}
          {!!mail.attachments?.length && (
            <div className="small"><b><T>Attachments (</T>{mail.attachments.length})</b>
              <ul style={{ margin: '4px 0 0', paddingInlineStart: 18 }}>{mail.attachments.map((a, i) => <li key={i}>{a.filename} <span className="muted">· {size(a.size)}</span></li>)}</ul>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
