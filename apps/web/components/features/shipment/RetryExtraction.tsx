'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/client';
import type { Dict } from '@/lib/i18n';

type Target = { documentId: string } | { shipmentId: string } | { readAgain: string };

/**
 * Re-queues extraction for one document, or for every document on the shipment where it could not run;
 * or, with readAgain, queues a document stuck "being read" (its reading job was lost) again.
 */
export function RetryExtraction({ target, label, d }: { target: Target; label: string; d: Dict }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const url = 'readAgain' in target
    ? `/documents/${target.readAgain}/read-again`
    : 'documentId' in target
      ? `/documents/${target.documentId}/retry-extraction`
      : `/shipments/${target.shipmentId}/retry-extraction`;
  return (
    <span>
      <button className="btn small" type="button" disabled={busy} onClick={async () => {
        setBusy(true);
        setErr(null);
        const r = await apiFetch(url, { method: 'POST' }).catch(() => null);
        setBusy(false);
        if (!r?.ok) return setErr((await r?.json().catch(() => null))?.message ?? d.retryFailed);
        router.refresh(); // documents move to "Being read…" and the page polls until extraction ends
      }}>{busy ? '…' : label}</button>
      {err && <span className="small" role="alert" style={{ color: 'var(--danger)', marginInlineStart: 6 }}>{err}</span>}
    </span>
  );
}
