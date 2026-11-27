'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

interface Line { description_en: string | null; description_ar: string | null; hs_code: string | null; origin_country: string | null; quantity: number | null; unit: string | null; value: number | null; net_weight_kg: number | null }
interface Valuation { incoterm: string | null; currency: string | null; freight: number | null; insurance: number | null; other_costs: number | null; other_note: string | null; exchange_rate: number | null; rate_source: string | null; rate_date: string | null }
export interface LinesData {
  lines: Array<Line & { line_no: number }>; valuation: Valuation;
  estimate: { goodsValue: number | null; freightAdded: number; insuranceAdded: number; otherAdded: number; cifInvoiceCurrency: number | null; customsCurrency: string | null; cif: number | null; lines: Array<{ lineNo: number; value: number; cif: number | null; dutyPercent: number | null; duty: number | null }>; duty: number | null; vat: number | null; problems: string[]; notes: string[] };
  tariff: Array<{ line_no: number; status: string | null; edition: string | null; legacy: boolean; rate_note: string | null }>;
  rules: { status: 'ok' } | { status: 'no_rules'; message: string };
}
const blank = (): Line => ({ description_en: '', description_ar: '', hs_code: '', origin_country: '', quantity: null, unit: '', value: null, net_weight_kg: null });
const n = (s: string) => (s.trim() === '' ? null : Number(s));
const money = (x: number | null, c: string | null) => (x == null ? '—' : `${x.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${c ? ` ${c}` : ''}`);

