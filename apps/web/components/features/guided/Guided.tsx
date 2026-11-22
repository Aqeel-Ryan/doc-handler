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
import { T, useTr, TD } from '@/components/T';
import { uiText } from '@/lib/tr';

const STEPS = [
  { title: uiText('Add the shipment'), hint: uiText('Your reference') },
  { title: uiText('Add the documents'), hint: uiText('PDFs or photos') },
  { title: uiText('MARSA checks them'), hint: uiText('Compares every document') },
  { title: uiText('Review and send'), hint: uiText('You decide what is sent') },
];

async function finish() {
  await apiFetch('/auth/onboarding', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ done: true }) });
}

/** "Save and finish later": skips the walk-through; it can be reopened from the sidebar. */
export function FinishLater() {
  const router = useRouter();
  return <button className="button" onClick={async () => { await finish(); router.push('/today'); router.refresh(); }}><T>Save and finish later</T></button>;
}

function docState(doc: ShipmentFile['documents'][number], flagged: boolean): { tone: Tone; text: string; help?: string } {
  if (doc.status === 'received' || doc.status === 'extracting') return { tone: 'wait', text: uiText('Reading now') };
  if (doc.status === 'failed' || doc.can_retry_extraction) return { tone: 'need', text: uiText('Try again'), help: uiText('MARSA could not read this one. A clearer photo or the PDF usually works.') };
  if (flagged) return { tone: 'need', text: uiText("Doesn't agree") };
  if (doc.status === 'applied') return { tone: 'ok', text: uiText('Read') };
  return { tone: 'need', text: 'To review' };
}

