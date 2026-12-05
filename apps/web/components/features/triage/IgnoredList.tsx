'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import type { IgnoredItem, IgnoredList as IgnoredData } from '@/lib/types';
import { EmptyState, Icon, Latin } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';

/** "Not read as RFQs": the mail the intake called noise in the last 14 days (sender, subject, time, why; never the text), searchable, each with "Make an RFQ from it". */
export function IgnoredList({ initial, othersCounts }: { initial?: IgnoredItem[]; othersCounts?: IgnoredData['othersCounts'] }) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const [term, setTerm] = useState('');
  const [items, setItems] = useState<IgnoredItem[] | null>(initial ?? null);
  const [err, setErr] = useState<string | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current && initial && term === '') { first.current = false; return; }
    first.current = false;
    let stale = false;
    const t = setTimeout(async () => {
      const r = await apiFetch(`/triage/ignored?q=${encodeURIComponent(term.trim())}`).catch(() => null);
      if (stale) return;
      if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
      setErr(null);
      setItems(((await r.json()) as IgnoredData).items);
    }, 300);
    return () => { stale = true; clearTimeout(t); };
  }, [term, initial, tr]);

  return (
    <div className="stack">
      <div className="controls-row toolbar">
        <form className="search" role="search" onSubmit={(e) => e.preventDefault()}>
          <Icon name="search" size={18} />
          <input name="q" type="search" dir="auto" value={term} onChange={(e) => setTerm(e.target.value)} placeholder={tr('Search sender, subject or reason')} aria-label={tr('Search sender, subject or reason')} data-testid="ignored-search" />
        </form>
      </div>
      {othersCounts && othersCounts.length > 0 && (
        <section className="note-box" data-testid="ignored-others">
          <Icon name="info" />
          <div>
            <p style={{ margin: 0 }}><T>In other people’s own mailboxes, last 14 days. Only they can see these mails; you see how many.</T></p>
            <ul style={{ margin: 0 }}>{othersCounts.map((o, i) => <li key={i}><Latin>{o.userName}</Latin>: {o.count}</li>)}</ul>
          </div>
        </section>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
      {!items && !err && <p className="muted" role="status"><T>Loading...</T></p>}
      {items && items.length === 0 && <div className="card" data-testid="ignored-empty"><EmptyState title={<T>Nothing here.</T>} icon="mail"><p style={{ margin: 0 }}>{term.trim() ? <T>No mail matches that search.</T> : <T>No mail has been set aside in the last 14 days.</T>}</p></EmptyState></div>}
      {items && items.length > 0 && (
        <ul className="triage-list" data-testid="ignored-list">
          {items.map((m) => <IgnoredRow key={m.id} m={m} when={m.receivedAt ? formatWhen(m.receivedAt, lang, zone) : ''} />)}
        </ul>
      )}
    </div>
  );
}

function IgnoredRow({ m, when }: { m: IgnoredItem; when: string }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function make() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/triage/ignored/${encodeURIComponent(m.id)}/make-rfq`, json('POST')).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    const b = (await r.json().catch(() => null)) as { id?: string } | null;
    if (b?.id) router.push(`/rfqs/${b.id}`);
  }
  return (
    <li className="card triage-card" data-testid="ignored-row">
      <div className="triage-top">
        <Icon name="mail" />
        <div className="triage-who">
          <b><Latin>{m.from || '-'}</Latin></b>
          <div className="triage-subject" dir="auto">{m.subject || tr('(no subject)')}</div>
        </div>
        <span className="muted small">{when}</span>
      </div>
      <p className="muted" style={{ margin: 0 }} data-testid="ignored-reason"><T>Why:</T> <span dir="auto">{m.reason}</span></p>
      <div className="row-wrap">
        <button type="button" className="button primary" disabled={busy || !m.canMake} aria-describedby={m.canMake ? undefined : `ig-${m.id}`} onClick={() => void make()}><Icon name="plus" /><T>Make an RFQ from it</T></button>
        {!m.canMake && <span className="muted small" id={`ig-${m.id}`} data-testid="ignored-cannot"><T>The mailbox copy is not available, so use the New RFQ form.</T></span>}
      </div>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </li>
  );
}
