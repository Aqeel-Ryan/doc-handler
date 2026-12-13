'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { alertKind, alertLine } from '@/lib/alerts';
import { formatWhen } from '@/lib/rfq';
import { paneHref } from '@/lib/pane';
import type { AlertItem, AlertList } from '@/lib/types';
import { Icon } from '@/components/ui';
import { T, TD, useLang, useTr, useZone } from '@/components/T';
import { ALERTS_CHANGED } from '@/components/layout/AlertBell';

/**
 * Your alerts, newest first: the kind in plain words with its icon, the line, the time and a link to the RFQ. Opening the page marks what it shows as read, so the next visit lists only what is new. Older ones load on request. The link opens the RFQ's pane in the inbox, on its
 * next step (decision 60) for a person with an inbox (`inbox`); a manager (no inbox) gets the RFQ's read-only page, where they decide what is addressed to them.
 */
export function AlertsView({ initial, inbox = false }: { initial: AlertList; inbox?: boolean }) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const [items, setItems] = useState<AlertItem[]>(initial.items);
  const [next, setNext] = useState<string | null>(initial.next);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Opening the page is the read (owner, 13 Dec): the alerts shown are marked read as it opens, and the next visit lists only what is new since.
  async function markShown(ids: string[]) {
    if (ids.length === 0) return;
    const r = await apiFetch('/alerts/read', json('POST', { ids })).catch(() => null);
    if (r && r.ok) window.dispatchEvent(new Event(ALERTS_CHANGED));
  }
  useEffect(() => { void markShown(initial.items.map((a) => a.id)); }, []);  
  async function more() {
    if (!next) return;
    setBusy(true); setErr(null);
    const r = await apiFetch(`/alerts?unread=1&before=${encodeURIComponent(next)}`).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    const b = (await r.json()) as AlertList;
    setItems((x) => [...x, ...b.items]);
    setNext(b.next);
    void markShown(b.items.map((a) => a.id));
  }
  return (
    <div className="stack">
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {items.length === 0 ? <p className="muted" data-testid="alerts-empty"><T>Nothing new. When something needs you, it shows up here.</T></p> : (
        <ul className="alert-list" data-testid="alert-list">
          {items.map((a) => {
            const k = alertKind(a.kind);
            return (
              <li key={a.id} className="card alert-row" data-testid="alert-item" data-kind={a.kind}>
                <Icon name={k.icon} />
                <div className="alert-body">
                  <b><TD>{k.label}</TD></b>
                  <div dir="auto" data-testid="alert-text">{alertLine(a.text, lang)}</div>
                  <span className="muted small">{formatWhen(a.createdAt, lang, zone)}</span>
                </div>
                {a.kind === 'mail_unhandled' && <Link className="button" href="/inbox?filter=possible" data-testid="alert-mail-link"><T>Open them in the inbox</T></Link>}
                {a.kind === 'lcl_digest_ready' && <Link className="button" href="/account/lcl-digest" data-testid="alert-digest-link"><T>Open my weekly list</T></Link>}
                {a.rfqId && <Link className="button" href={inbox ? paneHref(a.rfqId) : `/rfqs/${a.rfqId}`} data-testid="alert-link"><T>Open the RFQ</T></Link>}
              </li>
            );
          })}
        </ul>
      )}
      {next && <div><button type="button" className="button" disabled={busy} onClick={() => void more()} data-testid="alerts-more"><T>Show older alerts</T></button></div>}
    </div>
  );
}
