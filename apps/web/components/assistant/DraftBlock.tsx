'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { AqeelDraft } from '@/lib/aqeel';
import { safeFrom } from '@/lib/words';
import { paneLink } from '@/lib/pane';
import { T } from '@/components/T';
import { useAqeel } from './Assistant';

/** A draft Aqeel prepared: shown as it is. It is sent from the RFQ page or from a card, never from here. */
export function DraftBlock({ draft, onFollow }: { draft: AqeelDraft; onFollow: () => void }) {
  const a = useAqeel();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="assist-card" data-testid="assistant-draft">
      <b><T vars={{ ref: draft.reference }}>{'Draft on {ref}'}</T></b>
      <dl>
        <div><dt><T>To</T></dt><dd dir="ltr">{draft.to.join(', ') || '-'}</dd></div>
        <div><dt><T>Subject</T></dt><dd dir="auto">{draft.subject}</dd></div>
      </dl>
      <pre className="assist-body" dir="auto" tabIndex={0}>{draft.body}</pre>
      <div className="assist-actions">
        <Link href={safeFrom(paneLink(draft.href))} className="button small" onClick={onFollow}><T>Open the draft to edit</T></Link>
        {draft.canUseTypedWords && (
          <button type="button" className="button small" disabled={busy} data-testid="assistant-use-typed" onClick={async () => { setBusy(true); setNote(await a.useTyped(draft.messageId)); setBusy(false); }}><T>Use my words as typed</T></button>
        )}
      </div>
      {note && <p className="form-error" role="alert">{note}</p>}
    </div>
  );
}
