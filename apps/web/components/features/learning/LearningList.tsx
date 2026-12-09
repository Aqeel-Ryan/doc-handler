'use client';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { LearnEntry, LearnSettings } from '@/lib/learning';
import { valueText } from '@/lib/learning';
import { Card, Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

/**
 * WHAT SPOT HAS LEARNED (docs/plans/LEARNING.md 3.9; decision 46). The list of entries with what each came from (partner text, or a short name or place; a hash only for anything else), its value, its state, how often people
 * agreed, how often they corrected it, and when it was last used, with Revoke (the Owner, and a coordinator who may see the entry). The Owner also has "Pause all learning" and one switch per kind that decides only when
 * the "recommended" mark is dropped (off until switched on; counts decide, not weeks). Everything is done by the server; this only draws it.
 */
const KIND: Record<string, ReactNode> = {
  place: <T>Places</T>, customer_name: <T>Customer names</T>, customer_pick: <T>Customer picks</T>, image_words: <T>Words read from images</T>,
};
const STATE: Record<LearnEntry['state'], ReactNode> = { learning: <T>Learning</T>, recommended: <T>Recommended</T>, trusted: <T>Trusted</T>, revoked: <T>Revoked</T> };

export function LearningList({ entries, paused, settings }: { entries: LearnEntry[]; paused: boolean; /** The Owner's controls: absent for a coordinator. */ settings: LearnSettings | null }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(method: 'POST' | 'PUT', path: string, body?: unknown) {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, json(method, body ?? {})).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }

  return (
    <div className="stack">
      {paused && <p className="notice" role="status" data-testid="learning-paused-note"><Icon name="alert" size={18} /> <T>Learning is paused. Nothing is suggested or applied and no entry changes; reviews are still recorded.</T></p>}
      {settings && (
        <Card as="section" className="section-card" aria-labelledby="learn-controls-h" data-testid="learning-controls">
          <h2 id="learn-controls-h"><T>What Spot learns</T></h2>
          <label className="check-row">
            <input type="checkbox" name="learning-pause" data-testid="learning-pause" checked={paused} disabled={busy} onChange={(e) => void send('PUT', '/learning/pause', { paused: e.target.checked })} />
            <span><b><T>Pause all learning</T></b> <span className="muted small"><T>Nothing is suggested or applied while this is on, and no entry changes.</T></span></span>
          </label>
          <p className="muted small" style={{ margin: 0 }}><T>After 3 agreeing reviews from 2 different requests, a value is shown filled in and marked recommended. Switching a kind on below lets it drop the mark once enough answers given without seeing the value agreed. Off until you switch it on.</T></p>
          <ul className="plain-list" data-testid="learning-switches">
            {settings.kinds.filter((k) => k.switchable).map((k) => (
              <li key={k.kind}>
                <label className="check-row">
                  <input type="checkbox" name={`learning-switch-${k.kind}`} data-testid={`learning-switch-${k.kind}`} checked={k.trusted} disabled={busy} onChange={(e) => void send('PUT', '/learning/kinds', { kind: k.kind, trusted: e.target.checked })} />
                  <span><b>{KIND[k.kind] ?? k.kind}</b> <span className="muted small"><T vars={{ n: k.threshold ?? 0 }}>{'Drops the mark after {n} agreed answers given without seeing the value'}</T></span></span>
                </label>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
      <Card as="section" className="section-card" aria-labelledby="learn-list-h" data-testid="learning-list">
        <h2 id="learn-list-h"><T>What has been learned</T></h2>
        {entries.length === 0 ? <p data-testid="learning-empty"><T>Nothing has been learned yet.</T></p> : (
          <div className="table-wrap">
            <table aria-labelledby="learn-list-h" data-testid="learning-table">
              <thead><tr><th scope="col"><T>Kind</T></th><th scope="col"><T>Learned from</T></th><th scope="col"><T>Value</T></th><th scope="col"><T>State</T></th><th scope="col"><T>Agreed</T></th><th scope="col"><T>Corrected</T></th><th scope="col"><T>Last used</T></th><th scope="col"><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} data-testid="learning-row" data-kind={e.kind} data-state={e.state}>
                    <td>{KIND[e.kind] ?? e.kind}{e.field ? <> <span className="muted small" dir="auto">{e.field}</span></> : null}</td>
                    <td dir="auto">{e.shown ?? <T vars={{ hash: e.hash }}>{'Words from a customer, kept only as a code ({hash})'}</T>}{e.private ? <> <span className="chip"><T>Private to one person</T></span></> : null}</td>
                    <td dir="auto"><b>{e.valueLabel || valueText(e.value)}</b></td>
                    <td data-testid="learning-state">{STATE[e.state]}</td>
                    <td>{e.agreements}</td>
                    <td>{e.corrections}</td>
                    <td>{e.lastUsedAt ? new Date(e.lastUsedAt).toLocaleDateString() : '-'}</td>
                    <td>{e.state !== 'revoked' && <button type="button" className="button small" data-testid="learning-revoke" disabled={busy} onClick={() => void send('POST', `/learning/entries/${encodeURIComponent(e.id)}/revoke`)}><T>Revoke</T></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
