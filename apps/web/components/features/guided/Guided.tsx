'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { DOC_LABEL } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import type { ShipmentFile } from '@/lib/types';
import { NewShipment } from '@/components/features/shipment/NewShipment';
import { Upload } from '@/components/features/shipment/Upload';
import { Icon, StatusPill, type Tone } from '@/components/ui';

const STEPS = [
  { title: 'Add the shipment', hint: 'Your reference' },
  { title: 'Add the documents', hint: 'PDFs or photos' },
  { title: 'MARSA checks them', hint: 'Compares every document' },
  { title: 'Read and send', hint: 'You approve every message' },
];

async function finish() {
  await apiFetch('/auth/onboarding', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ done: true }) });
}

/** "Save and finish later": skips the walk-through; it can be reopened from the sidebar. */
export function FinishLater() {
  const router = useRouter();
  return <button className="button" onClick={async () => { await finish(); router.push('/today'); router.refresh(); }}>Save and finish later</button>;
}

function docState(doc: ShipmentFile['documents'][number], flagged: boolean): { tone: Tone; text: string; help?: string } {
  if (doc.status === 'received' || doc.status === 'extracting') return { tone: 'wait', text: 'Reading now' };
  if (doc.status === 'failed' || doc.can_retry_extraction) return { tone: 'need', text: 'Try again', help: 'MARSA could not read this one. A clearer photo or the PDF usually works.' };
  if (flagged) return { tone: 'need', text: "Doesn't agree" };
  if (doc.status === 'applied') return { tone: 'ok', text: 'Read' };
  return { tone: 'need', text: 'Needs a person to check' };
}

