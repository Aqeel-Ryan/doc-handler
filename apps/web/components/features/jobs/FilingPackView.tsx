'use client';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

interface F { key: string; label: string; labelAr: string; value: string; source: string | null; required: boolean; missing: boolean }
interface Pack { system: { key: string; name: string }; reviewNote: string; reference: string; header: F[]; lines: Array<{ no: number; fields: F[] }>; totals: F[]; missing: string[]; notes: string[] }

/** The pack for the national system: one field per line with a copy button, in that system's order. MARSA files nothing: the declarant keys it in and records the number. */
export function FilingPackView({ jobId }: { jobId: string }) {
  const tr = useTr();
  const [pack, setPack] = useState<Pack | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const load = async () => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/declaration/filing-pack`);
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setPack(await r.json());
  };
  const copy = async (id: string, value: string) => { try { await navigator.clipboard.writeText(value); setCopied(id); setTimeout(() => setCopied(null), 1500); } catch { /* the value is selectable on screen */ } };
  const row = (id: string, f: F) => (
    <tr key={id} data-testid="pack-field" data-key={f.key} data-missing={f.missing}>
      <td>{f.label}{f.required && <span className="muted"> *</span>}</td>
      <td dir="auto" className="mono">{f.value || <span className="muted">—</span>}{f.source && <div className="small muted" dir="auto">{f.source}</div>}</td>
      <td><button className="button" disabled={!f.value} onClick={() => copy(id, f.value)} aria-label={tr('Copy {name}', { name: f.label })}>{copied === id ? tr('Copied') : tr('Copy')}</button></td>
    </tr>
  );
  return (
    <Card className="card-pad" data-testid="filing-pack">
      <h2 className="card-title"><T>Filing pack</T></h2>
      {!pack && <div className="actions"><button className="button" disabled={busy} onClick={load} data-testid="pack-open"><T>Show the filing pack</T></button></div>}
      {err && <p className="form-error" role="alert">{err}</p>}
      {pack && (
        <>
          <p className="notice" role="note" data-testid="pack-review-note"><b>{pack.system.name}</b> · <T>The fields and their order are MARSA's understanding of this system and have not been reviewed by a licensed declarant. Check each against the system before filing.</T></p>
          {pack.missing.length > 0 && <div className="notice" role="note" data-testid="pack-missing"><b><T>Still missing:</T></b> <span dir="auto">{pack.missing.join('; ')}</span></div>}
          <table><thead><tr><th><T>Field</T></th><th><T>Value</T></th><th /></tr></thead><tbody>{pack.header.map((f) => row(`h-${f.key}`, f))}</tbody></table>
          {pack.lines.map((l) => (
            <div key={l.no}><h3>{tr('Line {n}', { n: String(l.no) })}</h3>
              <table><tbody>{l.fields.map((f) => row(`l${l.no}-${f.key}`, f))}</tbody></table></div>
          ))}
          <table><tbody>{pack.totals.map((f) => row(`t-${f.key}`, f))}</tbody></table>
          {pack.notes.length > 0 && <ul className="small muted" style={{ paddingInlineStart: 20 }}>{pack.notes.map((n) => <li key={n} dir="auto">{n}</li>)}</ul>}
          <div className="actions">
            <a className="button" href={`/api/proxy/jobs/${jobId}/declaration/filing-pack.csv`} data-testid="pack-csv"><T>Download CSV</T></a>
            <a className="button" href={`/api/proxy/jobs/${jobId}/declaration/filing-pack.xlsx`} data-testid="pack-xlsx"><T>Download Excel</T></a>
            <a className="button" href={`/api/proxy/jobs/${jobId}/declaration/filing-pack.pdf`} data-testid="pack-pdf"><T>Download PDF</T></a>
            <a className="button" href={`/jobs/${jobId}/filing-pack`} target="_blank" rel="noreferrer" data-testid="pack-print"><T>Printable summary (English and Arabic)</T></a>
          </div>
        </>
      )}
    </Card>
  );
}
