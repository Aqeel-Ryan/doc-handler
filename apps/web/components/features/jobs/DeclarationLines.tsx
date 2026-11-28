'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

interface Line { duty_paid_in?: string | null; duty_paid_proof?: string | null; permits?: Array<{ authority: string; reference: string }>; description_en: string | null; description_ar: string | null; hs_code: string | null; origin_country: string | null; quantity: number | null; unit: string | null; value: number | null; net_weight_kg: number | null }
interface Valuation { incoterm: string | null; currency: string | null; freight: number | null; insurance: number | null; other_costs: number | null; other_note: string | null; exchange_rate: number | null; rate_source: string | null; rate_date: string | null;
  origin_charges: number | null; inland_place: boolean; place_beyond_port: boolean; post_arrival_transport: number | null; included_duty_vat: number | null; shown_separately: boolean; separately_evidence: string | null }
interface Help { arabic?: { status: 'draft' | 'confirmed' | null; source: string | null; library: string | null; tariff_reference: string | null }; line_no: number; library: { code12: string; confirmed_by: string; confirmed_at: string } | null; instruction: { code12: string; version: number } | null;
  suggestions: Array<{ code12: string; description: string; certainty: 'high' | 'medium' | 'low'; why: string; prohibited: boolean; restricted: boolean }>; needs_specialist: boolean; specialist_reason: string | null; suggestion_note: string | null;
  code_check: { status: string; message: string | null; candidates: Array<{ code12: string; description: string }> } | null }
interface Check { rule_id: string; subject_key: string; status: 'pass' | 'fail' | 'na'; severity: 'critical' | 'high' | 'medium'; title: string; detail: string; seen: Record<string, unknown>; documents: Array<{ documentId: string; label: string }> }
export interface LinesData {
  shipment_id: string | null; lines: Array<Line & { line_no: number; code_confirmed_by: string | null }>; valuation: Valuation; header: { manifest_no: string | null; rotation_no: string | null; arrival_date: string | null; trader_no?: string | null; trader_source?: string | null; zone_name?: string | null; admission_until?: string | null }; help: Help[]; checks: Check[]; instruction: { version: number; text: string } | null;
  estimate: { goodsValue: number | null; originAdded: number; deducted: number; findings: Array<{ title: string; detail: string }>; freightAdded: number; insuranceAdded: number; otherAdded: number; cifInvoiceCurrency: number | null; customsCurrency: string | null; cif: number | null; lines: Array<{ lineNo: number; value: number; cif: number | null; dutyPercent: number | null; duty: number | null; notEstimated: string | null; exempt: string | null }>; excludedSpecific: number[]; noDutyBecause: string | null; duty: number | null; vat: number | null; problems: string[]; notes: string[] };
  tariff: Array<{ line_no: number; status: string | null; edition: string | null; legacy: boolean; rate_note: string | null }>;
  rules: { status: 'ok' } | { status: 'no_rules'; message: string };
}
const blank = (): Line => ({ description_en: '', description_ar: '', hs_code: '', origin_country: '', quantity: null, unit: '', value: null, net_weight_kg: null, permits: [] });
const n = (s: string) => (s.trim() === '' ? null : Number(s));
const money = (x: number | null, c: string | null) => (x == null ? '—' : `${x.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${c ? ` ${c}` : ''}`);

