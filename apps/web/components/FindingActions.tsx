'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fmtInZone } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import type { Finding, FindingActivity } from '@/lib/types';

const ACTION_LABEL: Record<string, keyof Dict> = {
  commented: 'commented', accepted: 'accept', waived: 'waive', false_positive: 'falsePositive', open: 'reopenedBy', approved: 'approve',
};

/**
 * Comment thread plus decisions for one finding. A comment alone keeps the finding open; closing
 * uses the same text as the audit note. No browser prompts (they block keyboard users and automation).
 */
export function FindingActions({ f, d, activity = [] }: { f: Pick<Finding, 'id' | 'state'>; d: Dict; activity?: FindingActivity[] }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isOpen = f.state === 'open';

  async function post(path: string, body: unknown) {
    setBusy(true);
    setErr(null);
    const r = await fetch(`/api/proxy/findings/${f.id}/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    setBusy(false);
    if (!r.ok) {
      const b = await r.json().catch(() => null);
      setErr(b?.message ?? `HTTP ${r.status}`);
      return;
    }
    setText('');
    router.refresh();
  }
  const comment = () => (text.trim() ? post('comments', { text: text.trim() }) : setErr(d.needComment));
  const setState = (state: string) => post('state', { state, note: text.trim() || undefined });

  return (
    <div className="factions">
      {activity.length > 0 && (
        <ol className="thread" aria-label={d.history}>
          {activity.map((a, i) => (
            <li key={i}>
              <span className="mono muted">{fmtInZone(a.at)}</span>{' '}
              <b>{a.actor.replace(/^user:/, '')}</b>{' '}
              <span className="muted">{ACTION_LABEL[a.action] ? String(d[ACTION_LABEL[a.action]!]).toLowerCase() : a.action}</span>
              {a.text && a.action !== 'approved' && <div className="thread-text">{a.text}</div>}
            </li>
          ))}
        </ol>
      )}
      <textarea
        className="comment-box" rows={2} value={text} dir="auto" placeholder={d.commentPlaceholder} aria-label={d.commentPlaceholder}
        onChange={(e) => { setText(e.target.value); setErr(null); }}
      />
      <div className="actions">
        <button className="btn small" disabled={busy} onClick={comment}>{d.commentKeepOpen}</button>
        {isOpen ? (
          <>
            <span className="muted small">{d.closeAs}</span>
            <button className="btn small" disabled={busy} onClick={() => setState('accepted')}>{d.accept}</button>
            <button className="btn small" disabled={busy} onClick={() => setState('waived')}>{d.waive}</button>
            <button className="btn small" disabled={busy} onClick={() => setState('false_positive')}>{d.falsePositive}</button>
          </>
        ) : f.state !== 'resolved' ? (
          <button className="btn small" disabled={busy} onClick={() => setState('open')}>{d.reopen}</button>
        ) : null}
      </div>
      {err && <div className="notice">{err}</div>}
    </div>
  );
}