/** The goods lines of the declaration, the inputs of its customs value, and the estimate: every figure is the person's or the document's, a missing one is named. */
export function DeclarationLines({ jobId, data, canEdit }: { jobId: string; data: LinesData; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [lines, setLines] = useState<Line[]>(data.lines.length ? data.lines.map(({ line_no: _n, ...l }) => l) : []);
  const [v, setV] = useState<Valuation>(data.valuation);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const put = async (path: string, body: unknown, ok: string) => {
    setBusy(true); setErr(null); setMsg(null);
    const r = await apiFetch(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setMsg(ok); router.refresh();
  };
  const fromInvoice = async () => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/declaration/lines/from-invoice`);
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const found = (await r.json()) as Line[];
    if (!found.length) return setMsg(tr('The invoice has no lines that could be read.'));
    setLines(found); setMsg(tr('{n} line(s) read from the invoice. Check them, then save.', { n: String(found.length) }));
  };
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const e = data.estimate;
  const cur = e.customsCurrency;
  return (
    <Card className="card-pad" data-testid="declaration-lines">
      <h2 className="card-title"><T>Goods lines and customs value</T></h2>
      {data.rules.status === 'no_rules' && <p className="notice" role="note">{data.rules.message}</p>}
      <div style={{ overflowX: 'auto' }}>
        <table data-testid="lines-table"><thead><tr><th>#</th><th><T>Description</T></th><th><T>Arabic description</T></th><th><T>Tariff code (12 digits)</T></th><th><T>Origin</T></th><th><T>Quantity</T></th><th><T>Unit</T></th><th><T>Value</T></th><th><T>Net kg</T></th></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i} data-testid="line-row">
              <td>{i + 1}</td>
              <td><input className="input" value={l.description_en ?? ''} disabled={!canEdit} onChange={(x) => set(i, { description_en: x.target.value })} aria-label={tr('Description')} dir="auto" data-testid={`line-desc-${i}`} /></td>
              <td><input className="input" value={l.description_ar ?? ''} disabled={!canEdit} onChange={(x) => set(i, { description_ar: x.target.value })} aria-label={tr('Arabic description')} dir="rtl" /></td>
              <td><input className="input" value={l.hs_code ?? ''} disabled={!canEdit} onChange={(x) => set(i, { hs_code: x.target.value })} aria-label={tr('Tariff code (12 digits)')} dir="ltr" data-testid={`line-hs-${i}`} /></td>
              <td><input className="input" value={l.origin_country ?? ''} maxLength={2} disabled={!canEdit} onChange={(x) => set(i, { origin_country: x.target.value.toUpperCase() })} aria-label={tr('Origin')} dir="ltr" style={{ width: 56 }} /></td>
              <td><input className="input" value={l.quantity ?? ''} disabled={!canEdit} onChange={(x) => set(i, { quantity: n(x.target.value) })} aria-label={tr('Quantity')} dir="ltr" style={{ width: 80 }} /></td>
              <td><input className="input" value={l.unit ?? ''} disabled={!canEdit} onChange={(x) => set(i, { unit: x.target.value })} aria-label={tr('Unit')} dir="ltr" style={{ width: 64 }} /></td>
              <td><input className="input" value={l.value ?? ''} disabled={!canEdit} onChange={(x) => set(i, { value: n(x.target.value) })} aria-label={tr('Value')} dir="ltr" style={{ width: 110 }} data-testid={`line-value-${i}`} /></td>
              <td><input className="input" value={l.net_weight_kg ?? ''} disabled={!canEdit} onChange={(x) => set(i, { net_weight_kg: n(x.target.value) })} aria-label={tr('Net kg')} dir="ltr" style={{ width: 90 }} /></td>
            </tr>))}</tbody></table>
      </div>
      {canEdit && (
        <div className="actions" style={{ marginBlockStart: 8 }}>
          <button className="button" disabled={busy} onClick={() => setLines([...lines, blank()])} data-testid="add-line"><T>Add a line</T></button>
          <button className="button" disabled={busy} onClick={fromInvoice} data-testid="from-invoice"><T>Fill from the invoice</T></button>
          <button className="button primary" disabled={busy} onClick={() => put(`/jobs/${jobId}/declaration/lines`, { lines }, tr('Lines saved.'))} data-testid="save-lines"><T>Save lines</T></button>
        </div>
      )}
      <h3 style={{ marginBlockStart: 16 }}><T>Customs value</T></h3>
      <div className="grid-2">
        <label className="field"><span><T>Incoterm</T></span><input className="input" value={v.incoterm ?? ''} maxLength={3} disabled={!canEdit} onChange={(x) => setV({ ...v, incoterm: x.target.value.toUpperCase() || null })} dir="ltr" data-testid="val-incoterm" /></label>
        <label className="field"><span><T>Invoice currency</T></span><input className="input" value={v.currency ?? ''} maxLength={3} disabled={!canEdit} onChange={(x) => setV({ ...v, currency: x.target.value.toUpperCase() || null })} dir="ltr" data-testid="val-currency" /></label>
        <label className="field"><span><T>Freight to the border</T></span><input className="input" value={v.freight ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, freight: n(x.target.value) })} dir="ltr" data-testid="val-freight" /></label>
        <label className="field"><span><T>Insurance</T></span><input className="input" value={v.insurance ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, insurance: n(x.target.value) })} dir="ltr" data-testid="val-insurance" /></label>
        <label className="field"><span><T>Other costs added to the value</T></span><input className="input" value={v.other_costs ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, other_costs: n(x.target.value) })} dir="ltr" /></label>
        <label className="field"><span><T>Exchange rate to the customs currency</T></span><input className="input" value={v.exchange_rate ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, exchange_rate: n(x.target.value) })} dir="ltr" data-testid="val-rate" /></label>
        <label className="field"><span><T>Where the rate comes from</T></span><input className="input" value={v.rate_source ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, rate_source: x.target.value || null })} dir="auto" data-testid="val-rate-source" /></label>
        <label className="field"><span><T>Rate date</T></span><input className="input" value={v.rate_date ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, rate_date: x.target.value || null })} dir="ltr" placeholder="2026-11-27" data-testid="val-rate-date" /></label>
      </div>
      {canEdit && <div className="actions"><button className="button" disabled={busy} onClick={() => put(`/jobs/${jobId}/declaration/valuation`, v, tr('Customs value inputs saved.'))} data-testid="save-valuation"><T>Save</T></button></div>}
      {msg && <p className="small" role="status">{msg}</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
      <div data-testid="estimate" style={{ marginBlockStart: 12 }}>
        <p className="small muted" style={{ margin: 0 }}><T>Estimate: it is not what customs will charge.</T></p>
        <table><tbody>
          <tr><td><T>Goods</T></td><td dir="ltr">{money(e.goodsValue, v.currency)}</td></tr>
          <tr><td><T>Freight and insurance added</T></td><td dir="ltr">{money(e.freightAdded + e.insuranceAdded + e.otherAdded, v.currency)}</td></tr>
          <tr><td><b><T>Customs value (CIF)</T></b></td><td dir="ltr" data-testid="cif">{money(e.cif, cur)}</td></tr>
          <tr><td><T>Duty</T></td><td dir="ltr" data-testid="duty">{money(e.duty, cur)}</td></tr>
          <tr><td><T>Import VAT</T></td><td dir="ltr" data-testid="vat">{money(e.vat, cur)}</td></tr>
        </tbody></table>
        {e.lines.length > 0 && <ul className="small" style={{ margin: '4px 0', paddingInlineStart: 20 }}>{e.lines.map((l) => <li key={l.lineNo}>{tr('Line {n}', { n: String(l.lineNo) })}: {l.dutyPercent == null ? tr('no duty rate') : `${l.dutyPercent}%`} · {money(l.duty, cur)}</li>)}</ul>}
        {data.tariff.some((t) => t.legacy && t.rate_note) && <p className="small muted" data-testid="legacy-rates"><T>The duty rates come from a tariff of unknown source: source unknown – re-import from official tariff</T></p>}
        {e.problems.length > 0 && <div className="notice" role="note" data-testid="value-problems"><b><T>Not estimated yet because:</T></b><ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{e.problems.map((p) => <li key={p} dir="auto">{p}</li>)}</ul></div>}
        {e.notes.length > 0 && <ul className="small muted" style={{ paddingInlineStart: 20 }}>{e.notes.map((p) => <li key={p} dir="auto">{p}</li>)}</ul>}
      </div>
    </Card>
  );
}