export function Guided({ d, step, shipmentId, canSend }: { d: Dict; step: number; shipmentId: string | null; canSend: boolean }) {
  const tr = useTr();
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
      <nav aria-label={tr('Your first shipment')}>
        <div className="eyebrow" style={{ marginBlockEnd: 10 }}><T>Your first shipment</T></div>
        <ol className="steps">
          {STEPS.map((s, i) => {
            const n = i + 1;
            const done = n < step;
            return (
              <li key={s.title} className={`step ${done ? 'done' : ''}`} aria-current={n === step ? 'step' : undefined}>
                <span className="step-num" aria-hidden>{done ? <Icon name="check" size={16} /> : n}</span>
                <span><b><TD>{s.title}</TD></b><span>{done && n === 1 && file ? tr('Done. {reference}', { reference: file.shipment.reference }) : n === step ? tr('You are here') : <TD>{s.hint}</TD>}</span></span>
              </li>
            );
          })}
        </ol>
      </nav>

      <section aria-labelledby="step-title">
        <div className="small muted" style={{ fontWeight: 600 }}><T>Step</T> {step} <T>of 4</T></div>
        {step === 1 && (
          <>
            <h1 id="step-title" style={{ marginBlock: '6px 8px' }}><T>Add the shipment</T></h1>
            <p className="secondary"><T>Give it the reference you already use. You can change it later.</T></p>
            <div className="card card-pad"><NewShipment d={d} autoFocus onCreated={(s) => go(2, s.id)} /></div>
          </>
        )}
        {step === 2 && shipmentId && (
          <>
            <h1 id="step-title" style={{ marginBlock: '6px 8px' }}><T>Add the documents you have</T></h1>
            <p className="secondary"><T>Drop in files, or take photos with your phone. Photos are fine. You can add more later.</T></p>
            <Upload shipmentId={shipmentId} d={d} onUploaded={() => load()} />
            {file && file.documents.length > 0 && (
              <>
                <h2 style={{ marginBlock: '24px 10px', fontSize: 19 }}><T>Added so far</T></h2>
                <ul className="task-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {file.documents.map((doc) => {
                    const st = docState(doc, open.some((f) => f.subject_document_id === doc.id));
                    return (
                      <li key={doc.id} className="card waiting-row">
                        <span className="icon-disc neutral"><Icon name="file" /></span>
                        <div><b>{doc.doc_type ? DOC_LABEL[doc.doc_type] ?? doc.label : tr('Not sure what it is yet')}</b><p>{doc.filename}{st.help ? <>. <TD>{st.help}</TD></> : ''}</p></div>
                        <StatusPill tone={st.tone}><TD>{st.text}</TD></StatusPill>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <h2 style={{ marginBlock: '24px 4px', fontSize: 17 }}><T>Don&apos;t have every document yet?</T></h2>
            <p className="secondary" style={{ marginBlockStart: 0 }}><T>That&apos;s fine. MARSA checks what you have and can write a request for the rest.</T></p>
            <div className="actions">
              <button className="button" onClick={() => go(1)}><T>Back</T></button>
              <button className="button primary" disabled={!file?.documents.length} onClick={() => go(3)}><T>Check these documents</T> <Icon name="arrow" size={18} /></button>
            </div>
          </>
        )}
        {step === 3 && shipmentId && (
          <>
            <h1 id="step-title" style={{ marginBlock: '6px 8px' }}><T>MARSA checks them</T></h1>
            {!file ? <p role="status"><T>Loading…</T></p> : reading ? (
              <p className="notice info" role="status"><T>Reading</T> {file.documents.filter((x) => x.status === 'received' || x.status === 'extracting').length} <T>document(s). This takes a minute; this page updates by itself.</T></p>
            ) : (
              <div className="card card-pad form-stack" role="status">
                <p style={{ margin: 0 }}><b>{file.documents.length}</b> <T>document</T>{file.documents.length === 1 ? '' : 's'} <T>read.</T></p>
                {open.length ? (
                  <>
                    <p style={{ margin: 0 }}><StatusPill tone="need">{open.length} <T>problem</T>{open.length === 1 ? '' : 's'}</StatusPill> <T>MARSA found something that doesn&apos;t match.</T></p>
                    <ul>{open.map((f) => <li key={f.id}>{f.title}</li>)}</ul>
                  </>
                ) : <p style={{ margin: 0 }}><StatusPill tone="ok"><T>No open problems</T></StatusPill> <T>Every check that could run passed.</T></p>}
                {file.expected.length > 0 && file.expected.some((x) => !x.received) && (
                  <p className="secondary" style={{ margin: 0 }}><T>Still missing:</T> {file.expected.filter((x) => !x.received).map((x) => x.label).join(', ')}.</p>
                )}
              </div>
            )}
            <div className="actions" style={{ marginBlockStart: 16 }}>
              <button className="button" onClick={() => go(2)}><T>Back</T></button>
              <button className="button primary" disabled={reading} onClick={() => go(4)}><T>See the messages</T> <Icon name="arrow" size={18} /></button>
            </div>
          </>
        )}
        {step === 4 && shipmentId && (
          <>
            <h1 id="step-title" style={{ marginBlock: '6px 8px' }}><T>Review and send</T></h1>
            <p className="secondary"><T>For each problem MARSA wrote a message. Read it, change it if you like, and press Send. Nothing is sent until you do.</T></p>
            {open.length === 0 ? <div className="card card-pad"><p style={{ margin: 0 }}><T>No messages needed right now.</T></p></div> : (
              <ul className="task-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {open.map((f) => (
                  <li key={f.id} className="card waiting-row">
                    <span className="icon-disc need"><Icon name="mail" /></span>
                    <div><b><T>Message ready to send</T></b><p>{f.title}<T>. To</T> {f.draft.to ?? tr('the party responsible')}.</p></div>
                    {canSend ? <Link href={`/messages/new?finding=${f.id}`}><T>Send</T></Link> : <Link href={`/shipments/${shipmentId}#draft-${f.id}`}><T>Open the draft</T></Link>}
                  </li>
                ))}
              </ul>
            )}
            <div className="actions" style={{ marginBlockStart: 16 }}>
              <button className="button" onClick={() => go(3)}><T>Back</T></button>
              <button className="button primary" onClick={async () => { await finish(); router.push(`/shipments/${shipmentId}`); router.refresh(); }}><T>Finish</T></button>
            </div>
          </>
        )}
        {step > 1 && !shipmentId && <p className="notice"><T>Start with step 1.</T> <button className="button link" onClick={() => go(1, null)}><T>Add the shipment</T></button></p>}
      </section>

      <aside className="card card-pad doc-help" aria-labelledby="doc-help-title">
        <h2 id="doc-help-title" className="card-title" style={{ marginBlockEnd: 12 }}><T>Which document is this?</T></h2>
        <dl>
          <div><dt><T>Commercial invoice</T></dt><dd><T>The seller&apos;s bill for the goods.</T></dd></div>
          <div><dt><T>Packing list</T></dt><dd><T>What is in each box, and how many boxes.</T></dd></div>
          <div><dt><T>Bill of lading</T></dt><dd><T>The shipping line&apos;s receipt for the cargo.</T></dd></div>
          <div><dt><T>Certificate of origin</T></dt><dd><T>Says which country the goods were made in.</T></dd></div>
          <div><dt><T>Booking confirmation</T></dt><dd><T>The shipping line&apos;s confirmation of space on the ship, with the cut-off times.</T></dd></div>
        </dl>
        <p className="small muted" style={{ display: 'flex', gap: 8, borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 12, marginBlockEnd: 0 }}>
          <Icon name="lock" size={18} /><T>Only people in your company can see these files. MARSA never sends a message by itself.</T>
        </p>
      </aside>
    </div>
  );
}
