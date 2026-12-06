'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { MODE_META } from '@/lib/rfq';
import { money } from '@/lib/sourcing';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { MarkupLine, MarkupNote, type MarkupNumbers } from './MarkupNote';

export interface Rule { id: string; position: number; mode: string | null; originCountry: string | null; destCountry: string | null; customerId: string | null; customerName: string | null; marginPct: number; enabled: boolean; note: string | null; example: MarkupNumbers }
const MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as const;
const ANY = '';

/** The company's margin rules, first match wins, and the optional minimum margin per mode. Everyone who works RFQs reads them; the Owner changes them. A rule only SUGGESTS a margin. */
export function MarginRules({ rules, defaultPct, defaultExample, exampleCost, minimum, canEdit, customers }: { rules: Rule[]; defaultPct: number | null; defaultExample: MarkupNumbers | null; exampleCost: number; minimum: Record<string, number | null>; canEdit: boolean; customers: Array<{ id: string; name: string }> }) {
  const tr = useTr();
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState({ mode: ANY, origin: '', dest: '', customer: ANY, pct: '', note: '' });
  const [mins, setMins] = useState<Record<string, string>>(Object.fromEntries(MODES.map((m) => [m, minimum[m] != null ? String(minimum[m]) : ''])));

  async function send(path: string, method: string, body?: unknown, ok?: string) {
    setMsg(null);
    const r = await apiFetch(path, json(method, body)).catch(() => null);
    if (!r) { setMsg({ ok: false, text: tr('The service is not answering. Try again in a moment.') }); return false; }
    if (!r.ok) { setMsg({ ok: false, text: await errorText(r) }); return false; }
    if (ok) setMsg({ ok: true, text: ok });
    router.refresh();
    return true;
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const pct = Number(form.pct);
    if (form.pct.trim() === '' || !Number.isFinite(pct) || pct < 0 || pct >= 100) return setMsg({ ok: false, text: tr('Give the markup on cost as a number from 0 up to 99.99.') });
    const body = { mode: form.mode || null, originCountry: form.origin.trim() || null, destCountry: form.dest.trim() || null, customerId: form.customer || null, marginPct: pct, note: form.note.trim() || null };
    if (await send('/margin-rules', 'POST', body, tr('Markup rule added'))) setForm({ mode: ANY, origin: '', dest: '', customer: ANY, pct: '', note: '' });
  }
  const move = (i: number, d: -1 | 1) => {
    const ids = rules.map((r) => r.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void send('/margin-rules/order', 'PUT', { ids });
  };
  async function saveMinimum(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, number | null> = {};
    for (const m of MODES) {
      const v = (mins[m] ?? '').trim();
      if (v === '') { body[m] = null; continue; }
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n >= 100) return setMsg({ ok: false, text: tr('Give the markup on cost as a number from 0 up to 99.99.') });
      body[m] = n;
    }
    await send('/settings/policy', 'PATCH', { minMarginPct: body }, tr('Saved'));
  }
  const when = (r: Rule): string => {
    const bits: string[] = [];
    if (r.mode) bits.push(r.mode in MODE_META ? tr('Mode {mode}', { mode: r.mode }) : r.mode);
    if (r.originCountry) bits.push(tr('from {country}', { country: r.originCountry }));
    if (r.destCountry) bits.push(tr('to {country}', { country: r.destCountry }));
    if (r.customerName) bits.push(tr('customer {name}', { name: r.customerName }));
    return bits.length ? bits.join(', ') : tr('Every shipment');
  };

  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="mr-h" data-testid="margin-rules">
        <h2 id="mr-h"><T>Markup rules</T></h2>
        <p className="lead"><T>A rule suggests how much to add on top of the cost, as a percent of the cost (a markup on cost). The first rule that fits an RFQ is used; if none fits, the company default is suggested. A person always confirms the markup on the quotation.</T></p>
        {defaultPct == null || !defaultExample
          ? <p style={{ margin: 0 }} data-testid="margin-default"><b><T>Company default</T>:</b> <T>No default markup is set</T></p>
          : <>
            <p style={{ margin: 0 }} data-testid="margin-default"><b><T>Company default</T>:</b> <Latin>{defaultPct}%</Latin></p>
            <p className="small muted" style={{ margin: 0 }} data-testid="margin-default-example"><MarkupLine r={defaultExample} currency="" testId="margin-default-result" /></p>
          </>}
        {!canEdit && <p className="note-box" data-testid="margin-readonly"><Icon name="lock" /><span><T>Only the Owner can change markup rules.</T></span></p>}
        {rules.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="margin-empty"><T>No markup rules yet: the company default is suggested for every shipment.</T></p> : (
          <div className="table-wrap">
            <table className="stack-table" data-testid="margin-table">
              <thead><tr><th>#</th><th><T>When</T></th><th><T>Markup on cost</T></th><th><T>What it comes to</T></th><th><T>Note</T></th><th><T>State</T></th>{canEdit && <th><span className="visually-hidden"><T>Actions</T></span></th>}</tr></thead>
              <tbody>
                {rules.map((r, i) => (
                  <tr key={r.id} data-testid="margin-row">
                    <td data-label="#"><Latin>{i + 1}</Latin></td>
                    <td data-label={tr('When')} dir="auto">{when(r)}</td>
                    <td data-label={tr('Markup on cost')}><b><Latin>{r.marginPct}%</Latin></b></td>
                    <td data-label={tr('What it comes to')} className="small" data-testid="margin-row-result"><T vars={{ cost: money(r.example.cost), sell: money(r.example.sell), margin: r.example.marginOfSellPct.toFixed(2), profit: money(r.example.profit) }}>{'On a cost of {cost}: sell {sell}, margin {margin}% of the sell price, profit {profit}.'}</T></td>
                    <td data-label={tr('Note')} dir="auto">{r.note ?? ''}</td>
                    <td data-label={tr('State')}>{r.enabled ? <StatusPill tone="ok" icon="check"><T>On</T></StatusPill> : <StatusPill tone="neutral" icon="pause"><T>Off</T></StatusPill>}</td>
                    {canEdit && (
                      <td className="action-col">
                        <button type="button" className="button small" aria-label={tr('Move up')} disabled={i === 0} data-testid="rule-up" onClick={() => move(i, -1)}><Icon name="arrow" size={16} /><T>Up</T></button>{' '}
                        <button type="button" className="button small" aria-label={tr('Move down')} disabled={i === rules.length - 1} data-testid="rule-down" onClick={() => move(i, 1)}><T>Down</T></button>{' '}
                        <button type="button" className="button small" data-testid="rule-toggle" onClick={() => void send(`/margin-rules/${encodeURIComponent(r.id)}`, 'PATCH', { enabled: !r.enabled })}>{r.enabled ? <T>Switch off</T> : <T>Switch on</T>}</button>{' '}
                        <button type="button" className="button small danger" data-testid="rule-delete" onClick={() => void send(`/margin-rules/${encodeURIComponent(r.id)}`, 'DELETE')}><Icon name="trash" size={16} /><T>Remove</T></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canEdit && (
          <form className="stack" onSubmit={(e) => void add(e)} data-testid="margin-form">
            <h3><T>Add a rule</T></h3>
            <div className="inline-form">
              <label className="field"><span><T>Mode</T></span>
                <select className="input" name="ruleMode" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
                  <option value={ANY}>{tr('Every mode')}</option>{MODES.map((m) => <option key={m} value={m}>{m}</option>)}
                </select></label>
              <label className="field"><span><T>From country</T></span><input className="input" name="ruleOrigin" maxLength={2} dir="ltr" value={form.origin} onChange={(e) => setForm({ ...form, origin: e.target.value.toUpperCase() })} /></label>
              <label className="field"><span><T>To country</T></span><input className="input" name="ruleDest" maxLength={2} dir="ltr" value={form.dest} onChange={(e) => setForm({ ...form, dest: e.target.value.toUpperCase() })} /></label>
              <label className="field"><span><T>Customer</T></span>
                <select className="input" name="ruleCustomer" value={form.customer} onChange={(e) => setForm({ ...form, customer: e.target.value })}>
                  <option value={ANY}>{tr('Every customer')}</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></label>
              <label className="field"><span><T>Markup on cost (%)</T></span><input className="input" name="rulePct" inputMode="decimal" dir="ltr" value={form.pct} onChange={(e) => setForm({ ...form, pct: e.target.value })} /></label>
              <label className="field"><span><T>Note</T></span><input className="input" name="ruleNote" maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
            </div>
            <MarkupNote cost={exampleCost} pct={form.pct.trim() !== '' && Number.isFinite(Number(form.pct)) && Number(form.pct) >= 0 && Number(form.pct) < 100 ? Number(form.pct) : null} currency="" testId="rule-preview" />
            <div><button type="submit" className="button primary" data-testid="rule-add"><Icon name="plus" /><T>Add the rule</T></button></div>
          </form>
        )}
      </Card>

      <Card as="section" className="section-card" aria-labelledby="mm-h" data-testid="margin-minimum">
        <h2 id="mm-h"><T>Minimum markup on cost</T></h2>
        <p className="lead"><T>Optional. Warn when the markup on cost is below the minimum for the mode of the quotation. It never stops anyone. Empty means off.</T></p>
        <form className="stack" onSubmit={(e) => void saveMinimum(e)}>
          <div className="inline-form">
            {MODES.map((m) => (
              <label key={m} className="field" style={{ maxInlineSize: 170 }}><span><TD>{MODE_META[m].label}</TD></span>
                <input className="input" name={`min-${m}`} inputMode="decimal" dir="ltr" disabled={!canEdit} placeholder={tr('Off')} value={mins[m] ?? ''} onChange={(e) => setMins({ ...mins, [m]: e.target.value })} /></label>
            ))}
          </div>
          {canEdit && <div><button type="submit" className="button" data-testid="minimum-save"><T>Save the minimums</T></button></div>}
        </form>
      </Card>
      {msg && <p className={msg.ok ? 'notice' : 'form-error'} role={msg.ok ? 'status' : 'alert'} data-testid="margin-msg" style={{ margin: 0 }}>{msg.text}</p>}
    </div>
  );
}
