'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

interface Intake { id: string; outcome: string; note: string; filename: string | null; shipment_id: string | null; shipment_reference: string | null }

export function EmailInvoices({ t, intake }: { t: Record<string, string>; intake: Intake[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card className="card-pad" style={{ marginBlockEnd: 16 }}>
      <h2 className="card-title">{t.iv_email_title}</h2>
      <p className="small muted" dir="auto">{t.iv_email_intro}</p>
      <div className="actions">
        <button className="button" data-testid="read-email-invoices" disabled={busy} onClick={async () => {
          setBusy(true); setErr(null); setMsg(null);
          const r = await apiFetch('/invoices/purchase/from-email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
          setBusy(false);
          if (!r.ok) return setErr(await errorText(r));
          const b = await r.json();
          setMsg(t.iv_email_done!.replace('{n}', String(b.recorded)).replace('{p}', String(b.problems)));
          router.refresh();
        }}>{t.iv_email_read}</button>
      </div>
      {msg && <p role="status" data-testid="email-invoices-message">{msg}</p>}{err && <p className="form-error" role="alert">{err}</p>}
      <h3 style={{ margin: '12px 0 4px' }}>{t.iv_intake_title}</h3>
      {intake.length === 0 ? <p className="small muted">{t.iv_email_none}</p> : (
        <ul style={{ margin: 0 }}>{intake.map((i) => (
          <li key={i.id} data-testid="intake-problem" data-outcome={i.outcome} dir="auto">
            <b>{t[`iv_intake_${i.outcome}`] ?? i.outcome}</b>: {i.filename ?? ''} <span className="small muted">{i.note}</span>{' '}
            {i.shipment_id && <Link href={`/shipments/${i.shipment_id}`}>{t.iv_intake_open} {i.shipment_reference}</Link>}
          </li>))}</ul>
      )}
    </Card>
  );
}
