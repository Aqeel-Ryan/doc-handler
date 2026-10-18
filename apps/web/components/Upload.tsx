'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { DOC_LABEL } from '@/lib/format';
import type { Dict } from '@/lib/i18n';

export function Upload({ shipmentId, d }: { shipmentId: string; d: Dict }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [type, setType] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  async function send(files: FileList | null) {
    if (!files?.length) return;
    for (const file of Array.from(files)) {
      setMsg(`Uploading ${file.name}…`);
      const fd = new FormData();
      fd.append('file', file);
      if (type) fd.append('doc_type', type);
      let r = await fetch(`/api/proxy/shipments/${shipmentId}/documents`, { method: 'POST', body: fd });
      if (r.status === 409) {
        const m = (await r.json()).message as string;
        if (!window.confirm(`${m}\n\nProcess anyway?`)) { setMsg(null); continue; }
        fd.append('confirm_large_document', 'true');
        r = await fetch(`/api/proxy/shipments/${shipmentId}/documents`, { method: 'POST', body: fd });
      }
      const body = await r.json();
      setMsg(r.ok ? (body.retried ? `${file.name}: failed before, retrying…` : body.duplicate ? `${file.name}: already on file` : `${file.name}: received, extracting…`) : `${file.name}: ${body.message}`);
    }
    router.refresh();
  }

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); send(e.dataTransfer.files); }}
      style={{ border: `1px dashed ${drag ? 'var(--focus)' : 'var(--line)'}`, borderRadius: 6, padding: 12, background: drag ? '#f4f8fc' : 'transparent' }}
    >
      <form className="inline" onSubmit={(e) => e.preventDefault()}>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label={d.documentType}>
          <option value="">{d.autoDetect}</option>
          {Object.entries(DOC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn" type="button" onClick={() => input.current?.click()}>{d.upload}</button>
        <span className="muted small">or drop files here · PDF, PNG, JPG, TIFF</span>
        <input ref={input} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff" onChange={(e) => send(e.target.files)} />
      </form>
      {msg && <div className="small" style={{ marginBlockStart: 6 }}>{msg}</div>}
    </div>
  );
}
