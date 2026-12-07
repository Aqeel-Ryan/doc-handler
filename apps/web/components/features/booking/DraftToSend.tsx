'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { DraftFooter } from '@/components/features/quotation/DraftFooter';

/** A draft MARSA prepared (to a partner, or a hand-over to a colleague), read here and sent through the ONE Send route (the hash of what is on screen goes with the click). The text is the product's own words; Send is the person's click. */
export function DraftToSend({ rfqId, messageId, canEdit, testId }: { rfqId: string; messageId: string; canEdit: boolean; testId: string }) {
  const tr = useTr();
  const router = useRouter();
  const [v, setV] = useState<{ hash: string; subject: string; body: string; to: string[]; status: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [footerStale, setFooterStale] = useState(false);
  const [footerKey, setFooterKey] = useState(0);
  const base = `/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(messageId)}`;
  const load = useCallback(async () => {
    const r = await apiFetch(base).catch(() => null);
    if (!r?.ok) return;
    setV((await r.json()) as { hash: string; subject: string; body: string; to: string[]; status: string });
  }, [base]);
  useEffect(() => { void load(); }, [load]);
  const onFooter = useCallback((s: { changed: boolean; hash: string }) => setFooterStale(s.changed), []);
  const down = tr('The service is not answering. Try again in a moment.');
  async function sendIt() {
    setBusy(true); setMsg(null);
    const cur = await apiFetch(base).catch(() => null);
    if (!cur?.ok) { setBusy(false); return setMsg({ ok: false, text: down }); }
    const view = (await cur.json()) as { hash: string };
    const r = await apiFetch(`${base}/send`, json('POST', { content_hash: view.hash })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg({ ok: false, text: down });
    if (!r.ok) {
      const b = (await r.clone().json().catch(() => null)) as { error?: { code?: string } } | null;
      if (b?.error?.code === 'footer_changed') setFooterKey((k) => k + 1);
      return setMsg({ ok: false, text: b?.error?.code === 'sanctions_blocked' ? tr('A possible sanctions match must be reviewed before this can be sent.') : await errorText(r) });
    }
    setMsg({ ok: true, text: tr('Sent') }); router.refresh();
  }
  if (!v) return null;
  return (
    <div className="stack" style={{ gap: 8 }} data-testid={`${testId}-draft`}>
      <p className="muted small" style={{ margin: 0 }}><T>To</T>: <span dir="ltr">{v.to.join(', ')}</span></p>
      <p style={{ margin: 0 }}><b dir="auto" data-testid={`${testId}-subject`}>{v.subject}</b></p>
      <pre className="note-box" style={{ margin: 0, whiteSpace: 'pre-wrap', font: 'inherit' }} dir="auto" data-testid={`${testId}-body`}>{v.body}</pre>
      <DraftFooter rfqId={rfqId} id={messageId} canEdit={canEdit} reload={footerKey} onState={onFooter} />
      {canEdit && v.status === 'draft' && (
        <div className="save-row">
          <button type="button" className="button primary" disabled={busy || footerStale} onClick={() => void sendIt()} data-testid={`${testId}-send`}><Icon name="send" /><T>Send</T></button>
        </div>
      )}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid={`${testId}-send-msg`}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </div>
  );
}
