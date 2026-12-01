'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fmtInZone } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import type { Finding, FindingActivity } from '@/lib/types';
import { T, useTr } from '@/components/T';

const ACTION_LABEL: Record<string, keyof Dict> = {
  commented: 'commented', accepted: 'accept', waived: 'waive', false_positive: 'falsePositive', open: 'reopenedBy', approved: 'approve',
};

/**
 * Comment thread plus decisions for one finding. A comment alone keeps the finding open; closing
 * uses the same text as the audit note. No browser prompts (they block keyboard users and automation).
 */
/** Display name for an audit actor: real users are resolved by the API; anything else is shown as recorded. */
function actorName(actor: string) {
  return actor.replace(/^(user|service|system):/, '');
}

export function FindingActions({ f, d, activity = [], canDecide = true, canComment = true }: { f: Pick<Finding, 'id' | 'state'>; d: Dict; activity?: FindingActivity[]; canDecide?: boolean; canComment?: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const isOpen = f.state === 'open';

  async function post(path: string, body: unknown) {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/findings/${f.id}/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    setBusy(false);
    if (!r.ok) {
      const b = await r.json().catch(() => null);
      setErr(b?.message ?? `Something went wrong (${r.status}).`);
      return false;
    }
    setText('');
    router.refresh();
    return true;
  }
  const comment = async () => { if (!text.trim()) return setErr(d.needComment); if (await post('comments', { text: text.trim() })) setDone('Comment added.'); };
  const setState = async (state: string) => {
    if (await post('state', { state, note: text.trim() || undefined })) setDone(state === 'open' ? 'Problem reopened.' : 'Problem closed.');
  };

  return (
    <div className="factions">
      {activity.length > 0 && (
        <ol className="thread" aria-label={d.history}>
          {activity.map((a, i) => (
            <li key={i}>
              <span className="mono muted">{fmtInZone(a.at)}</span>{' '}
              <b>{a.actor_name ?? actorName(a.actor)}</b>{a.actor_unverified && <span className="unverified" title={tr('Recorded before sign-in existed: the name was not checked')}><T>unverified</T></span>}{' '}
              <span className="muted">{ACTION_LABEL[a.action] ? String(d[ACTION_LABEL[a.action]!]).toLowerCase() : a.action}</span>
              {a.text && a.action !== 'approved' && <div className="thread-text">{a.text}</div>}
            </li>
          ))}
        </ol>
      )}
      {canComment && (
        <textarea
          className="comment-box" rows={2} value={text} dir="auto" placeholder={d.commentPlaceholder} aria-label={d.commentPlaceholder}
          onChange={(e) => { setText(e.target.value); setErr(null); }}
        />
      )}
      {(canComment || canDecide) && (
        <div className="actions">
          {canComment && <button className="btn small" disabled={busy} onClick={comment}>{d.commentKeepOpen}</button>}
          {canDecide && (isOpen ? (
            <>
              <span className="muted small">{d.closeAs}</span>
              <button className="btn small" disabled={busy} onClick={() => setState('accepted')}>{d.accept}</button>
              <button className="btn small" disabled={busy} onClick={() => setState('waived')}>{d.waive}</button>
              <button className="btn small" disabled={busy} onClick={() => setState('false_positive')}>{d.falsePositive}</button>
            </>
          ) : f.state !== 'resolved' ? (
            <button className="btn small" disabled={busy} onClick={() => setState('open')}>{d.reopen}</button>
          ) : null)}
        </div>
      )}
      {err && <div className="notice">{err}</div>}
      {done && !err && <p className="small" role="status" style={{ margin: 0, color: 'var(--ok-text)' }}>{done}</p>}
    </div>
  );
}
