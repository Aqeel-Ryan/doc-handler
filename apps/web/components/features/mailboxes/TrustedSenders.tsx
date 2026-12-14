'use client';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card, Latin } from '@/components/ui';
import { InfoTip } from '@/components/ui/Notice';
import { T, useTr } from '@/components/T';

/** The senders this person trusts (owner, 13 Dec 2026): MARSA's own list; their mail is read even when the mailbox files it in Junk. Added from a Junk mail ("Trust this sender"), removed here. */
export function TrustedSenders() {
  const tr = useTr();
  const [items, setItems] = useState<Array<{ id: string; address: string }> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    const r = await apiFetch('/inbox/trusted-senders').catch(() => null);
    if (r?.ok) setItems(((await r.json()) as { items: Array<{ id: string; address: string }> }).items);
  }
  useEffect(() => { void load(); }, []);
  async function remove(id: string) {
    setErr(null);
    const r = await apiFetch(`/inbox/trusted-senders/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    await load();
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="m-trusted" data-testid="trusted-senders">
      <h2 id="m-trusted"><T>Trusted senders</T> <InfoTip testId="trusted-note"><T>Mail from these senders is read even when your mailbox puts it in Junk. Add one with Trust this sender on a mail in Junk: their mail in Junk also moves to your Inbox, when MARSA may manage the mailbox.</T></InfoTip></h2>
      {items === null ? null : items.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="trusted-empty"><T>No trusted senders yet.</T></p> : (
        <ul className="plain-list">
          {items.map((i) => (
            <li key={i.id} className="row-wrap" data-testid="trusted-item"><Latin>{i.address}</Latin> <button type="button" className="button small" data-testid="trusted-remove" onClick={() => void remove(i.id)}><T>Remove</T></button></li>
          ))}
        </ul>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </Card>
  );
}
