'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

interface View { hash: string; status: string; footerChanged: boolean; footerNamesCustomer?: boolean; footer: { text: string; version: number; hasLogo: boolean; readAt: string | null; logoDataUrl: string | null } | null }

/**
 * The footer of an RFQ draft (decision 36), shown READ-ONLY under the words: it is the sender's own footer, stored with the draft, and the content hash covers it, so what is read here is what is sent.
 * When the person changed their footer after the draft was made, Send is refused until they have read the draft again: the button here puts their CURRENT footer on the draft (POST .../footer/refresh) and
 * hands the new hash to the screen. `onState` tells the screen whether Send must wait and which hash the Send click carries. Without a footer (on the draft and on the person) this shows nothing.
 */
export function DraftFooter({ rfqId, id, canEdit, reload = 0, onState, gap = 12 }: { rfqId: string; id: string; canEdit: boolean; reload?: number; /** The gap of the box this sits in: the footer is pulled up that far so it joins the message box above it. */ gap?: number; onState?: (s: { changed: boolean; hash: string }) => void }) {
  const tr = useTr();
  const [v, setV] = useState<View | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(id)}`;
  const load = useCallback(async () => {
    const r = await apiFetch(base).catch(() => null);
    if (!r?.ok) return;
    const b = (await r.json()) as View;
    setV(b);
    onState?.({ changed: b.footerChanged, hash: b.hash });
  }, [base, onState]);
  useEffect(() => { void load(); }, [load, reload]);
  async function refresh() {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`${base}/footer/refresh`, json('POST'));
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    const b = (await r.json()) as View;
    setV(b); onState?.({ changed: b.footerChanged, hash: b.hash });
    setMsg({ ok: true, text: tr('Your footer was updated in this draft. Read it, then send.') });
  }
  if (!v || (!v.footer && !v.footerChanged && !v.footerNamesCustomer)) return null;
  // The footer is the last part of the message box above it (same border, a thin dashed line between), so the mail reads as one message and takes no extra room.
  const text = (v.footer?.text ?? '').trim();
  return (
    <div className="stack" style={{ gap: 8, marginBlockStart: v.footer ? -gap : 0 }} data-testid="draft-footer-box" data-changed={v.footerChanged ? '1' : '0'}>
      {v.footer && (
        <div className="compose-footer" data-testid="draft-footer" dir="auto" aria-label={tr('Your footer (it goes under the text when the mail is sent)')} title={tr('Your footer (it goes under the text when the mail is sent)')}>
          {v.footer.logoDataUrl && <img src={v.footer.logoDataUrl} alt="" data-testid="draft-footer-logo" />}
          <span style={{ whiteSpace: 'pre-wrap' }}>{text}</span>
        </div>
      )}
      {v.footerNamesCustomer && (
        <p className="notice" role="alert" data-testid="notice-footer-names-customer">
          <T>Your footer names this RFQ's customer, so this mail to a partner cannot be sent. Change your footer, then read the draft again.</T>{' '}
          <a className="button" href="/account/footer" data-testid="edit-my-footer"><Icon name="edit" size={16} /><T>Edit my footer</T></a>
        </p>
      )}
      {v.footerChanged && (
        <p className="notice" role="alert" data-testid="notice-footer-changed">
          <T>Your footer changed after this draft was made. Read the draft again, then send.</T>{' '}
          {canEdit && <button type="button" className="button" disabled={busy} onClick={() => void refresh()} data-testid="draft-footer-refresh"><Icon name="undo" size={16} /><T>Use my current footer</T></button>}
        </p>
      )}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid="draft-footer-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </div>
  );
}
