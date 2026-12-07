'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import { Card, Icon } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';

export interface DocVersion { id: string; version: number; filename: string; bytes: number; uploadedAt: string; uploadedBy: string | null; replacedAt: string | null }
export interface DocData { current: DocVersion | null; history: DocVersion[]; switchOn: boolean }

/**
 * The Owner's partner protection document (decision 16): uploaded once for the whole company and replaced when needed. A PDF of at most 10 MB. A replacement is a new version; the earlier ones stay on record and the
 * messages already sent keep the version they carried. MARSA does not read the document: it is the company's own text and goes to the partner as it is, so it must not name a customer.
 */
export function ProtectionDocument({ data }: { data: DocData }) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function upload(file: File) {
    setBusy(true); setMsg(null);
    if (file.size > 10 * 1024 * 1024) { setBusy(false); return setMsg({ ok: false, text: tr('The document is larger than 10 MB. Choose a smaller PDF.') }); }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const r = await apiFetch('/settings/protection-document', json('POST', { name: file.name, data: btoa(bin) })).catch(() => null);
    setBusy(false);
    if (input.current) input.current.value = '';
    if (!r) return setMsg({ ok: false, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    setMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }
  const c = data.current;
  return (
    <Card as="section" className="section-card" aria-labelledby="pd-h" data-testid="protection-document">
      <h2 id="pd-h"><T>Partner protection document</T></h2>
      <p className="lead"><T>Upload the document once. A coordinator can send it to a partner before the booking confirmation, when the Admin has switched this on. It goes to the partner as it is: MARSA does not read it, so it must not name a customer.</T></p>
      {!data.switchOn && <p className="muted small" style={{ margin: 0 }}><T>The Admin has not switched this on yet.</T></p>}
      {c ? (
        <p style={{ margin: 0 }} data-testid="protection-current"><Icon name="file" size={16} /> <b dir="auto">{c.filename}</b> <span className="muted small"><T vars={{ version: c.version, who: c.uploadedBy ?? '', when: formatWhen(c.uploadedAt, lang, zone) }}>{'Version {version}, uploaded by {who}, {when}'}</T></span></p>
      ) : <p className="muted" style={{ margin: 0 }} data-testid="protection-none"><T>No document yet. Coordinators cannot send one until you upload it.</T></p>}
      <div className="row-wrap">
        <input ref={input} type="file" name="protectionFile" accept="application/pdf,.pdf" className="visually-hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} data-testid="protection-file" />
        <button type="button" className="button primary" disabled={busy} onClick={() => input.current?.click()} data-testid="protection-upload"><Icon name="plus" size={16} />{c ? <T>Replace the document</T> : <T>Upload the document</T>}</button>
      </div>
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid="protection-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
      {data.history.length > 0 && (
        <details data-testid="protection-history"><summary><T>Earlier versions</T></summary>
          <ul className="plain-list">{data.history.map((h) => <li key={h.id} dir="auto">{h.filename} <span className="muted small"><T vars={{ version: h.version, when: formatWhen(h.uploadedAt, lang, zone) }}>{'Version {version}, {when}'}</T></span></li>)}</ul>
        </details>
      )}
    </Card>
  );
}
