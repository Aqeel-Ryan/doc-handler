'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen, MODEL_KIND_WORDS, triageReason } from '@/lib/rfq';
import type { TriageItem, TriageList as TriageData, TriageMail } from '@/lib/types';
import { Icon, Latin, StatusPill } from '@/components/ui';
import { T, TD, useLang, useTr } from '@/components/T';

/**
 * Mail that needs a person: amber cards, newest first. Each says who sent it, the subject, when, and why it was not made into an RFQ by itself. "Show mail" reads the original from the mailbox
 * now (it is not kept); "Make an RFQ from it" and "Not for us" are the two decisions.
 */
export function TriageList({ initial }: { initial?: TriageItem[] }) {
  const tr = useTr();
  const lang = useLang();
  const router = useRouter();
  const [items, setItems] = useState<TriageItem[] | null>(initial ?? null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await apiFetch('/triage').catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    setItems(((await r.json()) as TriageData).items);
  }, [tr]);
  useEffect(() => { if (!initial) void load(); }, [initial, load]);

  if (err) return <p className="form-error" role="alert">{err}</p>;
  if (!items) return <p className="muted" role="status"><T>Loading...</T></p>;
  if (items.length === 0) return <p className="muted" data-testid="triage-empty"><T>No mail needs a person right now.</T></p>;
  return (
    <ul className="triage-list" data-testid="triage-list">
      {items.map((m) => <TriageCard key={m.id} m={m} when={formatWhen(m.receivedAt, lang)} onDone={(id) => { setItems((x) => (x ? x.filter((i) => i.id !== id) : x)); router.refresh(); }} />)}
    </ul>
  );
}

function TriageCard({ m, when, onDone }: { m: TriageItem; when: string; onDone: (id: string) => void }) {
  const tr = useTr();
  const router = useRouter();
  const reason = triageReason(m.kind, m.reason);
  const [mail, setMail] = useState<TriageMail | 'gone' | 'loading' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function show() {
    if (mail && mail !== 'gone') return setMail(null);
    setMail('loading'); setErr(null);
    const r = await apiFetch(`/triage/${encodeURIComponent(m.id)}/mail`).catch(() => null);
    if (r && r.status === 404) return setMail('gone');
    if (!r || !r.ok) { setMail(null); return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); }
    setMail((await r.json()) as TriageMail);
  }
  async function decide(path: 'make-rfq' | 'not-for-us') {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/triage/${encodeURIComponent(m.id)}/${path}`, json('POST')).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    if (path === 'make-rfq') {
      const b = (await r.json().catch(() => null)) as { id?: string } | null;
      if (b?.id) return router.push(`/rfqs/${b.id}`);
    }
    onDone(m.id);
  }
  return (
    <li className="card triage-card" data-testid="triage-card">
      <div className="triage-top">
        <Icon name="mail" />
        <div className="triage-who">
          <b><Latin>{m.fromName || m.from}</Latin></b>{m.fromName && <span className="muted small"> <Latin>{m.from}</Latin></span>}
          <div className="triage-subject" dir="auto">{m.subject || tr('(no subject)')}</div>
        </div>
        <span className="muted small">{when}</span>
      </div>
      {m.label === 'probably_not_rfq' && <p style={{ margin: 0 }} data-testid="triage-label"><StatusPill tone="neutral" icon="ban"><T>Probably not an RFQ</T></StatusPill>{m.modelKind && MODEL_KIND_WORDS[m.modelKind] ? <> <span className="muted small"><TD>{MODEL_KIND_WORDS[m.modelKind]!}</TD></span></> : null}</p>}
      <p className="triage-reason">{reason.plain ? reason.text : <TD>{reason.text}</TD>}</p>
      <div className="row-wrap">
        <button type="button" className="button" aria-expanded={mail !== null} onClick={() => void show()}><Icon name="eye" /><T>Show mail</T></button>
        <button type="button" className="button primary" disabled={busy} onClick={() => void decide('make-rfq')}><Icon name="plus" /><T>Make an RFQ from it</T></button>
        <button type="button" className="button" disabled={busy} onClick={() => void decide('not-for-us')}><Icon name="ban" /><T>Not for us</T></button>
      </div>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {mail === 'loading' && <p className="muted small" role="status" style={{ margin: 0 }}><T>Reading the mail from the mailbox...</T></p>}
      {mail === 'gone' && <p className="note-box" role="status"><Icon name="info" /><span><T>The mailbox no longer has this mail.</T></span></p>}
      {mail && mail !== 'gone' && mail !== 'loading' && (
        <section className="mail-panel" data-testid="mail-panel" aria-label={tr('The mail')}>
          <p className="note-box"><Icon name="info" /><span><T>The text is read from the mailbox now and is not kept.</T></span></p>
          <dl className="facts">
            <div><dt><T>From</T></dt><dd><Latin>{mail.from}</Latin></dd></div>
            <div><dt><T>Subject</T></dt><dd dir="auto">{mail.subject}</dd></div>
            <div><dt><T>Date</T></dt><dd>{mail.date}</dd></div>
          </dl>
          <pre className="mail-text" dir="auto" tabIndex={0}>{mail.text}</pre>
          {mail.truncated && <p className="muted small" style={{ margin: 0 }}><T>Shortened: open the mail in your mailbox to read the rest.</T></p>}
        </section>
      )}
    </li>
  );
}

/** The amber collapsible on the board: "N mails need a person", opened by a button, holds the list. */
export function TriageBanner({ count }: { count: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="banner-block" data-testid="triage-banner">
      <div className="banner-row need" role="status">
        <Icon name="mail" />
        <span>{count === 1 ? <T>1 mail needs a person</T> : <T vars={{ n: count }}>{'{n} mails need a person'}</T>}</span>
        <button type="button" className="button grow" aria-expanded={open} aria-controls="triage-panel" onClick={() => setOpen(!open)}>
          {open ? <T>Hide them</T> : <T>Show them</T>}<Icon name="chevronDown" size={16} />
        </button>
      </div>
      {open && <div id="triage-panel" className="triage-panel"><TriageList /></div>}
    </div>
  );
}
