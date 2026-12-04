'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { Icon, Latin } from '@/components/ui';
import { T } from '@/components/T';

type State = { kind: 'idle' | 'loading' | 'failed' } | { kind: 'shown'; url: string; pdf: boolean };

/**
 * One attachment beside the values read from it. It is fetched from the mailbox when shown and held by this page only (a blob URL, dropped on leaving): Spot keeps no copy.
 * `auto` fetches at once (the fields still wait for a person); otherwise on request, so a look at an old RFQ does not read the mailbox by itself.
 */
export function ImageAttachment({ rfqId, filename, fromMailbox, auto }: { rfqId: string; filename: string; fromMailbox: boolean; auto: boolean }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [wanted, setWanted] = useState(auto);
  const load = useCallback(async (signal: AbortSignal): Promise<string | null> => {
    setState({ kind: 'loading' });
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/image-attachment?file=${encodeURIComponent(filename)}`, { signal }).catch(() => null);
    const blob = r && r.ok ? await r.blob().catch(() => null) : null;
    if (signal.aborted) return null;
    if (!blob) { setState({ kind: 'failed' }); return null; }
    const url = URL.createObjectURL(blob);
    setState({ kind: 'shown', url, pdf: blob.type === 'application/pdf' });
    return url;
  }, [rfqId, filename]);

  useEffect(() => {
    if (!fromMailbox || !wanted) return;
    const stop = new AbortController();
    const made = load(stop.signal);
    return () => { stop.abort(); void made.then((u) => { if (u) URL.revokeObjectURL(u); }); };
  }, [fromMailbox, wanted, load]);

  return (
    <figure className="image-attachment" data-testid="image-attachment" style={{ margin: 0 }}>
      <figcaption className="small"><T>Attachment:</T> <Latin>{filename}</Latin></figcaption>
      {!fromMailbox ? (
        <p className="muted small" data-testid="attachment-uploaded"><T>This file was uploaded to be read and was not stored: open your own copy to compare.</T></p>
      ) : state.kind === 'shown' ? (
        state.pdf
          ? <a className="button" href={state.url} target="_blank" rel="noopener" data-testid="attachment-pdf"><T>Open the PDF in a new tab</T></a>
          : <a href={state.url} target="_blank" rel="noopener"><img src={state.url} alt={filename} data-testid="attachment-image" style={{ maxWidth: '100%', height: 'auto' }} /></a>
      ) : state.kind === 'failed' ? (
        <p className="note-box" data-testid="attachment-unreachable"><Icon name="info" /><span><T>The attachment could not be shown here: open it in your mailbox.</T></span></p>
      ) : state.kind === 'loading' ? (
        <p className="muted small" role="status"><T>Fetching it from the mailbox…</T></p>
      ) : (
        <button type="button" className="button" data-testid="attachment-show" onClick={() => setWanted(true)}><T>Show the attachment</T></button>
      )}
    </figure>
  );
}
