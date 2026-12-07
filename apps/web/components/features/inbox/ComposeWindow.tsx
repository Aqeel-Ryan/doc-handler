'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { ComposeDraft } from '@/lib/compose';
import type { FooterData } from '@/lib/footer';
import type { InboxMailbox } from '@/lib/inbox';
import { tellOpener } from '@/lib/mail-window';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { ComposeEditor, type ComposeResult, type ComposeTitle } from './ComposeEditor';

/**
 * A draft in its own window (/inbox/compose?mb=&draft=, decision 59): the inline editor saved it and closed, and the same provider draft is opened here with the full editor. Exactly the editor of
 * the inbox (the same Send, autosave, Escape question and checks); only the end differs: the window says what happened, tells the inbox that opened it, and closes itself when the browser lets it.
 * Nothing is kept here: the draft is read from the person's own Drafts folder (decision 13).
 */
export function ComposeWindow({ mailboxId, draftId, title, fromCommon }: { mailboxId: string; draftId: string; title: ComposeTitle; fromCommon: boolean }) {
  const tr = useTr();
  const [draft, setDraft] = useState<ComposeDraft | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [common, setCommon] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Exclude<ComposeResult, 'popped'> | null>(null);
  const down = tr('The service is not answering. Try again in a moment.');

  useEffect(() => {
    let live = true;
    void (async () => {
      const [d, f, m] = await Promise.all([
        apiFetch(`/inbox/${mailboxId}/drafts/${encodeURIComponent(draftId)}`).catch(() => null),
        apiFetch('/me/footer').catch(() => null),
        apiFetch('/inbox/mailboxes').catch(() => null),
      ]);
      if (!live) return;
      if (!d || !d.ok) { setErr(d ? await errorText(d) : down); return; }
      const got = (await d.json()) as ComposeDraft;
      const logoUrl = f?.ok ? (((await f.json().catch(() => null)) as FooterData | null)?.logo?.dataUrl ?? null) : null;
      const boxes = m?.ok ? (((await m.json().catch(() => null)) as { items: InboxMailbox[] } | null)?.items ?? []) : [];
      if (!live) return;
      setLogo(logoUrl); setCommon(boxes.find((b) => b.kind === 'common')?.address ?? null); setDraft(got);
    })();
    return () => { live = false; };
  }, [mailboxId, draftId, down]);

  function closed(how: ComposeResult) {
    const end = how === 'popped' ? 'kept' : how;
    setDone(end);
    tellOpener({ source: 'marsa-inbox', kind: 'compose_closed', mailboxId, how: end });
    if (end === 'sent' || end === 'discarded') setTimeout(() => window.close(), 1200);
  }

  if (done) {
    return (
      <section className="compose" aria-live="polite" data-testid="popout-done" data-how={done}>
        <p className="note-box" role="status"><Icon name={done === 'sent' ? 'check' : 'info'} />
          <span>{done === 'sent' ? <T>Sent</T> : done === 'discarded' ? <T>The draft was discarded.</T> : <T>The draft is kept.</T>}</span></p>
        <div className="row-wrap">
          <button type="button" className="button" onClick={() => window.close()} data-testid="popout-close"><Icon name="x" size={16} /><T>Close this window</T></button>
          <Link className="button" href="/inbox"><T>Open the inbox</T></Link>
        </div>
      </section>
    );
  }
  if (err) return <div className="note-box error" role="alert" data-testid="popout-error"><Icon name="alert" /><span>{err}</span><Link className="button small" href="/inbox"><T>Open the inbox</T></Link></div>;
  if (!draft) return <p className="muted" role="status" aria-busy="true"><T>Opening the draft…</T></p>;
  return (
    <div data-testid="popout-compose">
      <ComposeEditor initial={draft} title={title} commonAddress={common} fromCommon={fromCommon} footerOffer={false} logoDataUrl={logo} narrow={false} popped
        onClose={closed} onFooterOfferSeen={() => undefined} />
    </div>
  );
}
