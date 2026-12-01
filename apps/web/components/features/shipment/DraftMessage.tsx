'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { fmtInZone } from '@/lib/format';
import { fill, type Dict } from '@/lib/i18n';
import type { Draft } from '@/lib/types';
import { SendDialog } from '../send/SendDialog';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface SavedDraft { finding_id: string; subject: string; body: string; to: string[] }
export interface DraftContext { shipmentId: string; reference: string; title: string; to: string[]; mailboxId: string | null; sendReady: boolean; canSend: boolean; canDraft: boolean; saved: SavedDraft | null }

/**
 * The message MARSA wrote for a problem. Three actions: Send (one confirmation dialog), Edit (the compose form;
 * Save keeps the draft) and Copy (to send it yourself: the problem then waits on others). Nothing sends itself.
 */
export function DraftMessage({ findingId, draft, toLabel, d, ctx }: { findingId: string; draft: Draft; toLabel: string; d: Dict; ctx: DraftContext }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const subject = ctx.saved?.subject ?? `${ctx.reference}: ${ctx.title}`;
  const body = ctx.saved?.body ?? draft.text;
  const to = ctx.saved?.to?.length ? ctx.saved.to : ctx.to;
  const here = `/shipments/${ctx.shipmentId}#draft-${findingId}`;
  const edit = `/messages/new?finding=${findingId}&from=${encodeURIComponent(`/shipments/${ctx.shipmentId}`)}`;

  async function copy() {
    setBusy(true);
    setErr(null);
    try { await navigator.clipboard.writeText(`${subject}\n\n${body}`); } catch { setBusy(false); return setErr('The text could not be copied. Select it and copy it by hand.'); }
    const r = await apiFetch(`/findings/${findingId}/draft/copy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `${subject}\n\n${body}` }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.replace(withMsg(`/shipments/${ctx.shipmentId}`, 'Copied. The problem now waits on others.'));
    router.refresh();
  }
  const canSendNow = ctx.canSend && ctx.sendReady && to.length > 0;

  return (
    <section id={`draft-${findingId}`} className="chase" aria-label={fill(d.draftTo, { name: toLabel })}>
      <div className="chase-head"><b>{fill(d.draftTo, { name: toLabel })}</b><span>{ctx.saved ? tr('Your saved draft') : draft.channel}</span></div>
      <div className="chase-body" dir="auto">{body}</div>
      <div className="chase-foot">
        {ctx.canSend && (
          to.length > 0
            ? <button className="btn primary" disabled={!canSendNow || busy} onClick={() => setDialog(true)} title={!ctx.sendReady ? tr('Connect a mailbox in Account to send from MARSA') : undefined}><Icon name="send" size={18} /><T>Send</T></button>
            : <Link className="btn primary" href={edit}><Icon name="send" size={18} /><T>Send</T></Link>
        )}
        {ctx.canDraft && <Link className="btn" href={edit}><Icon name="edit" size={18} /><T>Edit</T></Link>}
        {ctx.canDraft && <button className="btn" disabled={busy} onClick={copy}><Icon name="copy" size={18} /><T>Copy</T></button>}
        {draft.approved_at && <span className="chase-note ok"><T>Copied</T> {fmtInZone(draft.approved_at)}</span>}
        {!draft.approved_at && <span className="chase-note">{d.nothingSends}</span>}
      </div>
      {ctx.canSend && !ctx.sendReady && <p className="small muted" style={{ margin: '0 14px 12px' }}><T>Connect a mailbox in Account to send from MARSA.</T> <Link href="/account#mailbox"><T>Go to Account</T></Link><T>. Edit and Copy still work.</T></p>}
      {ctx.canSend && ctx.sendReady && to.length === 0 && <p className="small muted" style={{ margin: '0 14px 12px' }}><T>No email address on file for the recipient. Edit adds one.</T></p>}
      {err && <div className="notice" style={{ margin: 8 }}>{err}</div>}
      {dialog && <SendDialog findingId={findingId} shipmentId={ctx.shipmentId} form={{ mailbox_id: ctx.mailboxId, to, cc: [], bcc: [], subject, body, attachment_ids: [] }} backTo={here} onClose={() => setDialog(false)} />}
    </section>
  );
}