export function Guided({ d, step, shipmentId, canSend }: { d: Dict; step: number; shipmentId: string | null; canSend: boolean }) {
  const router = useRouter();
  const [file, setFile] = useState<ShipmentFile | null>(null);
  const go = (s: number, id = shipmentId) => router.push(`/guided?step=${s}${id ? `&shipment=${id}` : ''}`);
  const load = useCallback(async () => {
    if (!shipmentId) return;
    const r = await apiFetch(`/shipments/${shipmentId}`);
    if (r.ok) setFile(await r.json());
  }, [shipmentId]);
  useEffect(() => { load(); }, [load, step]);
  const reading = !!file?.documents.some((x) => x.status === 'received' || x.status === 'extracting');
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [reading, load]);
  const open = (file?.findings ?? []).filter((f) => f.state === 'open');

  return (
    <div className="guided">
      <nav aria-label="Your first shipment">
        <div className="eyebrow" style={{ marginBlockEnd: 10 }}>Your first shipment</div>
        <ol className="steps">
          {STEPS.map((s, i) => {
            const n = i + 1;
            const done = n < step;
            return (
              <li key={s.title} className={`step ${done ? 'done' : ''}`} aria-current={n === step ? 'step' : undefined}>
                <span className="step-num" aria-hidden>{done ? <Icon name="check" size={16} /> : n}</span>
                <span><b>{s.title}</b><span>{done && n === 1 && file ? `Done. ${file.shipment.reference}` : n === step ? 'You are here' : s.hint}</span></span>
              </li>
            );
          })}
        </ol>
      </nav>

      <section aria-labelledby="step-title">
        <div className="small muted" style={{ fontWeight: 600 }}>Step {step} of 4</div>
        {step === 1 && (
          <>
            <h1 id="step-title" style={{ marginBlock: '6px 8px' }}>Add the shipment</h1>
            <p className="secondary">Give it the reference you already use. You can change it later.</p>
            <div className="card card-pad"><NewShipment d={d} autoFocus onCreated={(s) => go(2, s.id)} /></div>
          </>
        )}
        {step === 2 && shipmentId && (
          <>
            <h1 id="step-title" style={{ marginBlock: '6px 8px' }}>Add the documents you have</h1>
            <p className="secondary">Drop in files, or take photos with your phone. Photos are fine. You can add more later.</p>
            <Upload shipmentId={shipmentId} d={d} onUploaded={() => load()} />
            {file && file.documents.length > 0 && (
              <>
                <h2 style={{ marginBlock: '24px 10px', fontSize: 19 }}>Added so far</h2>
                <ul className="task-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {file.documents.map((doc) => {
                    const st = docState(doc, open.some((f) => f.subject_document_id === doc.id));
                    return (
                      <li key={doc.id} className="card waiting-row">
                        <span className="icon-disc neutral"><Icon name="file" /></span>
                        <div><b>{doc.doc_type ? DOC_LABEL[doc.doc_type] ?? doc.label : 'Not sure what it is yet'}</b><p>{doc.filename}{st.help ? `. ${st.help}` : ''}</p></div>
                        <StatusPill tone={st.tone}>{st.text}</StatusPill>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <h2 style={{ marginBlock: '24px 4px', fontSize: 17 }}>Don&apos;t have every document yet?</h2>
            <p className="secondary" style={{ marginBlockStart: 0 }}>That&apos;s fine. MARSA checks what you have and can write a request for the rest.</p>
            <div className="actions">
              <button className="button" onClick={() => go(1)}>Back</button>
              <button className="button primary" disabled={!file?.documents.length} onClick={() => go(3)}>Check these documents <Icon name="arrow" size={18} /></button>
            </div>
          </>
        )}
        {step === 3 && shipmentId && (
          <>
            <h1 id="step-title" style={{ marginBlock: '6px 8px' }}>MARSA checks them</h1>
            {!file ? <p role="status">Loading…</p> : reading ? (
              <p className="notice info" role="status">Reading {file.documents.filter((x) => x.status === 'received' || x.status === 'extracting').length} document(s). This takes a minute; this page updates by itself.</p>
            ) : (
              <div className="card card-pad form-stack" role="status">
                <p style={{ margin: 0 }}><b>{file.documents.length}</b> document{file.documents.length === 1 ? '' : 's'} read.</p>
                {open.length ? (
                  <>
                    <p style={{ margin: 0 }}><StatusPill tone="need">{open.length} problem{open.length === 1 ? '' : 's'}</StatusPill> MARSA found something that doesn&apos;t match.</p>
                    <ul>{open.map((f) => <li key={f.id}>{f.title}</li>)}</ul>
                  </>
                ) : <p style={{ margin: 0 }}><StatusPill tone="ok">No open problems</StatusPill> Every check that could run passed.</p>}
                {file.expected.length > 0 && file.expected.some((x) => !x.received) && (
                  <p className="secondary" style={{ margin: 0 }}>Still missing: {file.expected.filter((x) => !x.received).map((x) => x.label).join(', ')}.</p>
                )}
              </div>
            )}
            <div className="actions" style={{ marginBlockStart: 16 }}>
              <button className="button" onClick={() => go(2)}>Back</button>
              <button className="button primary" disabled={reading} onClick={() => go(4)}>See the messages <Icon name="arrow" size={18} /></button>
            </div>
          </>
        )}
        {step === 4 && shipmentId && (
          <>
            <h1 id="step-title" style={{ marginBlock: '6px 8px' }}>Read and send</h1>
            <p className="secondary">For each problem MARSA wrote a message. Read it, change it if you like, and press Send. Nothing is sent until you do.</p>
            {open.length === 0 ? <div className="card card-pad"><p style={{ margin: 0 }}>No messages needed right now.</p></div> : (
              <ul className="task-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {open.map((f) => (
                  <li key={f.id} className="card waiting-row">
                    <span className="icon-disc need"><Icon name="mail" /></span>
                    <div><b>A message is ready for your OK</b><p>{f.title}. To {f.draft.to ?? 'the party responsible'}.</p></div>
                    {canSend ? <Link href={`/messages/new?finding=${f.id}`}>Read and send</Link> : <Link href={`/shipments/${shipmentId}#draft-${f.id}`}>Read it</Link>}
                  </li>
                ))}
              </ul>
            )}
            <div className="actions" style={{ marginBlockStart: 16 }}>
              <button className="button" onClick={() => go(3)}>Back</button>
              <button className="button primary" onClick={async () => { await finish(); router.push(`/shipments/${shipmentId}`); router.refresh(); }}>Finish</button>
            </div>
          </>
        )}
        {step > 1 && !shipmentId && <p className="notice">Start with step 1. <button className="button link" onClick={() => go(1, null)}>Add the shipment</button></p>}
      </section>

      <aside className="card card-pad doc-help" aria-labelledby="doc-help-title">
        <h2 id="doc-help-title" className="card-title" style={{ marginBlockEnd: 12 }}>Not sure what a document is?</h2>
        <dl>
          <div><dt>Commercial invoice</dt><dd>The seller&apos;s bill for the goods.</dd></div>
          <div><dt>Packing list</dt><dd>What is in each box, and how many boxes.</dd></div>
          <div><dt>Bill of lading</dt><dd>The shipping line&apos;s receipt for the cargo.</dd></div>
          <div><dt>Certificate of origin</dt><dd>Says which country the goods were made in.</dd></div>
          <div><dt>Booking confirmation</dt><dd>The shipping line&apos;s confirmation of space on the ship, with the cut-off times.</dd></div>
        </dl>
        <p className="small muted" style={{ display: 'flex', gap: 8, borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 12, marginBlockEnd: 0 }}>
          <Icon name="lock" size={18} />Only people in your company can see these files. MARSA never sends a message by itself.
        </p>
      </aside>
    </div>
  );
}
