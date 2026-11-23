'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface DraftIn { id: string; to_addrs: string[]; cc_addrs: string[]; subject: string; body: string; content_hash: string }
export interface Original { from: string | null; date: string | null; to: string[]; subject: string; body: string }

const json = (method: string, body: unknown) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const list = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

/**
 * Reply to a mail from the Inbox, starting from the draft Aqeel wrote. "Draft" saves your edits, "Send" saves them and then sends through the same approved route as the job
 * page (your own mailbox, Sandbox rules, the hash of exactly what you read). Nothing is sent without this click.
 */
export function ReplyComposer({ draft, original, who, canSend, onClose }: { draft: DraftIn; original: Original; who: string; canSend: boolean; onClose: string }) {
  const tr = useTr();
  const router = useRouter();
  const [to, setTo] = useState(draft.to_addrs.join(', '));
  const [cc, setCc] = useState(draft.cc_addrs.join(', '));
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [busy, setBusy] = useState<'save' | 'send' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [big, setBig] = useState(true);
  const dirty = to !== draft.to_addrs.join(', ') || cc !== draft.cc_addrs.join(', ') || subject !== draft.subject || body !== draft.body;

  async function save(): Promise<boolean> {
    if (!dirty) return true;
    const r = await apiFetch(`/job-messages/${draft.id}`, json('PATCH', { to: list(to), cc: list(cc), subject, body }));
    if (!r.ok) { setMsg({ ok: false, text: await errorText(r) }); return false; }
    return true;
  }
  async function onSave() { setBusy('save'); setMsg(null); if (await save()) { setMsg({ ok: true, text: tr('Draft saved.') }); router.refresh(); } setBusy(null); }
  async function onSend() {
    setBusy('send'); setMsg(null);
    try {
      if (!(await save())) return;
      const fresh = await apiFetch(`/inbox/draft/${draft.id}`);
      if (!fresh.ok) { setMsg({ ok: false, text: await errorText(fresh) }); return; }
      const hash = ((await fresh.json()) as { content_hash: string }).content_hash;
      const r = await apiFetch(`/job-messages/${draft.id}/send`, json('POST', { content_hash: hash }));
      if (!r.ok) { setMsg({ ok: false, text: await errorText(r) }); return; }
      const out = (await r.json().catch(() => ({}))) as { sandbox?: boolean; delivered_to?: string[] };
      setMsg({ ok: true, text: out.sandbox ? tr('Sent to {v0}: Sandbox is on, so it did not go to the customer.', { v0: (out.delivered_to ?? []).join(', ') }) : tr('Sent.') });
      router.refresh();
    } finally { setBusy(null); }
  }
  return (
    <section className="mv-composer" data-big={big ? '' : undefined} aria-label={tr('Reply')}>
      <header><b><T>Reply</T></b> <span className="muted small">{who}</span>
        <button type="button" className="button" onClick={() => setBig(!big)}>{big ? tr('Smaller') : tr('Larger')}</button>
        <a className="mv-x" href={onClose} aria-label={tr('Close')}><Icon name="x" size={18} /></a></header>
      <label><span><T>To</T></span><input value={to} onChange={(e) => setTo(e.target.value)} dir="auto" /></label>
      <label><span><T>Cc</T></span><input value={cc} onChange={(e) => setCc(e.target.value)} placeholder={tr('none')} dir="auto" /></label>
      <label><span><T>Subject</T></span><input value={subject} onChange={(e) => setSubject(e.target.value)} dir="auto" /></label>
      <p className="mv-suggest small muted"><Icon name="edit" size={14} /> <T>Suggested by Aqeel, edit as you like</T></p>
      <textarea value={body} onChange={(e) => setBody(e.target.value)} aria-label={tr('Message')} dir="auto" />
      {big && (
        <blockquote className="mv-quoted" dir="auto">
          <div>{tr('From')}: {original.from}</div><div>{tr('Sent')}: {original.date ? new Date(original.date).toLocaleString('en-GB') : ''}</div>
          <div>{tr('To')}: {original.to.join(', ')}</div><div>{tr('Subject')}: {original.subject}</div>
          <pre>{original.body.slice(0, 4000)}</pre>
        </blockquote>
      )}
      {msg && <p className={msg.ok ? 'mv-ok' : 'form-error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <footer>
        <button type="button" className="button" disabled={!!busy} onClick={onSave}><Icon name="edit" size={16} /><T>Draft</T></button>
        <button type="button" className="button" onClick={() => navigator.clipboard?.writeText(`${subject}\n\n${body}`).then(() => setMsg({ ok: true, text: tr('Copied.') }))}><Icon name="copy" size={16} /><T>Copy</T></button>
        <button type="button" className="button primary" style={{ marginInlineStart: 'auto' }} disabled={!!busy || !canSend || !list(to).length} title={canSend ? undefined : tr('Connect your mailbox and allow sending first (Account → Your email).')} onClick={onSend}><T>Send</T> <Icon name="arrow" size={16} /></button>
      </footer>
    </section>
  );
}
