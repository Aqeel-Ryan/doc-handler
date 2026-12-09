'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Icon } from '@/components/ui';
import { T, TD, useLang, useTr, useTrD, useZone } from '@/components/T';
import { formatWhen } from '@/lib/rfq';
import { OpenMatchNotice } from './OpenMatchNotice';
import { MEDIA_STATUS_WORDS, mediaUrl, mediaWords, OPT_IN_WORDS, REFUSAL_WORDS, windowLine, type ChatMessage, type ChatRow, type ChatView } from '@/lib/whatsapp';

/**
 * ONE WhatsApp chat in the reading area (round 4.3; decisions 27, 30, 33, 67 to 69). The messages as they are, oldest first; nothing is marked read on WhatsApp by opening it (decisions 5 and 31).
 * The reply box shows the 24-hour window. Inside it the person writes and presses Send (every reply is written by a person: there is no automatic reply). Outside it no free text can go: on an RFQ chat the
 * person can prepare the approved "need details" template (decision 69) and send it through the one Send route, which needs a recorded opt-in and is never allowed after the customer said stop.
 * Round 5.0 (the owner; decision 42): on an RFQ chat whose party has an open sanctions match, the reply box shows the same line as a mail reply (OpenMatchNotice). It does not block the reply.
 * A photo, a document or a voice note is kept sealed for the retention days once it passed the malware scan (the owner's ruling, 8 Dec 2026) and is shown here: a picture inline (only when its bytes are a real
 * image), a document as a download, a voice note as a player (never transcribed). "Read" on a photo or a document runs only when the person presses it (round 4.1's readers). A file the scan refused is never shown.
 */
