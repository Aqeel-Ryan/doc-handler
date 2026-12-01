'use client';
import { apiFetch, errorText } from '@/lib/client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { DOC_LABEL } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

interface Line { name: string; text: string; tone: 'ok' | 'need' | 'wait'; link?: { href: string; label: string } }

/**
 * variant "zone" (default): drop zone with "Choose files" and "Take a photo" (phone camera). The page-count guard asks inline
 * instead of a browser dialog. A file uploaded before is still attached, with a plain warning.
 * variant "button": an "Add document" button with a small menu; files dropped anywhere on the page are
 * uploaded too, and progress shows in a panel at the bottom right (like Drive's upload panel).
 */
export function Upload({ shipmentId, d, onUploaded, variant = 'zone' }: { shipmentId: string; d: Dict; onUploaded?: (r: { name: string; documentId: string }) => void; variant?: 'zone' | 'button' }) {
  const tr = useTr();
  const router = useRouter();
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [type, setType] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [drag, setDrag] = useState(false);
  const [large, setLarge] = useState<{ file: File; message: string } | null>(null);

  const [folded, setFolded] = useState(false);
  const [closed, setClosed] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const closeMenu = () => { if (menu.current) menu.current.open = false; };

  // Button variant: the whole page takes dropped files, and the menu closes on an outside click or Escape.
  useEffect(() => {
    if (variant !== 'button') return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDrag(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDrag(false); } };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; setDrag(false); void send(e.dataTransfer!.files); };
    const outside = (e: MouseEvent | KeyboardEvent) => {
      const m = menu.current;
      if (m?.open && (e instanceof KeyboardEvent ? e.key === 'Escape' : !m.contains(e.target as Node))) m.open = false;
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', outside);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', outside);
    };
  });

  const add = (l: Line) => { setClosed(false); setFolded(false); setLines((prev) => [...prev.filter((x) => x.name !== l.name), l]); };

  async function sendMail(file: File) {
    add({ name: file.name, text: tr('Reading the email…'), tone: 'wait' });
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
    add({ name: file.name, text: tr('Uploading…'), tone: 'wait' });
    const fd = new FormData();
    fd.append('file', file);
    if (type) fd.append('doc_type', type);
    if (confirmLarge) fd.append('confirm_large_document', 'true');
    const r = await apiFetch(`/shipments/${shipmentId}/documents`, { method: 'POST', body: fd });
    if (r.status === 409 && !confirmLarge) {
      const message = await errorText(r);
      setLarge({ file, message });
      add({ name: file.name, text: tr('Waiting for your answer below.'), tone: 'need' });
      return;
    }
    if (!r.ok) return add({ name: file.name, text: await errorText(r), tone: 'need' });
    const body = await r.json();
    if (body.sameShipment) {
      add({ name: file.name, tone: 'need', text: tr('This file was already uploaded to this shipment. Nothing new was added.') });
    } else if (body.duplicate) {
      add({
        name: file.name, tone: 'need', text: tr('This file was already uploaded. It is added here too; MARSA checks whether it belongs.'),
        link: body.earlier ? { href: `/shipments/${body.earlier.shipmentId}`, label: `See the earlier upload on ${body.earlier.reference}` } : undefined,
      });
    } else {
      add({ name: file.name, text: tr('Received. MARSA is reading it.'), tone: 'ok' });
    }
    onUploaded?.({ name: file.name, documentId: body.documentId });
  }

  async function send(list: FileList | null) {
    if (!list?.length) return;
    for (const file of Array.from(list)) await sendOne(file);
    router.refresh();
  }

  const typeSelect = (
    <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: variant === 'zone' ? 'center' : 'flex-start' }}>
      {d.documentType}
      <select className="input" style={{ inlineSize: 'auto' }} value={type} onChange={(e) => setType(e.target.value)}>
        <option value="">{d.autoDetect}</option>
        {Object.entries(DOC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
  const inputs = (
    <>
      <input ref={files} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.eml,.msg" onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
      <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
    </>
  );
  const largeAsk = large && (
    <div className="notice" role="alert" style={variant === 'button' ? { margin: 0, borderRadius: 0 } : undefined}>
      <p style={{ margin: '0 0 8px' }}><b>{large.file.name}</b> <T>is long:</T> {large.message}<T>. Read it anyway?</T></p>
      <div className="actions">
        <button className="button primary" type="button" onClick={async () => { const f = large.file; setLarge(null); await sendOne(f, true); router.refresh(); }}><T>Read it anyway</T></button>
        <button className="button" type="button" onClick={() => { add({ name: large.file.name, text: tr('Not uploaded.'), tone: 'need' }); setLarge(null); }}><T>Not now</T></button>
      </div>
    </div>
  );

  if (variant === 'button') {
    const waiting = lines.filter((l) => l.tone === 'wait').length;
    const problems = lines.filter((l) => l.tone === 'need').length;
    const title = waiting ? `Uploading ${waiting} item${waiting === 1 ? '' : 's'}`
      : `${lines.length} upload${lines.length === 1 ? '' : 's'} done${problems ? ` · ${problems} need${problems === 1 ? 's' : ''} a look` : ''}`;
    return (
      <>
        <details className="add-doc" ref={menu}>
          <summary className="button primary small-btn"><Icon name="plus" size={18} /><T>Add document</T></summary>
          <div className="add-doc-menu">
            <button className="button primary" type="button" onClick={() => { closeMenu(); files.current?.click(); }}><T>Choose files</T></button>
            <button className="button" type="button" onClick={() => { closeMenu(); camera.current?.click(); }}><Icon name="camera" /><T>Take a photo</T></button>
            {typeSelect}
            <span className="small muted"><T>PDFs, photos (JPG, PNG, TIFF) or a saved email (.eml, .msg). You can also drop files anywhere on this page.</T></span>
          </div>
        </details>
        {inputs}
        {drag && <div className="drop-overlay" aria-hidden><div><Icon name="upload" size={32} /><b><T>Drop to add to this shipment</T></b></div></div>}
        {(lines.length > 0 || large) && !closed && (
          <div className="upload-panel" role="region" aria-label={tr('Uploads')}>
            <div className="upload-panel-head">
              <b aria-live="polite">{large && !waiting ? tr('One file needs your answer') : title}</b>
              <button type="button" className="icon-btn" aria-label={folded ? tr('Show uploads') : tr('Hide uploads')} aria-expanded={!folded} onClick={() => setFolded(!folded)}>
                <span style={{ display: 'inline-flex', transform: folded ? 'rotate(180deg)' : undefined }}><Icon name="chevronDown" /></span>
              </button>
              <button type="button" className="icon-btn" aria-label={tr('Close')} disabled={waiting > 0 || !!large} title={waiting ? tr('Wait for uploads to finish') : undefined} onClick={() => { setClosed(true); setLines([]); }}><Icon name="x" /></button>
            </div>
            {!folded && (
              <>
                {largeAsk}
                <ul className="upload-panel-list">
                  {lines.map((l) => (
                    <li key={l.name}>
                      <span className="up-name" title={l.name}>{l.name}</span>
                      <span className={`up-state ${l.tone}`} aria-hidden>{l.tone === 'wait' ? <span className="spinner" /> : l.tone === 'ok' ? <Icon name="check" size={18} /> : <Icon name="alert" size={18} />}</span>
                      {l.tone !== 'ok' || l.link ? <span className="up-msg small">{l.text}{l.link && <> <Link href={l.link.href}>{l.link.label}</Link></>}</span> : <span className="sr-only">{l.text}</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </>
    );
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
        <b><T>Drag your files here</T></b>
        <div className="buttons">
          <button className="button primary" type="button" onClick={() => files.current?.click()}><T>Choose files</T></button>
          <button className="button" type="button" onClick={() => camera.current?.click()}><Icon name="camera" /><T>Take a photo</T></button>
        </div>
        <span className="small muted"><T>PDFs and photos (JPG, PNG or TIFF) both work. You can also drop a saved email (.eml or .msg): its attachments are added and the email is linked, without its text being kept.</T></span>
        {typeSelect}
        {inputs}
      </div>
      {largeAsk}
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
