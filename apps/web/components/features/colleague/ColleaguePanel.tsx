'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { STATE_WORDS, TEMPLATE_ORDER, TEMPLATE_WORDS, type ColleagueList, type ColleagueQuestion, type ColleagueTemplate } from '@/lib/colleague';
import { formatWhen } from '@/lib/rfq';
import { Card, Icon, StatusPill } from '@/components/ui';
import { T, TD, useLang, useTr, useTrD, useZone } from '@/components/T';
import { DraftFooter } from '@/components/features/quotation/DraftFooter';

/**
 * ASK A COLLEAGUE (decision 48). "Ask a colleague" makes a DRAFT mail to a person INSIDE the company (the server refuses any other address); you read it and press Send, the same Send as every mail.
 * The reply links to this RFQ by its thread and the RFQ says "Waiting on a colleague" until it arrives; then you ENTER the answer here (a short text, and a yes or no or a figure where the question has one).
 * MARSA does not read the colleague's mail and keeps none of it: only what you enter is kept, with who entered it and when.
 */
export function ColleaguePanel({ rfqId, canEdit }: { rfqId: string; canEdit: boolean }) {
  const [data, setData] = useState<ColleagueList | null>(null);
  const load = useCallback(async () => {
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/colleague-questions`).catch(() => null);
    if (r?.ok) setData((await r.json()) as ColleagueList);
  }, [rfqId]);
  useEffect(() => { void load(); }, [load]);
  const waiting = data?.questions.filter((q) => q.state === 'waiting').length ?? 0;
  const replied = data?.questions.filter((q) => q.state === 'replied').length ?? 0;
  const [open, setOpen] = useState(false);
  const pending = data?.questions.some((q) => q.state !== 'answered') ?? false;
  useEffect(() => { if (pending || window.location.hash === '#colleague') setOpen(true); }, [pending]);
  return (
    <Card as="section" className="section-card" aria-labelledby="colleague-h" data-testid="colleague-panel" id="colleague">
      <details className="fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary data-testid="colleague-toggle"><h2 id="colleague-h"><T>Ask a colleague</T></h2><Icon name="chevronDown" size={16} /></summary>
      <p className="muted small" style={{ margin: 0 }}><T>MARSA writes a draft mail to a colleague inside the company. You read it and press Send. The colleague needs no account. Only an address inside the company is accepted.</T></p>
      {(waiting > 0 || replied > 0) && (
        <p className="row-wrap" style={{ margin: 0 }} data-testid="colleague-waiting">
          {waiting > 0 && <StatusPill tone="need" icon="clock"><T>Waiting on a colleague</T></StatusPill>}
          {replied > 0 && <StatusPill tone="need" icon="mail"><T>A colleague replied: enter the answer</T></StatusPill>}
        </p>
      )}
      {canEdit && <AskForm rfqId={rfqId} onMade={() => void load()} />}
      {data && data.questions.length === 0 && <p className="muted" style={{ margin: 0 }} data-testid="colleague-none"><T>No question has been asked yet.</T></p>}
      <ul className="stack plain-list">{(data?.questions ?? []).map((q) => <li key={q.id}><Question rfqId={rfqId} q={q} canEdit={canEdit} limit={data!.answerMax} reload={() => void load()} /></li>)}</ul>
      </details>
    </Card>
  );
}

/** The form that makes the draft. `template` and `flagKind` are fixed when the button sits beside a cargo flag. */
export function AskForm({ rfqId, template, flagKind, onMade, compact = false }: { rfqId: string; template?: ColleagueTemplate; flagKind?: string; onMade?: () => void; compact?: boolean }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [open, setOpen] = useState(!compact);
  const [tpl, setTpl] = useState<ColleagueTemplate>(template ?? 'space_cutoff');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function make() {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/colleague-questions`, json('POST', { template: tpl, to: to.trim(), ...(note.trim() ? { note: note.trim() } : {}), ...(flagKind ? { flagKind } : {}) })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg({ ok: false, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    setNote(''); setMsg({ ok: true, text: tr('The draft is made. Read it in the “Ask a colleague” card of this request, then press Send.') });
    onMade?.(); router.refresh();
  }
  if (!open) return <div><button type="button" className="button" onClick={() => setOpen(true)} data-testid="ask-colleague-open"><Icon name="mail" size={16} /><T>Ask a colleague</T></button></div>;
  return (
    <div className="stack" data-testid="ask-colleague-form" style={{ gap: 8 }}>
      {!template && (
        <label className="field" style={{ maxInlineSize: 320 }}><span><T>Your question</T></span>
          <select className="input" name="colleagueTemplate" value={tpl} onChange={(e) => setTpl(e.target.value as ColleagueTemplate)} data-testid="colleague-template">
            {TEMPLATE_ORDER.map((k) => <option key={k} value={k}>{trd(TEMPLATE_WORDS[k])}</option>)}
          </select></label>
      )}
      <label className="field" style={{ maxInlineSize: 360 }}><span><T>The colleague's email address (inside the company)</T></span>
        <input className="input" name="colleagueTo" type="email" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} data-testid="colleague-to" autoComplete="off" /></label>
      <label className="field"><span>{tpl === 'other' ? <T>Write your question</T> : <T>Something to add (optional)</T>}</span>
        <textarea name="colleagueNote" rows={3} maxLength={500} dir="auto" value={note} onChange={(e) => setNote(e.target.value)} data-testid="colleague-note" /></label>
      <div className="row-wrap">
        <button type="button" className="button primary" disabled={busy || !to.trim() || (tpl === 'other' && !note.trim())} onClick={() => void make()} data-testid="colleague-make"><Icon name="edit" size={16} /><T>Make the draft</T></button>
        {compact && <button type="button" className="button" onClick={() => setOpen(false)}><T>Cancel</T></button>}
      </div>
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid="colleague-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </div>
  );
}

function Question({ rfqId, q, canEdit, limit, reload }: { rfqId: string; q: ColleagueQuestion; canEdit: boolean; limit: number; reload: () => void }) {
  const lang = useLang();
  const zone = useZone();
  return (
    <article className="draft" data-testid="colleague-question" data-state={q.state} data-template={q.template}>
      <p className="draft-to">
        <Icon name="mail" size={18} />
        <span><TD>{TEMPLATE_WORDS[q.template]}</TD> · <span dir="ltr">{q.to}</span></span>{' '}
        <StatusPill tone={q.state === 'answered' ? 'ok' : 'need'} icon={q.state === 'answered' ? 'check' : q.state === 'draft' ? 'edit' : 'clock'}><TD>{STATE_WORDS[q.state]}</TD></StatusPill>
      </p>
      <p className="muted small" style={{ margin: 0 }}>{formatWhen(q.askedAt, lang, zone)}{q.askedBy ? <> · <span dir="auto">{q.askedBy}</span></> : null}</p>
      {q.state === 'draft' && <DraftMail rfqId={rfqId} q={q} canEdit={canEdit} reload={reload} />}
      {(q.state === 'waiting' || q.state === 'replied') && canEdit && <AnswerForm rfqId={rfqId} q={q} limit={limit} reload={reload} />}
      {q.answer && (
        <div className="stack" style={{ gap: 4 }} data-testid="colleague-answer">
          <p style={{ margin: 0 }} dir="auto">{q.answer.text}</p>
          {q.answer.yesNo && <p style={{ margin: 0 }}><b>{q.answer.yesNo === 'yes' ? <T>Yes</T> : <T>No</T>}</b></p>}
          {q.answer.figure != null && <p style={{ margin: 0 }}><b dir="ltr">{q.answer.figure.toLocaleString('en-US')} {q.answer.unit ?? ''}</b></p>}
          <p className="muted small" style={{ margin: 0 }}><T vars={{ name: q.answer.by ?? '', when: formatWhen(q.answer.at, lang, zone) }}>{'Entered by {name}, {when}'}</T>{' '}{q.answer.fromMail ? <T>from the colleague's reply</T> : <T>not from a mail</T>}</p>
        </div>
      )}
    </article>
  );
}

/** The draft mail, read here and sent through the ONE Send route (the hash of what is on screen goes with the click). */
function DraftMail({ rfqId, q, canEdit, reload }: { rfqId: string; q: ColleagueQuestion; canEdit: boolean; reload: () => void }) {
  const tr = useTr();
  const router = useRouter();
  const [v, setV] = useState<{ hash: string; subject: string; body: string } | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [footerStale, setFooterStale] = useState(false);
  const [footerKey, setFooterKey] = useState(0);
  const base = `/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(q.messageId)}`;
  const load = useCallback(async () => {
    const r = await apiFetch(base).catch(() => null);
    if (!r?.ok) return;
    const b = (await r.json()) as { hash: string; subject: string; body: string };
    setV(b); setSubject(b.subject); setBody(b.body);
  }, [base]);
  useEffect(() => { void load(); }, [load]);
  const onFooter = useCallback((s: { changed: boolean; hash: string }) => setFooterStale(s.changed), []);
  const dirty = !!v && (subject !== v.subject || body !== v.body);
  const down = tr('The service is not answering. Try again in a moment.');
  async function save() {
    setBusy(true); setMsg(null);
    const r = await apiFetch(base, json('PATCH', { subject, body })).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : down });
    setMsg({ ok: true, text: tr('Saved') }); await load();
  }
  async function sendIt() {
    setBusy(true); setMsg(null);
    const cur = await apiFetch(base).catch(() => null);
    if (!cur?.ok) { setBusy(false); return setMsg({ ok: false, text: down }); }
    const view = (await cur.json()) as { hash: string; subject: string; body: string };
    if (view.subject !== subject || view.body !== body) { setBusy(false); setMsg({ ok: false, text: tr('The message changed after you opened it. Read it again, then press Send.') }); return void load(); }
    const r = await apiFetch(`${base}/send`, json('POST', { content_hash: view.hash })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg({ ok: false, text: down });
    if (!r.ok) {
      const b = (await r.clone().json().catch(() => null)) as { error?: { code?: string } } | null;
      if (b?.error?.code === 'footer_changed') setFooterKey((k) => k + 1);
      return setMsg({ ok: false, text: b?.error?.code === 'sanctions_blocked' ? tr('A possible sanctions match must be reviewed before this can be sent.') : await errorText(r) });
    }
    setMsg({ ok: true, text: tr('Sent') }); reload(); router.refresh();
  }
  if (!v) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <label className="field"><span><T>Subject</T></span><input className="input" name="colleagueSubject" dir="auto" value={subject} readOnly={!canEdit} onChange={(e) => setSubject(e.target.value)} data-testid="colleague-subject" /></label>
      <label className="field"><span><T>Message</T></span><textarea name="colleagueBody" rows={8} dir="auto" value={body} readOnly={!canEdit} onChange={(e) => setBody(e.target.value)} data-testid="colleague-body" /></label>
      <DraftFooter rfqId={rfqId} id={q.messageId} canEdit={canEdit} reload={footerKey} gap={8} onState={onFooter} />
      {canEdit && (
        <div className="save-row">
          <button type="button" className="button" disabled={busy || !dirty} onClick={() => void save()} data-testid="colleague-save"><T>Save the draft</T></button>
          <button type="button" className="button primary" disabled={busy || dirty || footerStale} onClick={() => void sendIt()} data-testid="colleague-send"><Icon name="send" /><T>Send</T></button>
          {dirty && <span className="muted small"><T>Save your changes before you send.</T></span>}
        </div>
      )}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid="colleague-send-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </div>
  );
}

/** The coordinator ENTERS the answer: a few words, and a yes or no, or a figure with its unit, where the question has one. */
function AnswerForm({ rfqId, q, limit, reload }: { rfqId: string; q: ColleagueQuestion; limit: number; reload: () => void }) {
  const tr = useTr();
  const router = useRouter();
  const [text, setText] = useState('');
  const [yn, setYn] = useState<'yes' | 'no' | null>(null);
  const [figure, setFigure] = useState('');
  const [unit, setUnit] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const fig = figure.trim() === '' ? null : Number(figure.replace(/,/g, ''));
  const bad = fig != null && !Number.isFinite(fig);
  async function save() {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/colleague-questions/${encodeURIComponent(q.id)}/answer`, json('POST', { text: text.trim(), ...(q.structured === 'yes_no' ? { yesNo: yn } : {}), ...(q.structured === 'figure' ? { figure: fig, unit: unit.trim() || null } : {}) })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setMsg(await errorText(r));
    reload(); router.refresh();
  }
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="colleague-answer-form">
      <p className="muted small" style={{ margin: 0 }}><T>What did your colleague say? Write the answer here: MARSA does not read the colleague's mail.</T></p>
      {q.structured === 'yes_no' && (
        <fieldset className="row-wrap" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="visually-hidden"><T>Yes or no</T></legend>
          <label className="choice-row"><input type="radio" name={`yn-${q.id}`} checked={yn === 'yes'} onChange={() => setYn('yes')} data-testid="answer-yes" /><span><T>Yes</T></span></label>
          <label className="choice-row"><input type="radio" name={`yn-${q.id}`} checked={yn === 'no'} onChange={() => setYn('no')} data-testid="answer-no" /><span><T>No</T></span></label>
        </fieldset>
      )}
      {q.structured === 'figure' && (
        <div className="row-wrap">
          <label className="field" style={{ maxInlineSize: 180 }}><span><T>The figure</T></span><input className="input" name="answerFigure" inputMode="decimal" dir="ltr" value={figure} onChange={(e) => setFigure(e.target.value)} data-testid="answer-figure" aria-invalid={bad} /></label>
          <label className="field" style={{ maxInlineSize: 140 }}><span><T>Unit or currency</T></span><input className="input" name="answerUnit" maxLength={12} dir="ltr" value={unit} onChange={(e) => setUnit(e.target.value)} data-testid="answer-unit" /></label>
        </div>
      )}
      <label className="field"><span><T>The answer</T></span><textarea name="answerText" rows={3} maxLength={limit} dir="auto" value={text} onChange={(e) => setText(e.target.value)} data-testid="answer-text" /></label>
      <div className="row-wrap">
        <button type="button" className="button primary" disabled={busy || !text.trim() || bad} onClick={() => void save()} data-testid="answer-save"><Icon name="check" size={16} /><T>Save the answer</T></button>
        <span className="muted small"><T vars={{ n: text.length, max: limit }}>{'{n} of {max} characters'}</T></span>
      </div>
      {msg && <p className="form-error" role="alert" style={{ margin: 0 }}>{msg}</p>}
    </div>
  );
}
