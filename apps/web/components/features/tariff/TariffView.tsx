'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { MODE_META } from '@/lib/rfq';
import { money } from '@/lib/sourcing';
import { BASES, BASIS_WORDS, SIZES, type TariffRow } from '@/lib/tariff';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { T, TD, useTr, useTrD } from '@/components/T';
import { PlaceField, emptyPlace, type PlaceValue } from '@/components/features/places/PlaceField';

const MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as const;
const blank = { mode: 'FCL', size: '', label: '', amount: '', currency: 'USD', basis: 'per_container', from: '', to: '', note: '' };

/** The company's own charges at the destination. Everyone who works RFQs reads the table; the Owner adds, changes and removes lines (the API decides, the page only hides the controls). */
export function TariffView({ rows, canEdit, today }: { rows: TariffRow[]; canEdit: boolean; today: string }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState({ ...blank, from: today });
  const [place, setPlace] = useState<PlaceValue>(emptyPlace);
  const [editing, setEditing] = useState<TariffRow | null>(null);

  async function send(path: string, method: string, body?: unknown, ok?: string) {
    setMsg(null);
    const r = await apiFetch(path, json(method, body)).catch(() => null);
    if (!r) { setMsg({ ok: false, text: tr('The service is not answering. Try again in a moment.') }); return false; }
    if (!r.ok) { setMsg({ ok: false, text: await errorText(r) }); return false; }
    if (ok) setMsg({ ok: true, text: ok });
    router.refresh();
    return true;
  }
  function reset() { setForm({ ...blank, from: today }); setPlace(emptyPlace); setEditing(null); }
  function edit(r: TariffRow) {
    setEditing(r); setMsg(null);
    setForm({ mode: r.mode, size: r.equipmentKey ?? '', label: r.label, amount: String(r.amount), currency: r.currency, basis: r.basis, from: r.validFrom, to: r.validTo ?? '', note: r.note ?? '' });
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(form.amount);
    if (!form.label.trim()) return setMsg({ ok: false, text: tr('Say what the charge is.') });
    if (form.amount.trim() === '' || !Number.isFinite(amount) || amount <= 0) return setMsg({ ok: false, text: tr('The amount must be more than zero.') });
    if (!/^[A-Za-z]{3}$/.test(form.currency.trim())) return setMsg({ ok: false, text: tr('The currency is a 3-letter code such as USD or QAR.') });
    if (!form.from) return setMsg({ ok: false, text: tr('Give the first day the charge applies.') });
    const body = { label: form.label.trim(), amount, currency: form.currency.trim().toUpperCase(), basis: form.basis, equipmentKey: form.mode === 'FCL' && form.size ? form.size : null, validFrom: form.from, validTo: form.to || null, note: form.note.trim() || null };
    if (editing) { if (await send(`/tariff/${encodeURIComponent(editing.id)}`, 'PATCH', body, tr('Tariff line saved'))) reset(); return; }
    if (!place.locode) return setMsg({ ok: false, text: tr('Choose the destination place first.') });
    if (await send('/tariff', 'POST', { ...body, locode: place.locode, mode: form.mode }, tr('Tariff line added'))) reset();
  }
  const when = (r: TariffRow) => (r.validTo ? tr('{from} to {to}', { from: r.validFrom, to: r.validTo }) : tr('from {from}', { from: r.validFrom }));
  const expired = (r: TariffRow) => r.validTo != null && r.validTo < today;
  const kind = form.mode in MODE_META ? MODE_META[form.mode as keyof typeof MODE_META].place : 'sea';

  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="tf-h" data-testid="tariff">
        <h2 id="tf-h"><T>Our charges at the destination</T></h2>
        <p className="lead"><T>These are the company’s own charges at the destination place, by mode, container size and basis. When a partner does not price the destination and it is ours to pay, the comparison uses these lines and says “our tariff”. A partner’s own destination charges always win. The quotation shows only the total.</T></p>
        {!canEdit && <p className="note-box" data-testid="tariff-readonly"><Icon name="lock" /><span><T>Only the Owner can change the destination tariff.</T></span></p>}
        {rows.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="tariff-empty"><T>No tariff lines yet: a destination nobody priced stays unpriced in the comparison.</T></p> : (
          <div className="table-wrap">
            <table className="stack-table" aria-label={tr('Destination tariff')} data-testid="tariff-table">
              <thead><tr><th><T>Place</T></th><th><T>Mode</T></th><th><T>Size</T></th><th><T>Charge</T></th><th><T>Amount</T></th><th><T>Basis</T></th><th><T>Valid</T></th><th><T>Note</T></th><th><T>State</T></th>{canEdit && <th><span className="visually-hidden"><T>Actions</T></span></th>}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-testid="tariff-row" data-label-text={r.label}>
                    <td data-label={tr('Place')} dir="auto">{r.placeName ?? ''} <Latin>({r.locode})</Latin></td>
                    <td data-label={tr('Mode')}><Latin>{r.mode}</Latin></td>
                    <td data-label={tr('Size')}>{r.equipmentKey ? <Latin>{r.equipmentKey}</Latin> : <span className="muted"><T>Any size</T></span>}</td>
                    <td data-label={tr('Charge')} dir="auto">{r.label}</td>
                    <td data-label={tr('Amount')}><b><Latin>{r.currency} {money(r.amount)}</Latin></b></td>
                    <td data-label={tr('Basis')}><TD>{BASIS_WORDS[r.basis] ?? r.basis}</TD></td>
                    <td data-label={tr('Valid')}><Latin>{when(r)}</Latin></td>
                    <td data-label={tr('Note')} dir="auto">{r.note ?? ''}</td>
                    <td data-label={tr('State')}>{!r.active ? <StatusPill tone="neutral" icon="pause"><T>Off</T></StatusPill> : expired(r) ? <StatusPill tone="neutral" icon="clock"><T>Expired</T></StatusPill> : <StatusPill tone="ok" icon="check"><T>On</T></StatusPill>}</td>
                    {canEdit && (
                      <td className="action-col">
                        <button type="button" className="button small" data-testid="tariff-edit" onClick={() => edit(r)}><T>Edit</T></button>{' '}
                        <button type="button" className="button small" data-testid="tariff-toggle" onClick={() => void send(`/tariff/${encodeURIComponent(r.id)}`, 'PATCH', { active: !r.active })}>{r.active ? <T>Switch off</T> : <T>Switch on</T>}</button>{' '}
                        <button type="button" className="button small danger" data-testid="tariff-delete" onClick={() => void send(`/tariff/${encodeURIComponent(r.id)}`, 'DELETE')}><Icon name="trash" size={16} /><T>Remove</T></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canEdit && (
          <form className="stack" onSubmit={(e) => void save(e)} data-testid="tariff-form">
            <h3>{editing ? <T>Change a line</T> : <T>Add a line</T>}</h3>
            {editing ? (
              <p className="small" style={{ margin: 0 }} data-testid="tariff-editing" dir="auto"><T vars={{ place: `${editing.placeName ?? ''} (${editing.locode})`, mode: editing.mode }}>{'The place and mode stay as they are: {place}, {mode}. To change them, remove the line and add a new one.'}</T></p>
            ) : (
              <PlaceField label={tr('Destination place')} name="tariffPlace" kind={kind} value={place} onChange={setPlace} />
            )}
            <div className="inline-form">
              {!editing && (
                <label className="field"><span><T>Mode</T></span>
                  <select className="input" name="tariffMode" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value, size: e.target.value === 'FCL' ? form.size : '' })}>
                    {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select></label>
              )}
              {form.mode === 'FCL' && (
                <label className="field"><span><T>Container size</T></span>
                  <select className="input" name="tariffSize" value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })}>
                    <option value="">{tr('Any size')}</option>{SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select></label>
              )}
              <label className="field"><span><T>Charge</T></span><input className="input" name="tariffLabel" maxLength={120} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></label>
              <label className="field"><span><T>Amount</T></span><input className="input" name="tariffAmount" inputMode="decimal" dir="ltr" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
              <label className="field"><span><T>Currency</T></span><input className="input" name="tariffCurrency" maxLength={3} dir="ltr" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} /></label>
              <label className="field"><span><T>Basis</T></span>
                <select className="input" name="tariffBasis" value={form.basis} onChange={(e) => setForm({ ...form, basis: e.target.value })}>
                  {BASES.map((b) => <option key={b} value={b}>{trd(BASIS_WORDS[b]!)}</option>)}
                </select></label>
              <label className="field"><span><T>Valid from</T></span><input className="input" type="date" name="tariffFrom" dir="ltr" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
              <label className="field"><span><T>Valid to (optional)</T></span><input className="input" type="date" name="tariffTo" dir="ltr" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
              <label className="field"><span><T>Note</T></span><input className="input" name="tariffNote" maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
            </div>
            <div>
              <button type="submit" className="button primary" data-testid="tariff-save"><Icon name={editing ? 'check' : 'plus'} />{editing ? <T>Save the line</T> : <T>Add the line</T>}</button>
              {editing && <> <button type="button" className="button" data-testid="tariff-cancel" onClick={reset}><T>Cancel</T></button></>}
            </div>
          </form>
        )}
      </Card>
      {msg && <p className={msg.ok ? 'notice' : 'form-error'} role={msg.ok ? 'status' : 'alert'} data-testid="tariff-msg" style={{ margin: 0 }}>{msg.text}</p>}
    </div>
  );
}
