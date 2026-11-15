'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import type { TriageItem } from '@/lib/types';
import { Card } from '@/components/ui';

const WHAT: Record<TriageItem['kind'], string> = { unreadable: 'Could not be read', forwarded: 'Forwarded by a colleague', new_or_change: 'New shipment or a change?' };

/**
 * Mail MARSA would not act on by itself: it could not be read (Arabic, with no language model), a colleague forwarded it, or it could be a new
 * shipment or a change of route. Find the mail in the mailbox by sender, subject and date (its text is never kept). A person decides.
 */
export function TriageList({ items }: { items: TriageItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function act(id: string, action: string) {
    setBusy(`${id}:${action}`); setErr(null);
    const r = await apiFetch(`/inbound-triage/${id}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(null);
    if (!r.ok) return setErr(await errorText(r));
    const b = await r.json().catch(() => ({}));
    if (b?.jobId && action !== 'dismiss') router.push(`/jobs/${b.jobId}`); else router.refresh();
  }
  if (!items.length) return null;
  return (
    <Card className="card-pad" id="triage" style={{ marginBlockEnd: 16 }}>
      <h2 className="card-title" style={{ marginBlockEnd: 4 }}>Mail that needs a person ({items.length})</h2>
      <p className="secondary" style={{ marginBlockStart: 0 }}>MARSA would not guess about these, so nothing has happened yet. Open the mail in your mailbox (find it by sender, subject and date), then choose.</p>
      {err && <p className="form-error" role="alert">{err}</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 12 }}>
        {items.map((t) => (
          <li key={t.id} style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r-button)', padding: 12, display: 'grid', gap: 6 }}>
            <div><b>{WHAT[t.kind]}</b> · <span className="small muted">{t.from_addr ?? 'unknown sender'}{t.received_at ? ` · ${fmtInZone(t.received_at)}` : ''}</span></div>
            <div className="small">“{t.subject ?? '(no subject)'}”</div>
            <div className="small muted">{t.reason}{t.job_reference && <> Job: <Link href={`/jobs/${t.job_id}`} className="task-link">{t.job_reference}</Link>.</>}</div>
            {t.kind === 'new_or_change' && t.data.enquiry && <div className="small">It states: {[t.data.enquiry.origin_port ?? t.data.enquiry.origin_country, t.data.enquiry.destination_port ?? t.data.enquiry.destination_country].join(' → ')}{t.data.enquiry.commodity ? ` · ${t.data.enquiry.commodity}` : ''}</div>}
            <div className="actions">
              {t.kind === 'new_or_change' ? (
                <>
                  <button className="button primary" type="button" disabled={!!busy} onClick={() => act(t.id, 'as-new')}>It is a new shipment: open a job</button>
                  <button className="button" type="button" disabled={!!busy} onClick={() => act(t.id, 'as-change')}>It is a change to {t.job_reference}</button>
                </>
              ) : (
                <button className="button primary" type="button" disabled={!!busy} onClick={() => act(t.id, 'make-job')}>Make a job from it</button>
              )}
              <button className="button" type="button" disabled={!!busy} onClick={() => act(t.id, 'dismiss')}>Not for us</button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