export function WhatsAppChat({ row, onBack, onChanged, onOpenRfq }: { row: Pick<ChatRow, 'partyId' | 'rfq' | 'name'>; onBack: () => void; onChanged: () => void; onOpenRfq: (id: string) => void }) {
  const tr = useTr();
  const trd = useTrD();
  const lang = useLang();
  const zone = useZone();
  const [view, setView] = useState<ChatView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [optInSource, setOptInSource] = useState('in_writing');
  const [draft, setDraft] = useState<{ id: string; hash: string; words: string } | null>(null);
  const down = tr('The service is not answering. Try again in a moment.');
  const path = `/inbox/whatsapp/chats/${encodeURIComponent(row.partyId)}?rfq=${row.rfq?.id ?? 'none'}`;

  const load = useCallback(async () => {
    const r = await apiFetch(path).catch(() => null);
    if (!r || !r.ok) { setErr(r ? await errorText(r) : down); return; }
    setErr(null);
    setView((await r.json()) as ChatView);
  }, [path, down]);
  useEffect(() => { void load(); }, [load]);

  async function post(p: string, body?: unknown, ok?: string) {
    setBusy(true); setNote(null);
    const r = await apiFetch(p, json('POST', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) { setNote({ ok: false, text: r ? await errorText(r) : down }); return null; }
    if (ok) setNote({ ok: true, text: ok });
    await load(); onChanged();
    return r.json().catch(() => ({}));
  }
  async function send() {
    if (!text.trim()) return;
    const done = await post(`/inbox/whatsapp/chats/${encodeURIComponent(row.partyId)}/reply`, { text, rfq: row.rfq?.id ?? null }, tr('Sent.'));
    if (done) setText('');
  }
  async function prepareNeedDetails() {
    if (!row.rfq) return;
    const d = await post(`/inbox/whatsapp/rfqs/${encodeURIComponent(row.rfq.id)}/need-details`);
    if (d?.draft) setDraft({ id: d.draft.id as string, hash: d.draft.hash as string, words: (d.draft.whatsapp?.body as string) ?? '' });
  }
  async function sendDraft() {
    if (!draft || !row.rfq) return;
    const done = await post(`/rfqs/${encodeURIComponent(row.rfq.id)}/messages/${encodeURIComponent(draft.id)}/send`, { content_hash: draft.hash }, tr('Sent.'));
    if (done) setDraft(null);
  }

  if (err) return <section className="convo" data-testid="wa-chat"><div className="note-box error" role="alert"><Icon name="alert" /><span>{err}</span></div></section>;
  if (!view) return <section className="convo" data-testid="wa-chat"><p className="muted pad" role="status" aria-busy="true"><T>Loading…</T></p></section>;
  const w = windowLine(view.window);
  const canAct = view.canAct;
  return (
    <section className="convo wa-chat" aria-label={tr('WhatsApp chat')} data-testid="wa-chat" data-rfq={view.rfq?.reference ?? undefined} tabIndex={-1} id="convo-pane">
      <div className="convo-bar">
        <button type="button" className="button small only-narrow" onClick={onBack} data-testid="back-to-list"><Icon name="arrowLeft" /><T>Back to the list</T></button>
      </div>
      <h2 className="convo-subject" dir="auto" data-testid="wa-chat-name">
        <span className="wa-mark"><T>WhatsApp</T></span> <bdi>{view.party.name}</bdi>
        {view.party.contact?.customer && <span className="muted small"> · <bdi>{view.party.contact.customer}</bdi></span>}
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        <T>WhatsApp</T>{view.party.number && <> · <bdi dir="ltr" data-testid="wa-number">+{view.party.number}</bdi></>}
        {view.rfq && <> · <button type="button" className="link-btn" onClick={() => onOpenRfq(view.rfq!.id)} data-testid="wa-rfq-link"><bdi dir="ltr">{view.rfq.reference}</bdi></button></>}
      </p>

      {view.stopped && (
        <p className="note-box" role="status" data-testid="wa-stopped"><Icon name="info" /><span><T>The customer asked to stop WhatsApp messages. No template can be sent to them.</T>{view.stopped.unsure && <> <T>The words were not certain: check the message.</T></>}</span></p>
      )}
      {!view.party.contact && view.contactSuggestions.length > 0 && canAct && (
        <div className="note-box" data-testid="wa-contact-suggest"><Icon name="info" />
          <span>{view.contactSuggestions.map((c) => (
            <span key={c.id}><T vars={{ name: c.name ?? '', customer: c.customer }}>{'This looks like {name} at {customer} (the phone number matches).'}</T>{' '}
              <button type="button" className="button small" disabled={busy} onClick={() => void post(`/inbox/whatsapp/parties/${encodeURIComponent(view.party.id)}/contact`, { contactId: c.id, rfq: row.rfq?.id ?? null }, tr('Saved'))} data-testid="wa-contact-confirm"><T>Confirm</T></button></span>
          ))}</span>
        </div>
      )}
      {view.possible && (
        <div className="note-box" data-testid="wa-possible"><Icon name="info" /><span><T>Possible RFQ</T>: <T>This chat may be a request for a quotation. Nothing was read yet.</T></span>
          {canAct && <span className="row-wrap">
            <button type="button" className="button small primary" disabled={busy} onClick={async () => { const d = await post(`/inbox/whatsapp/parties/${encodeURIComponent(view.party.id)}/make-rfq`); if (d?.rfqId) onOpenRfq(d.rfqId as string); }} data-testid="wa-make-rfq"><T>Make an RFQ from it</T></button>
            <button type="button" className="button small" disabled={busy} onClick={() => void post(`/inbox/whatsapp/parties/${encodeURIComponent(view.party.id)}/not-for-us`)} data-testid="wa-not-for-us"><T>Not for us</T></button>
          </span>}
        </div>
      )}
      {view.dismissed && (
        <p className="small muted" data-testid="wa-dismissed"><T vars={{ name: view.dismissed.by }}>{'Not for us: dismissed by {name}'}</T>
          {view.dismissed.canUndo && canAct && <> <button type="button" className="link-btn small" onClick={() => void post(`/inbox/whatsapp/parties/${encodeURIComponent(view.party.id)}/not-for-us/undo`)} data-testid="wa-undo-not-for-us"><T>Undo "Not for us"</T></button></>}</p>
      )}

      <ol className="wa-thread plain-list" data-testid="wa-thread">
        {view.messages.map((m) => (
          <li key={m.id} className={`wa-msg ${m.direction}`} data-testid="wa-message" data-direction={m.direction} data-kind={m.kind}>
            <div className="small muted">
              {m.direction === 'out' ? <T vars={{ name: m.sentBy ?? '' }}>{'Sent by {name}'}</T> : <bdi>{view.party.name}</bdi>} · <time dateTime={m.at}>{formatWhen(m.at, lang, zone)}</time>
              {m.template && <> · <T>Template</T></>}
              {m.direction === 'out' && m.status !== 'sent' && <> · <span data-testid="wa-status">{m.status}</span></>}
            </div>
            {m.revoked ? <p className="muted" style={{ margin: 0 }}><T>The customer deleted this message.</T></p>
              : m.answer ? <p style={{ margin: 0 }} data-testid="wa-tap"><Icon name="check" size={14} /> {m.answer === 'accept' ? <T>The customer tapped Accept</T> : <T>The customer tapped “Ask a question”</T>}</p>
                : <>
                  {m.media && <MediaItem m={m} canRead={view.canRead} />}
                  {m.text && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }} dir="auto" data-testid="wa-text">{m.text}</p>}
                </>}
            {m.edited && <span className="small muted"> (<T>edited</T>)</span>}
          </li>
        ))}
      </ol>

      <div className="wa-reply stack" data-testid="wa-reply" data-window={view.window.open ? 'open' : 'closed'}>
        <p className={`small ${view.window.open ? '' : 'muted'}`} style={{ margin: 0 }} data-testid="wa-window"><Icon name="clock" size={14} /> <TD vars={w.vars}>{w.text}</TD></p>
        {view.reply.allowed ? (
          <>
            {(view.notices?.openMatch.length ?? 0) > 0 && (
              <div className="note-box" role="status" data-testid="wa-reply-notices"><Icon name="info" /><span><OpenMatchNotice names={view.notices!.openMatch} /></span></div>
            )}
            <label className="field"><span className="visually-hidden"><T>Your reply</T></span>
              <textarea className="input" rows={3} dir="auto" value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('Write your reply')} data-testid="wa-reply-text" /></label>
            <div className="row-wrap"><button type="button" className="button primary" disabled={busy || !text.trim()} onClick={() => void send()} data-testid="wa-reply-send"><Icon name="send" /><T>Send</T></button></div>
          </>
        ) : view.reply.refusal && view.reply.refusal !== 'window_closed' ? <p className="small muted" style={{ margin: 0 }} data-testid="wa-reply-refusal"><TD>{REFUSAL_WORDS[view.reply.refusal]}</TD></p> : null}
        {!view.window.open && view.needDetails && canAct && (
          <div className="stack" data-testid="wa-need-details">
            {draft ? (
              <div className="note-box" style={{ display: 'block' }} data-testid="wa-template-preview">
                <p style={{ margin: 0 }} className="small muted"><T>The approved template, exactly as it will be sent:</T></p>
                <p style={{ margin: 0 }} dir="auto" data-testid="wa-template-words">{draft.words}</p>
                <div className="row-wrap"><button type="button" className="button primary" disabled={busy || !view.needDetails.allowed} onClick={() => void sendDraft()} data-testid="wa-template-send"><Icon name="send" /><T>Send</T></button></div>
              </div>
            ) : <button type="button" className="button" disabled={busy} onClick={() => void prepareNeedDetails()} data-testid="wa-need-details-prepare"><T>Prepare the “we need a few details” message</T></button>}
            {!view.needDetails.allowed && view.needDetails.refusal && <p className="small muted" style={{ margin: 0 }} data-testid="wa-template-refusal"><TD>{REFUSAL_WORDS[view.needDetails.refusal]}</TD></p>}
          </div>
        )}
        {canAct && !view.optInStands && !view.stopped && (
          <div className="row-wrap small" data-testid="wa-opt-in">
            <span><T>Record the customer’s opt-in to WhatsApp messages:</T></span>
            <select value={optInSource} onChange={(e) => setOptInSource(e.target.value)} aria-label={tr('How the customer agreed')} data-testid="wa-opt-in-source">
              {Object.entries(OPT_IN_WORDS).map(([k, v]) => <option key={k} value={k}>{trd(v)}</option>)}
            </select>
            <button type="button" className="button small" disabled={busy} onClick={() => void post(`/inbox/whatsapp/parties/${encodeURIComponent(view.party.id)}/opt-in`, { source: optInSource, rfq: row.rfq?.id ?? null }, tr('Saved'))} data-testid="wa-opt-in-record"><T>Record</T></button>
          </div>
        )}
        {view.optInStands && <p className="small muted" style={{ margin: 0 }} data-testid="wa-opt-in-recorded"><T>Opt-in recorded.</T></p>}
        {note && <p className={note.ok ? 'small muted' : 'form-error'} role={note.ok ? 'status' : 'alert'} data-testid="wa-note">{note.text}</p>}
      </div>
    </section>
  );
}

