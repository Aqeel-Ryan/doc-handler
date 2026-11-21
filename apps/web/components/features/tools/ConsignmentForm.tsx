'use client';
import { useState } from 'react';
import { asText, blank, check, FIELDS, type Field, type NoteData } from '@/lib/tools/consignment';
import { FIELD_LABEL, tt, type L } from '@/lib/tools/text';

const WIDE: Field[] = ['consignorAddress', 'consigneeAddress', 'goods', 'senderInstructions', 'documentsAttached', 'marks'];
export function ConsignmentForm({ l }: { l: L }) {
  const t = tt(l), labels = FIELD_LABEL[l];
  const [d, setD] = useState<NoteData>(blank());
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const problems = check(d);
  const msg = (p: { field: Field; code: string }) => `${labels[p.field]}: ${p.code === 'required' ? t.cn_missing : p.code === 'number' ? t.cn_not_number : p.code === 'date' ? t.cn_not_date : t.cn_too_long}`;
  return (
    <div>
      <div className="grid-2 tools-noprint" style={{ gap: 8 }}>
        {FIELDS.map((f) => (
          <label className="field" key={f} style={WIDE.includes(f) ? { gridColumn: '1 / -1' } : undefined}><span>{labels[f]}</span>
            {WIDE.includes(f) ? <textarea className="input" rows={2} dir="auto" name={f} data-testid={`cn-${f}`} value={d[f]} onChange={(e) => { setD({ ...d, [f]: e.target.value }); setShown(false); }} />
              : <input className="input" dir="auto" name={f} data-testid={`cn-${f}`} type={f === 'takingOverDate' ? 'date' : 'text'} value={d[f]} onChange={(e) => { setD({ ...d, [f]: e.target.value }); setShown(false); }} />}
          </label>))}
      </div>
      <div className="actions tools-noprint" style={{ marginBlock: 12 }}>
        <button className="button primary" data-testid="cn-make" onClick={() => setShown(true)}>{t.cn_make}</button>
        {shown && problems.length === 0 && <><button className="button" data-testid="print" onClick={() => window.print()}>{t.print}</button><button className="button" data-testid="cn-copy" onClick={async () => { await navigator.clipboard?.writeText(asText(d, labels)).catch(() => undefined); setCopied(true); }}>{t.copy_text}</button>{copied && <span role="status">{t.copied}</span>}</>}
      </div>
      {shown && problems.length > 0 && <ul role="alert" data-testid="cn-problems" className="form-error">{problems.map((p) => <li key={p.field}>{msg(p)}</li>)}</ul>}
      {shown && problems.length === 0 && (
        <div className="cn-note" data-testid="cn-note" dir="auto" style={{ border: '2px solid #222', padding: 16, marginBlockStart: 8 }}>
          <h2 style={{ margin: '0 0 8px', textAlign: 'center' }}>{t.cn_note_title}</h2>
          <p className="small" style={{ margin: '0 0 8px', textAlign: 'center' }}>{t.cn_copy}</p>
          <table style={{ inlineSize: '100%', borderCollapse: 'collapse' }}><tbody>
            {FIELDS.filter((f) => d[f].trim()).map((f) => <tr key={f}><td style={{ border: '1px solid #444', padding: 6, inlineSize: '38%', background: '#f4f4f4' }}>{labels[f]}</td><td style={{ border: '1px solid #444', padding: 6, whiteSpace: 'pre-wrap' }} dir="auto">{d[f].trim()}</td></tr>)}
          </tbody></table>
          <div style={{ display: 'flex', gap: 12, marginBlockStart: 28 }}>{[t.cn_sig_sender, t.cn_sig_carrier, t.cn_sig_consignee].map((s) => <div key={s} style={{ flex: 1, borderTop: '1px solid #222', paddingBlockStart: 4 }} className="small">{s}</div>)}</div>
        </div>)}
    </div>
  );
}
