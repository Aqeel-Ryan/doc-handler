'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { T, useTr } from '@/components/T';

/**
 * A message that stayed in "sending" past the wait (the server says so: `stuck`). Spot cannot know whether the mail went, and never guesses or retries: the person checks
 * their Sent folder and chooses. "It went" records it as sent; "It did not go" makes it a draft again (they press Send as usual). Both are one click each.
 */
export function StuckSending({ rfqId, id, canEdit }: { rfqId: string; id: string; canEdit: boolean }) {
  const router = useRouter();
  const tr = useTr();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function decide(which: 'mark-sent' | 'release') {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(id)}/${which}`, json('POST', undefined)).catch(() => null);
    setBusy(false);
    if (!r) return setMsg(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setMsg(await errorText(r));
    router.refresh();
  }
  return (
    <div className="stack" data-testid="stuck-sending" role="alert">
      <p className="form-error" style={{ margin: 0 }}><T>This may or may not have gone: check your Sent folder.</T></p>
      {canEdit ? (
        <>
          <div className="row-wrap">
            <button type="button" className="button" disabled={busy} data-testid="stuck-went" onClick={() => void decide('mark-sent')}><T>It went</T></button>
            <button type="button" className="button" disabled={busy} data-testid="stuck-not-went" onClick={() => void decide('release')}><T>It did not go</T></button>
          </div>
          <p className="muted small" style={{ margin: 0 }}><T>“It did not go” makes it a draft again. Nothing is sent until you press Send.</T></p>
        </>
      ) : <p className="muted small" style={{ margin: 0 }}><T>Only the person this RFQ belongs to can say what happened.</T></p>}
      {msg && <p className="form-error" style={{ margin: 0 }} data-testid="stuck-msg">{msg}</p>}
    </div>
  );
}