/** One file of a message: a picture, a document or a voice note, or why it is not shown. "Read" only on a person's press, for a photo or a document; never for a voice note. */
function MediaItem({ m, canRead }: { m: ChatMessage; canRead: boolean }) {
  const tr = useTr();
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState<{ status: string; message: string | null; fields: Array<{ name: string; value: string; evidence: string }> } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const f = m.media!;
  if (!f.id || f.status !== 'stored') {
    return <p className="small muted" style={{ margin: 0 }} data-testid="wa-media" data-status={f.status}><Icon name="paperclip" size={14} /> <TD>{mediaWords(m.kind)}</TD>: <TD>{MEDIA_STATUS_WORDS[f.status] ?? MEDIA_STATUS_WORDS.not_stored!}</TD></p>;
  }
  async function doRead() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/inbox/whatsapp/media/${encodeURIComponent(f.id!)}/read`, json('POST')).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) { setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); return; }
    setRead(await r.json());
  }
  return (
    <div className="stack" data-testid="wa-media" data-status="stored" data-kind={f.kind}>
      {f.kind === 'image' && <img src={mediaUrl(f.id, true)} alt={tr('Photo from the customer')} className="wa-photo" data-testid="wa-photo" />}
      {f.kind === 'audio' && <audio controls preload="none" src={mediaUrl(f.id, true)} data-testid="wa-voice"><T>Voice note</T></audio>}
      {f.kind === 'pdf' && <a className="task-link" href={mediaUrl(f.id, true)} target="_blank" rel="noreferrer" data-testid="wa-document"><Icon name="file" size={16} /> <T>Open the document</T></a>}
      {f.kind === 'file' && <a className="task-link" href={mediaUrl(f.id, false)} data-testid="wa-download"><Icon name="paperclip" size={16} /> <T>Download the file</T></a>}
      {(f.kind === 'image' || f.kind === 'pdf') && canRead && !read && (
        <div><button type="button" className="button small" disabled={busy} onClick={() => void doRead()} data-testid="wa-read"><T>Read</T></button></div>
      )}
      {read && (
        <div className="note-box" style={{ display: 'block' }} data-testid="wa-read-result" data-status={read.status}>
          {read.status === 'read'
            ? <><p className="small muted" style={{ margin: 0 }}><T>Read from the file (check each value; nothing was saved):</T></p>
                <ul className="plain-list small">{read.fields.map((x) => <li key={x.name} dir="auto" data-testid="wa-read-field"><b>{x.name}</b>: {x.value}</li>)}</ul></>
            : <p style={{ margin: 0 }} className="small">{read.message ? <TD>{read.message}</TD> : <T>Nothing could be read from this file.</T>}</p>}
        </div>
      )}
      {err && <p className="form-error small" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
