'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

export interface PairingItem { invoiceLine: number; invoiceLineNo: number | null; description: string | null; candidates: number[]; why: 'ambiguous' | 'no_match' }

/** "Which packing list line matches invoice line 3?" MARSA does not guess a pair it is not sure of. */
export function PairingCard({ documentId, items, describe }: { documentId: string; items: PairingItem[]; describe: (packingLine: number) => string }) {
  const router = useRouter();
  const [pick, setPick] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true); setErr(null);
    const answers = items.filter((q) => pick[q.invoiceLine] !== undefined && pick[q.invoiceLine] !== '').map((q) => ({ invoice_line: q.invoiceLine, packing_line: pick[q.invoiceLine] === 'none' ? null : Number(pick[q.invoiceLine]) }));
    const r = await apiFetch(`/documents/${documentId}/pairing`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answers }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <section className="panel pairing-card" aria-labelledby="pair-h">
      <h2 id="pair-h"><T>Match lines ·</T> {items.length}</h2>
      <div className="body">
        {items.map((q) => (
          <label key={q.invoiceLine} className="field">
            <span><T>Which packing list line matches invoice line</T> {q.invoiceLineNo ?? q.invoiceLine + 1}{q.description ? ` (${q.description})` : ''}?</span>
            <select className="input" value={pick[q.invoiceLine] ?? ''} onChange={(e) => setPick({ ...pick, [q.invoiceLine]: e.target.value })}>
              <option value=""><T>Choose…</T></option>
              {q.candidates.map((c) => <option key={c} value={c}>{describe(c)}</option>)}
              <option value="none"><T>None of these</T></option>
            </select>
          </label>
        ))}
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="actions"><button className="btn primary" disabled={busy || !Object.values(pick).some(Boolean)} onClick={save}><T>Save matches</T></button></div>
      </div>
    </section>
  );
}