/** The goods lines of the declaration, the inputs of its customs value, and the estimate: every figure is the person's or the document's, a missing one is named. */
export function DeclarationLines({ jobId, data, canEdit, canConfirm }: { jobId: string; data: LinesData; canEdit: boolean; canConfirm: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [lines, setLines] = useState<Line[]>(data.lines.length ? data.lines.map(({ line_no: _n, ...l }) => l) : []);
  const [v, setV] = useState<Valuation>(data.valuation);
  const [h, setH] = useState(data.header);
  const [why, setWhy] = useState<Record<number, string>>({});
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
  const draftArabic = async (lineNo: number) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/declaration/lines/${lineNo}/arabic-draft`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  const confirmAr = async (lineNo: number) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/declaration/lines/${lineNo}/arabic-confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  const confirm = async (lineNo: number) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/declaration/lines/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ line_no: lineNo, reason: why[lineNo]?.trim() || null }] }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setMsg(tr('Code confirmed.')); router.refresh();
  };
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const e = data.estimate;
  const cur = e.customsCurrency;
  return (
    <Card className="card-pad" data-testid="declaration-lines">
      <h2 className="card-title"><T>Goods lines and customs value</T></h2>
      {data.rules.status === 'no_rules' && <p className="notice" role="note">{data.rules.message}</p>}
      <div style={{ overflowX: 'auto' }}>
        <table data-testid="lines-table"><thead><tr><th>#</th><th><T>Description</T></th><th><T>Arabic description</T></th><th><T>Tariff code (12 digits)</T></th><th><T>Origin</T></th><th><T>Quantity</T></th><th><T>Unit</T></th><th><T>Value</T></th><th><T>Net kg</T></th><th><T>Permits</T></th></tr></thead>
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
              <td><input className="input" value={(l.permits ?? []).map((p) => `${p.authority}: ${p.reference}`).join(', ')} disabled={!canEdit} onChange={(x) => set(i, { permits: x.target.value.split(',').map((t) => t.trim()).filter(Boolean).map((t) => { const k = t.indexOf(':'); return { authority: k < 0 ? t : t.slice(0, k).trim(), reference: k < 0 ? '' : t.slice(k + 1).trim() }; }) })} aria-label={tr('Permits')} placeholder={tr('Authority: reference')} dir="auto" data-testid={`line-permits-${i}`} /></td>
            </tr>))}</tbody></table>
      </div>
      {data.help.map((hp) => {
        const l = data.lines.find((x) => x.line_no === hp.line_no);
        if (!l) return null;
        return (
          <div key={hp.line_no} className="small" style={{ marginBlockStart: 8, paddingBlockEnd: 6, borderBlockEnd: '1px solid var(--hairline)' }} data-testid="line-help" data-line={hp.line_no}>
            <b>{tr('Line {n}', { n: String(hp.line_no) })}</b>
            <div data-testid="arabic" data-status={hp.arabic?.status ?? ''}>
              <span className="muted"><T>Arabic description</T>: </span>
              {l.description_ar ? <span dir="rtl" lang="ar">{l.description_ar}</span> : <span className="muted">—</span>}
              {hp.arabic?.status === 'draft' && <b> · <T>draft – confirm</T></b>}
              {hp.arabic?.status === 'confirmed' && <span> · <T>confirmed</T></span>}
              {hp.arabic?.tariff_reference && <span className="muted"> · {tr('the tariff’s own text, for reference only')}: <span dir="rtl" lang="ar">{hp.arabic.tariff_reference}</span></span>}
              {canEdit && !l.description_ar && <button className="button" style={{ marginInlineStart: 8 }} disabled={busy} onClick={() => draftArabic(hp.line_no)} data-testid={`arabic-draft-${hp.line_no}`}><T>Draft the Arabic description</T></button>}
              {canConfirm && l.description_ar && hp.arabic?.status !== 'confirmed' && <button className="button" style={{ marginInlineStart: 8 }} disabled={busy} onClick={() => confirmAr(hp.line_no)} data-testid={`arabic-confirm-${hp.line_no}`}><T>Confirm the Arabic description</T></button>}
            </div>
            {canEdit && <div className="actions"><input className="input" value={l.duty_paid_in ?? ''} maxLength={2} onChange={(x) => set(hp.line_no - 1, { duty_paid_in: x.target.value.toUpperCase() || null })} placeholder={tr('Duty already paid in (two letters)')} aria-label={tr('Duty already paid in (two letters)')} dir="ltr" style={{ width: 150 }} data-testid={`duty-paid-in-${hp.line_no}`} /><input className="input" value={l.duty_paid_proof ?? ''} onChange={(x) => set(hp.line_no - 1, { duty_paid_proof: x.target.value || null })} placeholder={tr('Proof that it was paid')} aria-label={tr('Proof that it was paid')} dir="auto" /></div>}
            {hp.library && <div data-testid="used-before">{tr('Used before: {code}, confirmed {date}', { code: hp.library.code12, date: new Date(hp.library.confirmed_at).toLocaleDateString() })}{canEdit && <button className="button" style={{ marginInlineStart: 8 }} onClick={() => set(hp.line_no - 1, { hs_code: hp.library!.code12 })}><T>Use it</T></button>}</div>}
            {hp.instruction && <div data-testid="from-instruction">{tr('The customer’s standing instructions (version {n}) say {code}', { n: String(hp.instruction.version), code: hp.instruction.code12 })}</div>}
            {hp.code_check && <div className="form-error" data-testid="code-check" dir="auto">{hp.code_check.message}{hp.code_check.candidates.length > 0 && <ul style={{ margin: '4px 0', paddingInlineStart: 20 }}>{hp.code_check.candidates.map((c) => <li key={c.code12}><span dir="ltr">{c.code12}</span> {c.description}{canEdit && <button className="button" style={{ marginInlineStart: 8 }} onClick={() => set(hp.line_no - 1, { hs_code: c.code12 })}><T>Use it</T></button>}</li>)}</ul>}</div>}
            {hp.needs_specialist && <div className="notice" role="note" data-testid="needs-specialist"><b><T>Needs specialist judgement</T></b> <span dir="auto">{hp.specialist_reason}</span></div>}
            {hp.suggestion_note && <div className="muted" dir="auto">{hp.suggestion_note}</div>}
            {hp.suggestions.length > 0 && <ul style={{ margin: '4px 0', paddingInlineStart: 20 }} data-testid="suggestions">{hp.suggestions.map((sg) => <li key={sg.code12}><span dir="ltr">{sg.code12}</span> · {sg.certainty === 'high' ? tr('high certainty') : sg.certainty === 'medium' ? tr('medium certainty') : tr('low certainty')} · <span dir="auto">{sg.description}</span> <span className="muted" dir="auto">({sg.why})</span>{sg.prohibited && <b> {tr('prohibited')}</b>}{sg.restricted && <b> {tr('restricted')}</b>}{canEdit && <button className="button" style={{ marginInlineStart: 8 }} onClick={() => set(hp.line_no - 1, { hs_code: sg.code12 })}><T>Use it</T></button>}</li>)}</ul>}
            {l.code_confirmed_by ? <div className="muted"><T>The code is confirmed by the declarant.</T></div>
              : canConfirm && l.hs_code && (
                <div className="actions"><input className="input" placeholder={tr('Why, if it is not the suggested code')} value={why[hp.line_no] ?? ''} onChange={(x) => setWhy({ ...why, [hp.line_no]: x.target.value })} aria-label={tr('Why, if it is not the suggested code')} data-testid={`confirm-why-${hp.line_no}`} />
                  <button className="button" disabled={busy} onClick={() => confirm(hp.line_no)} data-testid={`confirm-${hp.line_no}`}><T>Confirm the code</T></button></div>)}
          </div>
        );
      })}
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
        {(v.incoterm === 'EXW' || v.incoterm === 'FCA') && <label className="field"><span><T>Origin charges up to the loading point (inland transport to the port and loading)</T></span><input className="input" value={v.origin_charges ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, origin_charges: n(x.target.value) })} dir="ltr" data-testid="val-origin" /></label>}
        {v.incoterm === 'FCA' && <label className="check"><input type="checkbox" checked={v.inland_place} disabled={!canEdit} onChange={(x) => setV({ ...v, inland_place: x.target.checked })} /> <T>The named place is inland</T></label>}
        {(v.incoterm === 'CPT' || v.incoterm === 'CIP') && <label className="check"><input type="checkbox" checked={v.place_beyond_port} disabled={!canEdit} onChange={(x) => setV({ ...v, place_beyond_port: x.target.checked })} /> <T>The named place is beyond the port of entry</T></label>}
        {['DAP', 'DPU', 'DDP'].includes(v.incoterm ?? '') || ((v.incoterm === 'CPT' || v.incoterm === 'CIP') && v.place_beyond_port) ? (
          <>
            <label className="field"><span><T>Transport after the port of entry</T></span><input className="input" value={v.post_arrival_transport ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, post_arrival_transport: n(x.target.value) })} dir="ltr" data-testid="val-post" /></label>
            {v.incoterm === 'DDP' && <label className="field"><span><T>Import duty and VAT included in the price</T></span><input className="input" value={v.included_duty_vat ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, included_duty_vat: n(x.target.value) })} dir="ltr" data-testid="val-dutyvat" /></label>}
            <label className="check"><input type="checkbox" checked={v.shown_separately} disabled={!canEdit} onChange={(x) => setV({ ...v, shown_separately: x.target.checked })} data-testid="val-separate" /> <T>Shown separately on the invoice</T></label>
            {v.shown_separately && <label className="field"><span><T>Where on the invoice (page and lines)</T></span><input className="input" value={v.separately_evidence ?? ''} disabled={!canEdit} onChange={(x) => setV({ ...v, separately_evidence: x.target.value || null })} dir="auto" data-testid="val-evidence" /></label>}
          </>
        ) : null}
      </div>
      <h3 style={{ marginBlockStart: 12 }}><T>Shipment details</T></h3>
      <div className="grid-2">
        <label className="field"><span><T>Manifest number</T></span><input className="input" value={h.manifest_no ?? ''} disabled={!canEdit} onChange={(x) => setH({ ...h, manifest_no: x.target.value || null })} dir="ltr" /></label>
        <label className="field"><span><T>Rotation number</T></span><input className="input" value={h.rotation_no ?? ''} disabled={!canEdit} onChange={(x) => setH({ ...h, rotation_no: x.target.value || null })} dir="ltr" /></label>
        <label className="field"><span><T>Importer's preferred-trader (AEO) number</T></span><input className="input" value={h.trader_no ?? ''} disabled={!canEdit} onChange={(x) => setH({ ...h, trader_no: x.target.value || null })} dir="ltr" data-testid="hdr-trader" />{h.trader_source && <span className="small muted" data-testid="hdr-trader-source" dir="auto">{h.trader_source}</span>}</label>
        <label className="field"><span><T>Free zone (name)</T></span><input className="input" value={h.zone_name ?? ''} disabled={!canEdit} onChange={(x) => setH({ ...h, zone_name: x.target.value || null })} dir="auto" data-testid="hdr-zone" /></label>
        <label className="field"><span><T>Goods must leave again by (temporary admission)</T></span><input className="input" value={h.admission_until ?? ''} disabled={!canEdit} onChange={(x) => setH({ ...h, admission_until: x.target.value || null })} dir="ltr" placeholder="2027-03-31" /></label>
        <label className="field"><span><T>Arrival date</T></span><input className="input" value={h.arrival_date ?? ''} disabled={!canEdit} onChange={(x) => setH({ ...h, arrival_date: x.target.value || null })} dir="ltr" placeholder="2026-12-01" /></label>
      </div>
      {canEdit && <div className="actions"><button className="button" disabled={busy} onClick={() => put(`/jobs/${jobId}/declaration/header`, h, tr('Shipment details saved.'))}><T>Save</T></button></div>}
      {canEdit && <div className="actions"><button className="button" disabled={busy} onClick={() => put(`/jobs/${jobId}/declaration/valuation`, v, tr('Customs value inputs saved.'))} data-testid="save-valuation"><T>Save</T></button></div>}
      {msg && <p className="small" role="status">{msg}</p>}
      {data.checks.length > 0 && (
        <ul className="small" data-testid="checks" style={{ paddingInlineStart: 20 }}>{data.checks.map((c) => <li key={c.rule_id + c.subject_key} data-status={c.status} data-grade={c.severity}><b>{c.status === 'pass' ? tr('Pass') : c.status === 'fail' ? tr('Fail') : tr('Not applicable')}</b> · {c.severity === 'critical' ? tr('critical') : c.severity === 'high' ? tr('high') : tr('medium')} · <span dir="auto">{c.title}</span>{c.status === 'fail' && c.detail && <div className="muted" dir="auto">{c.detail}</div>}{Object.keys(c.seen).length > 0 && <div className="muted" dir="auto" data-testid="check-seen">{tr('Seen')}: {Object.entries(c.seen).filter(([, x]) => x != null && typeof x !== 'object').map(([k, x]) => `${k}: ${String(x)}`).join(' · ')}</div>}{c.documents.length > 0 && <div>{c.documents.map((d) => <a key={d.documentId} href={`/shipments/${data.shipment_id}?document=${d.documentId}`} style={{ marginInlineEnd: 8 }}>{d.label}</a>)}</div>}</li>)}</ul>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
      <div data-testid="estimate" style={{ marginBlockStart: 12 }}>
        <p className="small muted" style={{ margin: 0 }}><T>Estimate: it is not what customs will charge.</T></p>
        {e.noDutyBecause && <p className="notice" role="note" data-testid="no-duty">{tr('No import duty estimate: this is a {regime} declaration, which carries no import duty.', { regime: e.noDutyBecause.replace(/_/g, ' ') })}</p>}
        <table><tbody>
          <tr><td><T>Goods</T></td><td dir="ltr">{money(e.goodsValue, v.currency)}</td></tr>
          <tr><td><T>Freight, insurance and other costs added</T></td><td dir="ltr">{money(e.originAdded + e.freightAdded + e.insuranceAdded + e.otherAdded, v.currency)}</td></tr>
          {e.deducted > 0 && <tr><td><T>Delivery costs taken out</T></td><td dir="ltr">{money(-e.deducted, v.currency)}</td></tr>}
          <tr><td><b><T>Customs value (CIF)</T></b></td><td dir="ltr" data-testid="cif">{money(e.cif, cur)}</td></tr>
          <tr><td><T>Duty</T></td><td dir="ltr" data-testid="duty">{money(e.duty, cur)}</td></tr>
          <tr><td><T>Import VAT</T></td><td dir="ltr" data-testid="vat">{money(e.vat, cur)}</td></tr>
        </tbody></table>
        {e.lines.length > 0 && <ul className="small" style={{ margin: '4px 0', paddingInlineStart: 20 }}>{e.lines.map((l) => <li key={l.lineNo} data-testid="duty-line">{tr('Line {n}', { n: String(l.lineNo) })}: {l.exempt ? <b dir="auto" data-testid="duty-free">{tr('Duty-free')}: {l.exempt}</b> : l.notEstimated ? <b dir="auto" data-testid="specific-duty">{l.notEstimated}</b> : <>{l.dutyPercent == null ? tr('no duty rate') : `${l.dutyPercent}%`} · {money(l.duty, cur)}</>}</li>)}</ul>}
        {e.excludedSpecific.length > 0 && <p className="small" role="note" data-testid="excludes-specific">{tr('Estimate excludes {n} line(s) with specific duty', { n: String(e.excludedSpecific.length) })}</p>}
        {data.tariff.some((t) => t.legacy && t.rate_note) && <p className="small muted" data-testid="legacy-rates"><T>The duty rates come from a tariff of unknown source: source unknown – re-import from official tariff</T></p>}
        {e.problems.length > 0 && <div className="notice" role="note" data-testid="value-problems"><b><T>Not estimated yet because:</T></b><ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{e.problems.map((p) => <li key={p} dir="auto">{p}</li>)}</ul></div>}
        {e.notes.length > 0 && <ul className="small muted" style={{ paddingInlineStart: 20 }}>{e.notes.map((p) => <li key={p} dir="auto">{p}</li>)}</ul>}
      </div>
    </Card>
  );
}
