'use client';
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiFetch, errorInfo, json } from '@/lib/client';
import { fileSize } from '@/lib/inbox';
import { uiText } from '@/lib/tr';
import {
  AUTOSAVE_MS, canSend, editorHtml, FILE_WORDS, fileRoom, fileToBase64, keepLogoCid, parseRecipients, pastedText, recipientSummary, recipientText, safeLink, failureOf,
  type ComposeDraft, type ComposeKind,
} from '@/lib/compose';
import { Icon } from '@/components/ui';
import { Dialog, trapKeys } from '@/components/ui/Dialog';
import { T, TD, useLang, useTr, useTrD } from '@/components/T';

export type ComposeResult = 'sent' | 'kept' | 'discarded' | 'drafts';
type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'failed';
type Failure = { text: string; code: string | null; params: Record<string, unknown> };
export type ComposeTitle = ComposeKind | 'draft';
const TITLES: Record<ComposeTitle, string> = { new: uiText('New mail'), reply: uiText('Reply'), replyAll: uiText('Reply to all'), forward: uiText('Forward'), draft: uiText('Draft') };

/**
 * THE PLAIN COMPOSE EDITOR (ordinary mail: the draft lives in the person's OWN provider's Drafts folder, MARSA stores nothing of it, decision 13). It replaces the conversation pane (the right panel is absent
 * while composing); on a narrow screen the same pane is a full-screen dialog (same tree, so nothing typed is lost when the window is resized).
 *
 *  - Nothing sends by itself (decision 5): Send is a button the person presses, with the To, Cc and Subject in view just above it. There is no send shortcut.
 *  - The words, subject and addresses live in this component's memory. The only copy is the provider's draft, saved through PUT .../drafts/:id about 2 seconds after the person stops typing. Every save of a
 *    Gmail or IMAP draft replaces the message, so the id the last answer carried is the one used next. Calls are made one at a time, so an id is never used after it was replaced.
 *  - The body is a small contentEditable (bold, italic, lists, a link). A paste brings in the PLAIN TEXT only; the server sanitises the HTML again. The body has dir="auto": it keeps its own direction, the chrome flips.
 *  - The footer is already in the draft (the data-marsa-footer block, its logo as cid:marsa-footer-logo): it is shown with the logo from the person's own footer, and saved back as it was.
 *  - Escape asks: keep the draft in Drafts, discard it, or keep writing.
 */
