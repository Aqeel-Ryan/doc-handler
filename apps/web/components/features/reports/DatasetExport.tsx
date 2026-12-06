'use client';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Card, Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

/** The Owner's dataset export (decision 47): the company's own data as one ZIP, with a dictionary and a manifest. Never mail text, model output or secrets. The Owner opts in to names, emails and phones. */
export function DatasetExport() {
  const tr = useTr();
  const [optIn, setOptIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function download() {
    setBusy(true); setMsg(null);
    const r = await apiFetch('/dataset/export', json('POST', { includeOptIn: optIn })).catch(() => null);
    if (!r || !r.ok) { setBusy(false); return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') }); }
    const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'dataset.zip';
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setBusy(false); setMsg({ ok: true, text: tr('The file is ready: {name}', { name }) });
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="dataset-h" data-testid="dataset-export">
      <h2 id="dataset-h"><T>Your company's data, to keep</T></h2>
      <p className="muted"><T>One file with your company's own data: one table per sheet, a dictionary that says what every column is, and a manifest. It never holds mail text, anything Spot's model wrote, or passwords and keys, and it is yours alone: nothing is shared with other companies. Each download is recorded in your audit log.</T></p>
      <label className="switch-row">
        <span className="switch"><input type="checkbox" role="switch" name="include-opt-in" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} data-testid="dataset-opt-in" /><i /></span>
        <span className="switch-text"><span><T>Also include names, email addresses, phone numbers and typed notes</T></span></span>
      </label>
      <div className="save-row"><button type="button" className="button primary" disabled={busy} onClick={() => void download()} data-testid="dataset-download"><Icon name="file" /><T>Download the dataset</T></button></div>
      {msg && <p className={msg.ok ? 'muted' : 'form-error'} role={msg.ok ? 'status' : 'alert'} data-testid="dataset-msg" style={{ margin: 0 }}>{msg.text}</p>}
    </Card>
  );
}
