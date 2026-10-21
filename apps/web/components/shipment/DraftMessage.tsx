'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fmtInZone } from '@/lib/format';
import { fill, type Dict } from '@/lib/i18n';
import type { Draft } from '@/lib/types';

/**
 * Draft chase message under a finding. Nothing sends itself: until Phase 2, approve records the
 * (possibly edited) text in the audit trail and the user copies it into WhatsApp or email.
 */
export function DraftMessage({ findingId, draft, toLabel, d, canApprove = true }: { findingId: string; draft: Draft; toLabel: string; d: Dict; canApprove?: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(draft.text);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function approve() {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/findings/${findingId}/draft/approve`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }),
    });
    setBusy(false);
    if (!r.ok) setErr(await r.text());
    else { setEditing(false); router.refresh(); }
  }
  async function copy() {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <section id={`draft-${findingId}`} className="chase" aria-label={fill(d.draftTo, { name: toLabel })}>
      <div className="chase-head"><b>{fill(d.draftTo, { name: toLabel })}</b><span>{draft.channel}</span></div>
      {editing ? (
        <textarea className="chase-edit" value={text} onChange={(e) => setText(e.target.value)} rows={6} dir="auto" />
      ) : (
        <div className="chase-body" dir="auto">{text}</div>
      )}
      <div className="chase-foot">
        {editing ? (
          <>
            {canApprove && <button className="btn primary" disabled={busy || !text.trim()} onClick={approve}>{d.approve}</button>}
            <button className="btn" onClick={() => { setText(draft.text); setEditing(false); }}>{d.cancel}</button>
          </>
        ) : draft.approved_at ? (
          <>
            <button className="btn primary pressed" onClick={copy}>{copied ? d.copied : d.copy}</button>
            {canApprove && <a className="btn" href={`/messages/new?finding=${findingId}`}>Read and send</a>}
            <button className="btn" onClick={() => setEditing(true)}>{d.edit}</button>
            <span className="chase-note ok">{fill(d.approved, { at: fmtInZone(draft.approved_at) })}</span>
          </>
        ) : (
          <>
            {canApprove && <a className="btn primary" href={`/messages/new?finding=${findingId}`}>Read and send</a>}
            {canApprove && <button className="btn" disabled={busy} onClick={approve}>Approve · I&apos;ll send it myself</button>}
            <button className="btn" onClick={() => setEditing(true)}>{d.edit}</button>
            <span className="chase-note">{d.nothingSends}</span>
          </>
        )}
      </div>
      {err && <div className="notice" style={{ margin: 8 }}>{err}</div>}
    </section>
  );
}
