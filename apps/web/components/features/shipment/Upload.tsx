'use client';
import { apiFetch, errorText } from '@/lib/client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { DOC_LABEL } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import { Icon } from '@/components/ui';

interface Line { name: string; text: string; tone: 'ok' | 'need' | 'wait'; link?: { href: string; label: string } }

/**
 * Drop zone with "Choose files" and "Take a photo" (phone camera). The page-count guard asks inline
 * instead of a browser dialog. A file uploaded before is still attached, with a plain warning.
 */
export function Upload({ shipmentId, d, onUploaded }: { shipmentId: string; d: Dict; onUploaded?: (r: { name: string; documentId: string }) => void }) {
  const router = useRouter();
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [type, setType] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [drag, setDrag] = useState(false);
  const [large, setLarge] = useState<{ file: File; message: string } | null>(null);

  const add = (l: Line) => setLines((prev) => [...prev.filter((x) => x.name !== l.name), l]);

  async function sendMail(file: File) {
    add({ name: file.name, text: 'Reading the email…', tone: 'wait' });
    const fd = new FormData();
    fd.append('file', file);
    const r = await apiFetch(`/shipments/${shipmentId}/mail`, { method: 'POST', body: fd });
    if (!r.ok) return add({ name: file.name, text: await errorText(r), tone: 'need' });
    const b = await r.json() as { subject: string; attachments: Array<{ filename: string; outcome: string }>; people_added: number; already_linked: boolean };
    const added = b.attachments.filter((a) => a.outcome === 'added').length;
    const skipped = b.attachments.length - added;
    add({
      name: file.name, tone: 'ok',
      text: b.already_linked ? 'This email was already on this shipment.'
        : `Email “${b.subject || '(no subject)'}” linked. ${added} attachment${added === 1 ? '' : 's'} added${skipped ? `, ${skipped} left out (pictures in the text, very small images, or file types MARSA cannot read)` : ''}.${b.people_added ? ` ${b.people_added} team member${b.people_added === 1 ? '' : 's'} on the email added to this shipment.` : ''}`,
    });
  }

  async function sendOne(file: File, confirmLarge = false) {
    if (/\.(eml|msg)$/i.test(file.name)) return sendMail(file);
    add({ name: file.name, text: 'Uploading…', tone: 'wait' });
    const fd = new FormData();
    fd.append('file', file);
    if (type) fd.append('doc_type', type);
    if (confirmLarge) fd.append('confirm_large_document', 'true');
    const r = await apiFetch(`/shipments/${shipmentId}/documents`, { method: 'POST', body: fd });
    if (r.status === 409 && !confirmLarge) {
      const message = await errorText(r);
      setLarge({ file, message });
      add({ name: file.name, text: 'Waiting for your answer below.', tone: 'need' });
      return;
    }
    if (!r.ok) return add({ name: file.name, text: await errorText(r), tone: 'need' });
    const body = await r.json();
    if (body.sameShipment) {
      add({ name: file.name, tone: 'need', text: 'This file was already uploaded to this shipment. Nothing new was added.' });
    } else if (body.duplicate) {
      add({
        name: file.name, tone: 'need', text: 'This file was already uploaded. It is added here too; MARSA checks whether it belongs.',
        link: body.earlier ? { href: `/shipments/${body.earlier.shipmentId}`, label: `See the earlier upload on ${body.earlier.reference}` } : undefined,
      });
    } else {
      add({ name: file.name, text: 'Received. MARSA is reading it.', tone: 'ok' });
    }
    onUploaded?.({ name: file.name, documentId: body.documentId });
  }

  async function send(list: FileList | null) {
    if (!list?.length) return;
    for (const file of Array.from(list)) await sendOne(file);
    router.refresh();
  }

  return (
    <div className="stack" style={{ gap: 10 }}>
      <div
        className={`dropzone ${drag ? 'drag' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); send(e.dataTransfer.files); }}
      >
        <span className="icon-disc accent"><Icon name="upload" /></span>
        <b>Drag your files here</b>
        <div className="buttons">
          <button className="button primary" type="button" onClick={() => files.current?.click()}>Choose files</button>
          <button className="button" type="button" onClick={() => camera.current?.click()}><Icon name="camera" />Take a photo</button>
        </div>
        <span className="small muted">PDFs and photos (JPG, PNG or TIFF) both work. You can also drop a saved email (.eml or .msg): its attachments are added and the email is linked, without its text being kept.</span>
        <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          {d.documentType}
          <select className="input" style={{ inlineSize: 'auto' }} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{d.autoDetect}</option>
            {Object.entries(DOC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <input ref={files} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.eml,.msg" onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
        <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
      </div>
      {large && (
        <div className="notice" role="alert">
          <p style={{ margin: '0 0 8px' }}><b>{large.file.name}</b> is long: {large.message}. Read it anyway?</p>
          <div className="actions">
            <button className="button primary" type="button" onClick={async () => { const f = large.file; setLarge(null); await sendOne(f, true); router.refresh(); }}>Read it anyway</button>
            <button className="button" type="button" onClick={() => { add({ name: large.file.name, text: 'Not uploaded.', tone: 'need' }); setLarge(null); }}>Not now</button>
          </div>
        </div>
      )}
      {lines.length > 0 && (
        <ul className="upload-msg" aria-live="polite" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {lines.map((l) => (
            <li key={l.name} className={`notice ${l.tone === 'ok' ? 'ok' : l.tone === 'wait' ? 'info' : ''}`} style={{ marginBlockEnd: 0 }}>
              <b>{l.name}</b>: {l.text}{l.link && <> <Link href={l.link.href}>{l.link.label}</Link></>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
