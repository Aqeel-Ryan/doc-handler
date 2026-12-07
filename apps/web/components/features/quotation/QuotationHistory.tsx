'use client';
import { useState } from 'react';
import { apiFetch } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import type { DraftView, QuotationView } from '@/lib/quotation';
import { Icon, Latin } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';

/**
 * The quotation's HISTORY on "Review the price" (decision 53): every version on this RFQ. The version the customer holds is marked so until a newer one is SENT; a replaced version stays on record, marked
 * "Replaced by version n", and can still be opened READ-ONLY (its summary, its PDF and the mail that carried it). Nothing here changes or sends anything.
 */
export function QuotationHistory({ rfqId, current, history }: { rfqId: string; current: QuotationView; history: QuotationView[] }) {
  const lang = useLang();
  const zone = useZone();
  const rows = [current, ...history].filter((q) => q.status !== 'withdrawn' && !(q.status === 'superseded' && q.replacedByVersion == null && q.sentAt == null));
  if (rows.length < 2) return null;
  return (
    <section className="stack" data-testid="quotation-history" aria-labelledby="quote-history-h">
      <h3 id="quote-history-h" style={{ margin: 0 }}><T>Versions of this quotation</T></h3>
      <ul className="plain-list">
        {rows.map((q) => (
          <li key={q.id} data-testid="history-row" data-version={q.version} data-status={q.status} data-replaced-by={q.replacedByVersion ?? ''}>
            <b><T vars={{ n: q.version }}>{'Version {n}'}</T></b>{' '}
            {q.replacedByVersion != null
              ? <span className="chip" data-testid="replaced-mark"><T vars={{ n: q.replacedByVersion }}>{'Replaced by version {n}'}</T></span>
              : q.status === 'sent' ? <span className="chip" data-testid="standing-mark"><T>Sent; this is the one the customer holds</T></span>
                : q.status === 'draft' ? <span className="chip"><T>Draft</T></span>
                  : q.status === 'accepted' ? <span className="chip"><T>Accepted</T></span> : null}
            {q.sentAt && <> <span className="muted small">{formatWhen(q.sentAt, lang, zone)}</span></>}
            <OpenVersion rfqId={rfqId} q={q} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function OpenVersion({ rfqId, q }: { rfqId: string; q: QuotationView }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ quotation: QuotationView; draft: DraftView | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function toggle() {
    if (open) return setOpen(false);
    setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/quotation/version?version=${q.version}`).catch(() => null);
    if (!r || !r.ok) return setErr(tr('The service is not answering. Try again in a moment.'));
    setData(await r.json());
    setOpen(true);
  }
  const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <>
      {' '}<button type="button" className="button" data-testid="version-open" aria-expanded={open} onClick={() => void toggle()}><Icon name="file" size={16} /> {open ? <T>Close</T> : <T>Open</T>}</button>
      {err && <span className="form-error" role="alert"> {err}</span>}
      {open && data && (
        <div className="stack" data-testid="version-view" data-version={data.quotation.version} style={{ marginTop: 6 }}>
          <p className="muted small" style={{ margin: 0 }}><T>This is a read-only copy of what was made. Nothing can be changed or sent from here.</T></p>
          <dl className="facts">
            <div><dt><T>Selling price</T></dt><dd data-testid="version-sell"><Latin>{money(data.quotation.sell, data.quotation.currency)}</Latin></dd></div>
            <div><dt><T>Valid until</T></dt><dd><Latin>{data.quotation.validUntil}</Latin></dd></div>
            <div><dt><T>PDF</T></dt><dd>{data.quotation.hasPdf ? <a className="task-link" href={`/api/proxy/rfqs/${encodeURIComponent(rfqId)}/quotation/pdf?version=${data.quotation.version}`} target="_blank" rel="noreferrer" data-testid="version-pdf"><Icon name="file" size={16} /> <T>Open the PDF</T></a> : <span className="muted"><T>none</T></span>}</dd></div>
          </dl>
          {data.draft && (
            <div className="stack" data-testid="version-mail">
              <p style={{ margin: 0 }}><b><T>Subject</T>:</b> <span dir="auto">{data.draft.subject}</span></p>
              <pre dir="auto" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{data.draft.body}</pre>
            </div>
          )}
        </div>
      )}
    </>
  );
}