export function ComposeEditor({ initial, title, commonAddress, fromCommon, footerOffer, logoDataUrl, narrow, onClose, onFooterOfferSeen, onContinueInRfq }: {
  initial: ComposeDraft; title: ComposeTitle; commonAddress: string | null; fromCommon: boolean; footerOffer: boolean; logoDataUrl: string | null; narrow: boolean;
  onClose: (how: ComposeResult) => void; onFooterOfferSeen: () => void;
  /** The plain draft's mail became an RFQ: its RFQ draft was made with the person's words; the screen opens it. */
  onContinueInRfq?: (r: { rfqId: string; reference: string; messageId: string }) => void;
}) {
  const tr = useTr();
  const trd = useTrD();
  const lang = useLang();
  const pane = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [to, setTo] = useState(recipientText(initial.to));
  const [cc, setCc] = useState(recipientText(initial.cc));
  const [bcc, setBcc] = useState(recipientText(initial.bcc));
  const [showBcc, setShowBcc] = useState(initial.bcc.length > 0);
  const [subject, setSubject] = useState(initial.subject);
  const [files, setFiles] = useState(initial.attachments);
  const [save, setSave] = useState<SaveState>('idle');
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [fail, setFail] = useState<Failure | null>(null);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [asking, setAsking] = useState<null | 'esc' | 'discard'>(null);
  const [offer, setOffer] = useState(footerOffer);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState('');
  const [linkErr, setLinkErr] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [gone, setGone] = useState(false);

  // the provider's draft: its id (replaced by every save), what the form holds now, and the one-at-a-time queue
  const idRef = useRef(initial.id);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const sendingRef = useRef(false);
  const form = useRef({ to, cc, bcc, subject });
  form.current = { to, cc, bcc, subject };
  const range = useRef<Range | null>(null);
  const mb = initial.mailboxId;
  const down = tr('The service is not answering. Try again in a moment.');
  const serial = <R,>(f: () => Promise<R>): Promise<R> => { const next = chain.current.then(f, f); chain.current = next.catch(() => undefined); return next; };

  // the body: set once (the editor then owns it); the footer's logo is shown from the person's own footer
  useLayoutEffect(() => { if (body.current) body.current.innerHTML = editorHtml(initial.html, logoDataUrl); }, []);
  useEffect(() => { body.current?.focus(); }, []);

  const touch = useCallback(() => {
    dirty.current = true; setSave('pending'); setSaveErr(null);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void serial(saveNow); }, AUTOSAVE_MS);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  /** One save of what is on screen (call inside `serial`). Only addresses that are addresses go: a half-typed one stays in its box and Send waits for it. */
  async function saveNow(): Promise<boolean> {
    while (dirty.current) {
      dirty.current = false; setSave('saving');
      const f = form.current;
      const html = keepLogoCid(body.current?.innerHTML ?? '', logoDataUrl);
      const r = await apiFetch(`/inbox/${mb}/drafts/${encodeURIComponent(idRef.current)}`, json('PUT', { to: parseRecipients(f.to).valid, cc: parseRecipients(f.cc).valid, bcc: parseRecipients(f.bcc).valid, subject: f.subject, html })).catch(() => null);
      if (!r || !r.ok) {
        dirty.current = true;
        const info = r ? await errorInfo(r) : null;
        setSave('failed'); setSaveErr(info?.text ?? down);
        if (info && (info.code === 'draft_gone' || info.code === 'already_sent')) { setGone(true); dirty.current = false; }
        return false;
      }
      const d = (await r.json()) as ComposeDraft;
      idRef.current = d.id; setFiles(d.attachments);
      setSave(dirty.current ? 'pending' : 'saved');
    }
    return true;
  }

  async function send() {
    if (sendingRef.current) return;   // a second click while the first is on its way is nothing
    const sum = recipientSummary(form.current);
    if (!canSend({ count: sum.count, invalid: sum.invalid, sending: false })) return;
    sendingRef.current = true; setSending(true); setFail(null);
    if (timer.current) clearTimeout(timer.current);
    const ok = await serial(async () => {
      if (!(await saveNow())) return { ok: false as const, f: { text: saveErrRef.current ?? down, code: null, params: {} } };
      const r = await apiFetch(`/inbox/${mb}/drafts/${encodeURIComponent(idRef.current)}/send`, json('POST')).catch(() => null);
      if (!r) return { ok: false as const, f: { text: down, code: null, params: {} } };
      if (!r.ok) { const i = await errorInfo(r); return { ok: false as const, f: { text: i.text, code: i.code, params: i.params } }; }
      return { ok: true as const };
    });
    if (ok.ok) { onClose('sent'); return; }
    sendingRef.current = false; setSending(false); setFail(ok.f);
    if (ok.f.code === 'already_sent' || ok.f.code === 'draft_gone') setGone(true);
  }
  const saveErrRef = useRef<string | null>(null);
  saveErrRef.current = saveErr;

  /** "Continue in the RFQ draft": the RFQ's own draft is made with the person's words; the plain draft stays in Drafts, so nothing is lost. */
  async function continueInRfq() {
    if (!onContinueInRfq) return;
    if (timer.current) clearTimeout(timer.current);
    const done = await serial(async () => {
      if (!(await saveNow())) return null;   // the latest words are saved first, so the RFQ draft carries them
      const r = await apiFetch(`/inbox/${mb}/drafts/${encodeURIComponent(idRef.current)}/continue-in-rfq`, json('POST')).catch(() => null);
      if (!r) return { f: { text: down, code: null as string | null, params: {} as Record<string, unknown> } };
      if (!r.ok) { const i = await errorInfo(r); return { f: { text: i.text, code: i.code, params: i.params } }; }
      return { made: (await r.json()) as { rfqId: string; reference: string; messageId: string } };
    });
    if (!done) return;
    if ('made' in done && done.made) onContinueInRfq(done.made); else if ('f' in done && done.f) setFail(done.f as Failure);
  }

  async function discard() {
    setAsking(null); setFail(null);
    if (timer.current) clearTimeout(timer.current);
    dirty.current = false;
    const r = await serial(() => apiFetch(`/inbox/${mb}/drafts/${encodeURIComponent(idRef.current)}`, { method: 'DELETE' }).catch(() => null));
    if (r && !r.ok && r.status !== 404) { const i = await errorInfo(r); return setFail({ text: i.text, code: i.code, params: i.params }); }
    if (!r) return setFail({ text: down, code: null, params: {} });
    onClose('discarded');
  }
  /** Keep the draft in Drafts: the last words are saved first. */
  async function keep(how: 'kept' | 'drafts') {
    setAsking(null);
    if (timer.current) clearTimeout(timer.current);
    const ok = await serial(saveNow);
    if (!ok && !gone) return setFail({ text: saveErrRef.current ?? down, code: null, params: {} });
    onClose(how);
  }

  // ── files ──
  async function addFiles(list: FileList | File[]) {
    setFileNote(null);
    for (const file of Array.from(list)) {
      const room = fileRoom(files, file.size);
      if (!room.ok) { setFileNote(`${file.name}: ${trd(FILE_WORDS[room.why])}`); continue; }
      const added = await serial(async () => {
        await saveNow();
        const r = await apiFetch(`/inbox/${mb}/drafts/${encodeURIComponent(idRef.current)}/attachments`, json('POST', { name: file.name, type: file.type || undefined, data: await fileToBase64(file) })).catch(() => null);
        if (!r) return { ok: false as const, text: down };
        if (!r.ok) return { ok: false as const, text: (await errorInfo(r)).text };
        const d = (await r.json()) as ComposeDraft; idRef.current = d.id; setFiles(d.attachments);
        return { ok: true as const };
      });
      if (!added.ok) setFileNote(`${file.name}: ${added.text}`);
    }
  }
  async function removeFile(id: string) {
    setFileNote(null);
    const res = await serial(async () => {
      await saveNow();
      const r = await apiFetch(`/inbox/${mb}/drafts/${encodeURIComponent(idRef.current)}/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
      if (!r) return down;
      if (!r.ok) return (await errorInfo(r)).text;
      const d = (await r.json()) as ComposeDraft; idRef.current = d.id; setFiles(d.attachments);
      return null;
    });
    if (res) setFileNote(res);
  }

  // ── the toolbar (document.execCommand is deprecated but is what every browser still offers for a small editor; the server sanitises what comes out) ──
  const cmd = (name: 'bold' | 'italic' | 'insertUnorderedList' | 'insertOrderedList') => { body.current?.focus(); document.execCommand(name); touch(); };
  const openLink = () => {
    const sel = window.getSelection();
    range.current = sel && sel.rangeCount && body.current?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    setLinkText(''); setLinkErr(false); setLinkOpen(true);
  };
  const applyLink = () => {
    const url = safeLink(linkText);
    if (!url) return setLinkErr(true);
    body.current?.focus();
    if (range.current) { const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(range.current); }
    const s = window.getSelection();
    if (s && s.isCollapsed) document.execCommand('insertHTML', false, `<a href="${url.replace(/"/g, '&quot;')}">${url.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a>`);
    else document.execCommand('createLink', false, url);
    setLinkOpen(false); touch();
  };
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (text) { document.execCommand('insertHTML', false, pastedText(text)); touch(); }
  };

  const sum = recipientSummary({ to, cc, bcc });
  const hasRecipient = sum.count > 0;
  const mayPress = canSend({ count: sum.count, invalid: sum.invalid, sending, blocked: gone });
  const outOfSync = save === 'failed';
  const fromAddress = initial.from;
  const common = fromCommon && commonAddress && parseRecipients(cc).valid.includes(commonAddress.toLowerCase());

  const onKey = (e: React.KeyboardEvent) => {
    if (asking || linkOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAsking('esc'); return; }
    if (narrow) trapKeys(pane.current, e);
  };
  // on a narrow screen the pane is a dialog: focus is already inside it; the page behind it does not take Tab
  const dialogProps = narrow ? { role: 'dialog' as const, 'aria-modal': true as const } : { role: 'region' as const };

  const savedWords = save === 'saving' ? tr('Saving…') : save === 'saved' ? tr('Saved') : save === 'failed' ? tr('Could not save: your text is still here') : save === 'pending' ? tr('Not saved yet') : '';
  const failure = fail ? failureOf(fail.code) : null;

  return (
    <section ref={pane} className={`compose${narrow ? ' compose-dialog' : ''}${dragging ? ' dragging' : ''}`} aria-labelledby="compose-h" data-testid="compose" data-mode="plain" data-narrow={narrow ? '' : undefined} {...dialogProps}
      onKeyDown={onKey}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }} onDragLeave={() => setDragging(false)}
      onDrop={(e) => { setDragging(false); if (e.dataTransfer.files.length) { e.preventDefault(); void addFiles(e.dataTransfer.files); } }}>
      <div className="compose-bar">
        <h2 id="compose-h" style={{ margin: 0 }} data-testid="compose-title"><TD>{TITLES[title]}</TD></h2>
        <span className="compose-save small" role="status" aria-live="polite" data-testid="compose-saved" data-state={save}>{savedWords}</span>
        <button type="button" className="button small compose-close" onClick={() => setAsking('esc')} data-testid="compose-close"><Icon name="x" size={16} /><T>Close</T></button>
      </div>

      {offer && (
        <p className="note-box" data-testid="footer-offer"><Icon name="info" /><span><T>Mail you write can carry your footer: your details and logo.</T>{' '}
          <Link href="/account/footer" onClick={() => { onFooterOfferSeen(); setOffer(false); }} data-testid="footer-offer-link"><T>Set up your footer</T></Link></span>
          <button type="button" className="button small" onClick={() => { onFooterOfferSeen(); setOffer(false); }} data-testid="footer-offer-dismiss"><T>Not now</T></button></p>
      )}

      <p className="small muted compose-from" data-testid="compose-from" style={{ margin: 0 }}><T>From:</T> <bdi dir="ltr">{fromAddress}</bdi></p>
      {common && <p className="small muted" style={{ margin: 0 }} data-testid="compose-cc-why"><Icon name="info" size={14} /> <T>Replies to the common mailbox go from your own mailbox, with the common mailbox in Cc.</T></p>}

      <div className="compose-fields">
        <label className="field"><span><T>To</T></span>
          <input className="input" name="composeTo" dir="ltr" autoComplete="off" value={to} onChange={(e) => { setTo(e.target.value); touch(); }} data-testid="compose-to" aria-invalid={parseRecipients(to).invalid.length > 0 || undefined} /></label>
        <label className="field"><span><T>Cc</T></span>
          <input className="input" name="composeCc" dir="ltr" autoComplete="off" value={cc} onChange={(e) => { setCc(e.target.value); touch(); }} data-testid="compose-cc" aria-invalid={parseRecipients(cc).invalid.length > 0 || undefined} /></label>
        {showBcc
          ? <label className="field"><span><T>Bcc</T></span><input className="input" name="composeBcc" dir="ltr" autoComplete="off" value={bcc} onChange={(e) => { setBcc(e.target.value); touch(); }} data-testid="compose-bcc" /></label>
          : <div><button type="button" className="button small" onClick={() => setShowBcc(true)} data-testid="compose-show-bcc" aria-expanded="false"><T>Add Bcc</T></button></div>}
        {sum.invalid.length > 0 && <p className="form-error" role="alert" style={{ margin: 0 }} data-testid="compose-bad-address"><T>These are not email addresses:</T> <bdi dir="ltr">{sum.invalid.join(', ')}</bdi></p>}
        <label className="field"><span><T>Subject</T></span>
          <input className="input" name="composeSubject" dir="auto" value={subject} onChange={(e) => { setSubject(e.target.value); touch(); }} data-testid="compose-subject" /></label>
      </div>

      <div className="compose-editor">
        <div className="compose-tools" role="toolbar" aria-label={tr('Text style')} aria-controls="compose-body">
          <button type="button" className="button small" onClick={() => cmd('bold')} data-testid="tool-bold" aria-label={tr('Bold')} title={tr('Bold')}><b aria-hidden="true">B</b></button>
          <button type="button" className="button small" onClick={() => cmd('italic')} data-testid="tool-italic" aria-label={tr('Italic')} title={tr('Italic')}><i aria-hidden="true">I</i></button>
          <button type="button" className="button small" onClick={() => cmd('insertUnorderedList')} data-testid="tool-ul" aria-label={tr('Bulleted list')} title={tr('Bulleted list')}><span aria-hidden="true">•</span></button>
          <button type="button" className="button small" onClick={() => cmd('insertOrderedList')} data-testid="tool-ol" aria-label={tr('Numbered list')} title={tr('Numbered list')}><span aria-hidden="true">1.</span></button>
          <button type="button" className="button small" onClick={openLink} data-testid="tool-link" aria-label={tr('Link')} title={tr('Link')} aria-expanded={linkOpen}><Icon name="link" size={16} /></button>
        </div>
        {linkOpen && (
          <div className="compose-link row-wrap" data-testid="link-form">
            <label className="field" style={{ margin: 0, flex: '1 1 220px' }}><span><T>Link address</T></span>
              <input className="input" name="composeLink" dir="ltr" value={linkText} autoFocus aria-invalid={linkErr || undefined} onChange={(e) => { setLinkText(e.target.value); setLinkErr(false); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyLink(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setLinkOpen(false); body.current?.focus(); } }} data-testid="link-input" /></label>
            <button type="button" className="button small primary" onClick={applyLink} data-testid="link-apply"><T>Add link</T></button>
            <button type="button" className="button small" onClick={() => { setLinkOpen(false); body.current?.focus(); }}><T>Cancel</T></button>
            {linkErr && <p className="form-error" role="alert" style={{ margin: 0 }}><T>Use an address that starts with http, https or mailto.</T></p>}
          </div>
        )}
        <div id="compose-body" ref={body} className="compose-body" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={tr('Message')} dir="auto" spellCheck data-testid="compose-body"
          onInput={touch} onPaste={onPaste} onDrop={(e) => { if (!e.dataTransfer.files.length) e.preventDefault(); }} />
      </div>

      <div className="compose-files" data-testid="compose-files">
        <input ref={picker} type="file" multiple hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} data-testid="compose-file-input" aria-label={tr('Add files')} />
        <div className="row-wrap">
          <button type="button" className="button small" onClick={() => picker.current?.click()} data-testid="compose-add-file"><Icon name="paperclip" size={16} /><T>Add files</T></button>
          <span className="small muted"><T>Up to 20 MB a file and 25 MB in all. You can also drop files here.</T></span>
        </div>
        {files.filter((f) => !f.inline).length > 0 && (
          <ul className="attachments" aria-label={tr('Files on this mail')} data-testid="compose-file-list">
            {files.filter((f) => !f.inline).map((f) => (
              <li key={f.id} data-testid="compose-file">
                <Icon name="paperclip" /><span className="att-name" dir="auto">{f.name}</span><span className="small muted"><bdi>{fileSize(f.size, lang)}</bdi></span>
                <button type="button" className="button small" onClick={() => void removeFile(f.id)} data-testid="compose-file-remove" aria-label={tr('Remove {name}', { name: f.name })}><T>Remove</T></button>
              </li>
            ))}
          </ul>
        )}
        {fileNote && <p className="form-error" role="alert" style={{ margin: 0 }} data-testid="compose-file-note">{fileNote}</p>}
      </div>

      {fail && (
        <div className="note-box error" role="alert" data-testid="compose-fail" data-code={fail.code ?? ''}>
          <Icon name="alert" /><span>{fail.text.replace('{reference}', String(fail.params.reference ?? ''))}</span>
          {failure === 'rfq_mail' && typeof fail.params.rfqId === 'string' && <Link className="button small" href={`/rfqs/${fail.params.rfqId}`}><T>Open the RFQ</T></Link>}
          {failure === 'rfq_mail' && onContinueInRfq && <button type="button" className="button small primary" data-testid="continue-in-rfq" onClick={() => void continueInRfq()}><T>Continue in the RFQ draft</T></button>}
          {(failure === 'send_not_allowed' || failure === 'manage_needed' || failure === 'reconnect_needed') && <Link className="button small" href="/mailboxes"><T>Open Mailboxes</T></Link>}
          {gone && <button type="button" className="button small" onClick={() => onClose('kept')}><T>Close</T></button>}
        </div>
      )}
      {outOfSync && saveErr && <p className="form-error" role="status" style={{ margin: 0 }} data-testid="compose-save-error">{saveErr}</p>}

      <div className="compose-review" data-testid="compose-summary" aria-label={tr('What will be sent')} role="group">
        <p className="small" style={{ margin: 0 }}><b><T>To:</T></b> <bdi dir="ltr">{sum.to.join(', ') || tr('nobody yet')}</bdi>{sum.cc.length > 0 && <> · <b><T>Cc:</T></b> <bdi dir="ltr">{sum.cc.join(', ')}</bdi></>}{sum.bcc.length > 0 && <> · <b><T>Bcc:</T></b> <bdi dir="ltr">{sum.bcc.join(', ')}</bdi></>}</p>
        <p className="small" style={{ margin: 0 }}><b><T>Subject:</T></b> <span dir="auto">{subject || tr('(no subject)')}</span>{files.filter((f) => !f.inline).length > 0 && <> · <T vars={{ n: files.filter((f) => !f.inline).length }}>{'Files: {n}'}</T></>}</p>
      </div>
      <div className="compose-actions row-wrap">
        <button type="button" className="button primary" disabled={!mayPress} onClick={() => void send()} data-testid="compose-send" aria-describedby={!hasRecipient ? 'compose-send-why' : undefined}><Icon name="send" /><T>Send</T></button>
        <button type="button" className="button" onClick={() => void keep('drafts')} data-testid="compose-open-drafts"><T>Open in drafts</T></button>
        <button type="button" className="button danger" onClick={() => setAsking('discard')} data-testid="compose-discard"><Icon name="trash" size={16} /><T>Discard</T></button>
        {!hasRecipient && <span id="compose-send-why" className="small muted" data-testid="compose-send-why"><T>Add an address to send this to.</T></span>}
        {sending && <span className="small muted" role="status"><T>Sending…</T></span>}
      </div>

      {asking === 'discard' && (
        <Dialog labelledBy="discard-h" alert testId="discard-dialog" onEscape={() => setAsking(null)}>
          <h3 id="discard-h" style={{ margin: 0 }}><T>Discard this draft?</T></h3>
          <p style={{ margin: 0 }}><T>The draft is deleted from your Drafts folder. This cannot be undone.</T></p>
          <div className="row-wrap">
            <button type="button" className="button danger" onClick={() => void discard()} data-testid="discard-confirm"><T>Discard the draft</T></button>
            <button type="button" className="button" onClick={() => setAsking(null)} data-testid="discard-cancel"><T>Keep writing</T></button>
          </div>
        </Dialog>
      )}
      {asking === 'esc' && (
        <Dialog labelledBy="leave-h" alert testId="leave-dialog" onEscape={() => setAsking(null)}>
          <h3 id="leave-h" style={{ margin: 0 }}><T>Keep this draft or discard it?</T></h3>
          <p style={{ margin: 0 }}><T>If you keep it, it waits in your Drafts folder.</T></p>
          <div className="row-wrap">
            <button type="button" className="button primary" onClick={() => void keep('kept')} data-testid="leave-keep"><T>Keep the draft</T></button>
            <button type="button" className="button danger" onClick={() => void discard()} data-testid="leave-discard"><T>Discard it</T></button>
            <button type="button" className="button" onClick={() => setAsking(null)} data-testid="leave-continue"><T>Keep writing</T></button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
