'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { RfqMessage } from '@/lib/types';
import { Card, Icon, StatusPill } from '@/components/ui';
import { InfoTip } from '@/components/ui/Notice';
import { T, useTr } from '@/components/T';
import { AskOnce } from '@/components/features/choices/AskOnce';
import type { PendingAnswer, PendingChoice } from '@/lib/choices';

const addr = (to: RfqMessage['to']): string[] => (to === null ? [] : typeof to === 'string' ? [to] : to.map((x) => (typeof x === 'string' ? x : [x.name, x.email].filter(Boolean).join(' '))));

/** The reply drafts. Each says who it goes to ("To: customer X, requested by Y") with one click to send it to the requester instead (and back). Subject, body and language are editable. This card has no Send button (a reply goes from the Reply dialog of the mail). */
export function Drafts({ rfqId, messages, customer, requestedBy, canEdit }: { rfqId: string; messages: RfqMessage[]; customer: string | null; requestedBy: string | null; canEdit: boolean }) {
  return (
    <Card as="section" className="section-card" aria-labelledby="drafts-h" data-testid="drafts">
      <div className="row-wrap" style={{ gap: 4 }}>
        <h2 id="drafts-h"><T>Drafts</T></h2>
        <InfoTip testId="no-send"><T>A draft here can be read and edited, but this card has no Send button. To write to the customer, answer the customer's mail with Reply: a mail goes only when you press Send.</T></InfoTip>
      </div>

      {messages.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No draft yet.</T></p> : (
        <ul className="stack plain-list">{messages.map((m) => <li key={m.id}><Draft rfqId={rfqId} m={m} customer={customer} requestedBy={requestedBy} canEdit={canEdit} /></li>)}</ul>
      )}
    </Card>
  );
}

function Draft({ rfqId, m, customer, requestedBy, canEdit }: { rfqId: string; m: RfqMessage; customer: string | null; requestedBy: string | null; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const isDraft = m.status === 'draft';
  const [subject, setSubject] = useState(m.subject);
  const [body, setBody] = useState(m.body);
  const [language, setLanguage] = useState(m.language === 'ar' ? 'ar' : 'en');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const toRequester = m.recipientBasis === 'requester';
  // ask-once choice 8 (decision 18): the first time a draft of questions to the customer is opened and nothing says which language the customer reads, the person is asked; the untouched draft is then written again in their answer
  const [asking, setAsking] = useState<PendingChoice[] | null>(null);
  useEffect(() => {
    if (m.kind !== 'customer_questions' || !isDraft || !canEdit) return;
    let live = true;
    void (async () => {
      const r = await apiFetch('/me/choices/pending?keys=draft_language_unknown').catch(() => null);
      if (live && r?.ok) { const p = (await r.json()) as PendingAnswer; if (p.choices.length) setAsking(p.choices); }
    })();
    return () => { live = false; };
  }, [m.kind, m.id, isDraft, canEdit]);
  const dirty = subject !== m.subject || body !== m.body || language !== m.language;

  async function save() {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(m.id)}`, json('PATCH', { subject, body, language })).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }
  async function switchTo(basis: 'customer' | 'requester') {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/reply-to`, json('POST', { basis })).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    router.refresh();
  }
  return (
    <article className="draft" data-testid="draft">
      <p className="draft-to" data-testid="draft-to">
        <Icon name="mail" size={18} />
        {toRequester
          ? <span><T vars={{ name: requestedBy ?? '' }}>{'To: the requester, {name}'}</T></span>
          : <span><T vars={{ customer: customer ?? '' }}>{'To: customer {customer}'}</T>{requestedBy && <>, <T vars={{ name: requestedBy }}>{'requested by {name}'}</T></>}</span>}
        {' '}<StatusPill tone={isDraft ? 'need' : 'ok'} icon={isDraft ? 'edit' : 'check'}>{isDraft ? tr('Draft') : tr('Sent')}</StatusPill>
      </p>
      {addr(m.to).length > 0 && <p className="muted small" style={{ margin: 0 }} dir="ltr">{addr(m.to).join(', ')}</p>}
      {canEdit && isDraft && requestedBy && (
        <div><button type="button" className="button" disabled={busy} data-testid="reply-to-toggle" onClick={() => void switchTo(toRequester ? 'customer' : 'requester')}>
          <Icon name="undo" />{toRequester ? <T>Send to the customer instead</T> : <T>Send to the requester instead</T>}</button></div>
      )}
      <label className="field"><span><T>Subject</T></span><input className="input" name="draftSubject" dir="auto" value={subject} readOnly={!canEdit || !isDraft} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="field"><span><T>Message</T></span><textarea name="draftBody" dir="auto" rows={9} value={body} readOnly={!canEdit || !isDraft} onChange={(e) => setBody(e.target.value)} /></label>
      {asking && <AskOnce inline choices={asking} onDone={() => { setAsking(null); void apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/questions-draft/redo`, json('POST')).then(() => router.refresh()).catch(() => null); }} />}
      <label className="field" style={{ maxInlineSize: 240 }}><span><T>Language</T></span>
        <select className="input" name="draftLanguage" value={language} disabled={!canEdit || !isDraft} onChange={(e) => setLanguage(e.target.value as 'en' | 'ar')}>
          <option value="en">{tr('English')}</option><option value="ar">{tr('العربية')}</option>
        </select></label>
      {canEdit && isDraft && (
        <div className="save-row">
          <button type="button" className="button" disabled={busy || !dirty} data-testid="draft-save" onClick={() => void save()}><T>Save the draft</T></button>
          {msg && <span className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</span>}
        </div>
      )}
      {m.inReplyTo && <p className="muted small" style={{ margin: 0 }}><T>It continues the customer's own mail, so they see one conversation.</T></p>}
    </article>
  );
}
