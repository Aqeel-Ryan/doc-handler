'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Settings } from '@/lib/types';
import { Icon, Card } from '@/components/ui';
import { T, TD, useLang, useTr } from '@/components/T';
import { countryName } from '@/lib/rfq';
import { uiText } from '@/lib/tr';
import { MarkupNote } from '@/components/features/compare/MarkupNote';

const DAY_NAMES = [uiText('Sunday'), uiText('Monday'), uiText('Tuesday'), uiText('Wednesday'), uiText('Thursday'), uiText('Friday'), uiText('Saturday')];
const hhmm = (t: string) => t.slice(0, 5);

type Saved = { ok: boolean; text: string } | null;

function Result({ r }: { r: Saved }) {
  if (!r) return null;
  return <span className={`status-line ${r.ok ? 'ok' : 'bad'}`} role={r.ok ? 'status' : 'alert'}><Icon name={r.ok ? 'check' : 'alert'} size={18} />{r.text}</span>;
}

function Switch({ name, checked, onChange, disabled, title, hint }: { name: string; checked: boolean; onChange?: (v: boolean) => void; disabled?: boolean; title: string; hint?: string }) {
  return (
    <label className="switch-row">
      <span className="switch"><input type="checkbox" name={name} role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} /><i /></span>
      <span className="switch-text"><b>{title}</b>{hint && <span>{hint}</span>}</span>
    </label>
  );
}

/** The company's policy: what the Owner sets (docs/DECISIONS.md, role definitions). One Save for the plain fields; holidays save as they change. */
export function PolicyForm({ s, canEdit }: { s: Settings; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const ro = !canEdit;
  const [f, setF] = useState({
    unclaimedAlertHours: s.unclaimedAlertHours ?? 4,
    workingDays: s.workingDays, workingStart: hhmm(s.workingStart), workingEnd: hhmm(s.workingEnd), timezone: s.timezone,
    defaultMarginPct: s.defaultMarginPct == null ? '' : String(s.defaultMarginPct), rfqWaitHours: s.rfqWaitHours ?? 48, quoteCurrency: s.quoteCurrency ?? 'USD',
    fxMaxAgeDays: s.fxMaxAgeDays ?? 7, volumetricDivisor: s.volumetricDivisor ?? 6000,
    approvalMarkupPolicy: s.approvalMarkupPolicy ?? 'none', approvalWaitHours: s.approvalWaitHours ?? 4,
  });
  const defaultPct = f.defaultMarginPct.trim() === '' ? null : Number(f.defaultMarginPct.replace(',', '.'));
  const defaultOk = defaultPct == null || (Number.isFinite(defaultPct) && defaultPct >= 0 && defaultPct < 100);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  // payment terms: OPTIONAL, off by default; the policy fields exist only while the switch is on
  const [pt, setPt] = useState({
    enabled: s.paymentTermsEnabled === true, days: (s.paymentTermsStandardDays ?? [0, 7, 15, 30, 45, 60]).join(', '),
    maxDays: s.paymentTermsMaxDays ?? 0,
  });
  const setP = <K extends keyof typeof pt>(k: K, v: (typeof pt)[K]) => setPt((x) => ({ ...x, [k]: v }));
  const [saved, setSaved] = useState<Saved>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setSaved(null);
    const terms: Record<string, unknown> = { paymentTermsEnabled: pt.enabled };
    if (pt.enabled) {
      const days = pt.days.split(/[,;\s]+/).filter(Boolean).map(Number);
      if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) { setBusy(false); return setSaved({ ok: false, text: tr('Give the standard days as whole numbers from 0 to 365, separated by commas.') }); }
      Object.assign(terms, { paymentTermsStandardDays: days, paymentTermsMaxDays: Math.max(0, Math.trunc(pt.maxDays) || 0) });
    }
    if (!defaultOk) { setBusy(false); return setSaved({ ok: false, text: tr('Give the default markup as a number from 0 up to (not including) 100, or leave it empty.') }); }
    const body = { ...f, defaultMarginPct: defaultOk ? defaultPct : null, ...terms, quoteCurrency: f.quoteCurrency.trim().toUpperCase() };
    const r = await apiFetch('/settings/policy', json('PATCH', body));
    setBusy(false);
    if (!r.ok) return setSaved({ ok: false, text: await errorText(r) });
    setSaved({ ok: true, text: tr('Saved') });
    router.refresh();
  }

  const [holidays, setHolidays] = useState((s.holidays ?? []).map((h) => ({ day: h.day.slice(0, 10), note: h.note ?? '' })));
  const [hDay, setHDay] = useState('');
  const [hNote, setHNote] = useState('');
  const [hMsg, setHMsg] = useState<Saved>(null);
  async function putHolidays(next: Array<{ day: string; note: string }>) {
    setHMsg(null);
    const r = await apiFetch('/settings/holidays', json('PUT', next.map((h) => ({ day: h.day, note: h.note || undefined }))));
    if (!r.ok) return setHMsg({ ok: false, text: await errorText(r) });
    setHolidays(next); setHMsg({ ok: true, text: tr('Saved') });
    router.refresh();
  }

  // the company's own blocked-country list (decision 21): the Owner keeps it; each change saves at once and is audited with its before and after
  const lang = useLang();
  const [blocked, setBlocked] = useState<string[]>([...(s.blockedCountries ?? [])].sort());
  const [bCode, setBCode] = useState('');
  const [bMsg, setBMsg] = useState<Saved>(null);
  async function putBlocked(next: string[]): Promise<boolean> {
    setBMsg(null);
    const r = await apiFetch('/settings/policy', json('PATCH', { blockedCountries: next }));
    if (!r.ok) { setBMsg({ ok: false, text: await errorText(r) }); return false; }
    setBlocked(next); setBMsg({ ok: true, text: tr('Saved') });
    router.refresh();
    return true;
  }

  // round 4.4 (decision 67; the owner's order): "Prices on WhatsApp", off by default; one switch, saved at once and audited with its before and after
  const [prices, setPrices] = useState(s.whatsappPricesEnabled === true);
  const [pMsg, setPMsg] = useState<Saved>(null);
  async function putPrices(next: boolean) {
    setPMsg(null);
    const r = await apiFetch('/settings/policy', json('PATCH', { whatsappPricesEnabled: next }));
    if (!r.ok) return setPMsg({ ok: false, text: await errorText(r) });
    setPrices(next); setPMsg({ ok: true, text: tr('Saved') });
    router.refresh();
  }

  return (
    <div className="stack">
      <form onSubmit={save} className="stack" noValidate>
        <Card as="section" className="section-card" aria-labelledby="s-wait">
          <h2 id="s-wait"><T>Waiting times</T></h2>
          <label className="field"><span><T>Alert when an RFQ is unclaimed for (working hours)</T></span>
            <input className="input" name="unclaimedAlertHours" type="number" min={1} max={240} value={f.unclaimedAlertHours} disabled={ro} onChange={(e) => set('unclaimedAlertHours', Number(e.target.value))} />
            <span className="hint-text"><T>The coordinators are told once. Nobody else is.</T></span>
          </label>
        </Card>

        <Card as="section" className="section-card" aria-labelledby="s-hours">
          <h2 id="s-hours"><T>Working days and hours</T></h2>
          <p className="lead"><T>Waiting times and alerts count only these hours. Friday and Saturday are off to start with.</T></p>
          <fieldset className="days" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="visually-hidden"><T>Working days</T></legend>
            {DAY_NAMES.map((n, i) => (
              <label key={n} className="day-toggle">
                <input type="checkbox" checked={f.workingDays.includes(i)} disabled={ro} onChange={(e) => set('workingDays', (e.target.checked ? [...f.workingDays, i] : f.workingDays.filter((d) => d !== i)).sort())} />
                <span><TD>{n}</TD></span>
              </label>
            ))}
          </fieldset>
          <div className="row-2">
            <label className="field"><span><T>Starts</T></span><input className="input" type="time" name="workingStart" value={f.workingStart} disabled={ro} onChange={(e) => set('workingStart', e.target.value)} /></label>
            <label className="field"><span><T>Ends</T></span><input className="input" type="time" name="workingEnd" value={f.workingEnd} disabled={ro} onChange={(e) => set('workingEnd', e.target.value)} /></label>
          </div>
          <label className="field"><span><T>Time zone</T></span><input className="input" name="timezone" dir="ltr" value={f.timezone} disabled={ro} onChange={(e) => set('timezone', e.target.value)} /></label>
        </Card>

        <Card as="section" className="section-card" aria-labelledby="s-sales">
          <h2 id="s-sales"><T>Sales defaults</T></h2>
          <div className="row-2">
            <label className="field"><span><T>Default markup on cost (%)</T></span><input className="input" type="number" step="0.01" min={0} max={99.99} name="defaultMarginPct" value={f.defaultMarginPct} disabled={ro} onChange={(e) => set('defaultMarginPct', e.target.value)} /><span className="hint-text"><T>Leave empty for no default markup: then the markup is typed on every quotation.</T></span></label>
            <label className="field"><span><T>Wait for partner replies (hours)</T></span><input className="input" type="number" min={1} max={720} name="rfqWaitHours" value={f.rfqWaitHours} disabled={ro} onChange={(e) => set('rfqWaitHours', Number(e.target.value))} /></label>
            <label className="field"><span><T>Quotation currency</T></span><input className="input" name="quoteCurrency" dir="ltr" maxLength={3} value={f.quoteCurrency} disabled={ro} onChange={(e) => set('quoteCurrency', e.target.value)} /></label>
            <label className="field"><span><T>Warn when an exchange rate is older than (days)</T></span><input className="input" type="number" min={1} max={365} name="fxMaxAgeDays" value={f.fxMaxAgeDays} disabled={ro} onChange={(e) => set('fxMaxAgeDays', Number(e.target.value))} /></label>
            <label className="field"><span><T>Volumetric divisor (cm³ per kg)</T></span><input className="input" type="number" min={1000} max={20000} step={1} name="volumetricDivisor" dir="ltr" value={f.volumetricDivisor} disabled={ro} onChange={(e) => set('volumetricDivisor', Number(e.target.value))} /><span className="hint-text"><T>Air freight is charged on the greater of the actual weight and the volume divided by this number. 6000 is the usual value.</T></span></label>
          </div>
          <MarkupNote cost={1000} pct={defaultOk ? defaultPct : null} currency="" testId="default-markup-preview" />
        </Card>

        <Card as="section" className="section-card" aria-labelledby="s-appr" data-testid="approval-policy">
          <h2 id="s-appr"><T>When a manager's approval is needed</T></h2>
          <p className="lead"><T>Applies only while the Admin has switched Managers on and a coordinator has a manager. Approval itself arrives in a later round; this is the rule it will follow.</T></p>
          <label className="field"><span><T>Approve the markup on a quotation</T></span>
            <select className="input" name="approvalMarkupPolicy" value={f.approvalMarkupPolicy} disabled={ro} onChange={(e) => set('approvalMarkupPolicy', e.target.value as typeof f.approvalMarkupPolicy)}>
              <option value="none">{tr('Never')}</option>
              <option value="below_minimum">{tr('When the markup is below the minimum')}</option>
              <option value="always">{tr('Always')}</option>
            </select>
          </label>
          <label className="field" style={{ maxInlineSize: 260 }}><span><T>Remind the manager once after (working hours)</T></span>
            <input className="input" type="number" min={1} max={240} name="approvalWaitHours" value={f.approvalWaitHours} disabled={ro} onChange={(e) => set('approvalWaitHours', Number(e.target.value))} />
          </label>
        </Card>

        <Card as="section" className="section-card" aria-labelledby="s-terms" data-testid="payment-terms-settings">
          <h2 id="s-terms"><T>Payment terms</T></h2>
          <p className="lead"><T>Optional. While this is off there are no credit fields anywhere, nothing is required, and quotations and PDFs carry no payment terms.</T></p>
          <Switch name="paymentTermsEnabled" checked={pt.enabled} disabled={ro} onChange={(v) => setP('enabled', v)} title={tr('Offer payment terms on quotations')} hint={tr('The coordinator picks the terms on each quotation: nothing is pre-selected.')} />
          {pt.enabled && (
            <div className="stack" data-testid="payment-terms-policy">
              <label className="field"><span><T>Standard terms offered (days, separated by commas)</T></span>
                <input className="input" name="paymentTermsStandardDays" dir="ltr" value={pt.days} disabled={ro} onChange={(e) => setP('days', e.target.value)} />
                <span className="hint-text"><T>A coordinator picks credit days from this list, up to the days that customer may have.</T></span></label>
              <div className="row-2">
                <label className="field"><span><T>Most days a coordinator may offer a customer with no terms of their own</T></span>
                  <input className="input" type="number" min={0} max={365} name="paymentTermsMaxDays" value={pt.maxDays} disabled={ro} onChange={(e) => setP('maxDays', Number(e.target.value))} />
                  <span className="hint-text"><T>0 means no credit unless the Owner sets days on the customer record.</T></span></label>
              </div>
            </div>
          )}
        </Card>

        {canEdit ? (
          <div className="save-row">
            <button className="button primary" type="submit" disabled={busy}>{busy ? tr('Saving…') : tr('Save policy')}</button>
            <Result r={saved} />
          </div>
        ) : <div className="note-box"><Icon name="info" size={18} /><span><T>Only the Owner can change policy.</T></span></div>}
      </form>

      <Card as="section" className="section-card" aria-labelledby="s-wa-prices" data-testid="whatsapp-prices">
        <h2 id="s-wa-prices"><T>Prices on WhatsApp</T></h2>
        <p className="lead"><T>Off to start with. While it is off, no cost, markup or price is shown on the staff WhatsApp line, and a manager decides approvals in MARSA Spot from a link. When it is on, a manager may approve or decline by button on WhatsApp, and answers there may show prices.</T></p>
        <Switch name="whatsappPricesEnabled" checked={prices} disabled={ro} onChange={(v) => void putPrices(v)} title={tr('Allow prices on WhatsApp')} />
        <Result r={pMsg} />
      </Card>

      <Card as="section" className="section-card" aria-labelledby="s-safe" data-testid="blocked-countries">
        <h2 id="s-safe"><T>Blocked countries</T></h2>
        <p className="lead" style={{ margin: '0 0 8px' }}><T>This list is the company's own and is empty to start; the Owner keeps it. A route or party in a listed country opens a review.</T></p>
        {blocked.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="blocked-empty"><T>No countries are blocked.</T></p> : (
          <ul className="people-list" data-testid="blocked-list">
            {blocked.map((c) => (
              <li key={c} data-code={c}><span><b dir="ltr">{c}</b> <span dir="auto">{countryName(c, lang)}</span></span>
                {canEdit && <button type="button" className="button small" data-testid="blocked-remove" onClick={() => void putBlocked(blocked.filter((x) => x !== c))}><T>Remove</T></button>}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form className="inline-form" noValidate onSubmit={(e) => {
            e.preventDefault();
            const code = bCode.trim().toUpperCase();
            if (!/^[A-Z]{2}$/.test(code)) return setBMsg({ ok: false, text: tr('Give the two-letter country code, for example IR.') });
            if (blocked.includes(code)) return setBMsg({ ok: false, text: tr('That country is already on the list.') });
            void putBlocked([...blocked, code].sort()).then((ok) => { if (ok) setBCode(''); });
          }}>
            <label className="field"><span><T>Country code (two letters)</T></span><input className="input" name="blockedCode" dir="ltr" maxLength={2} value={bCode} onChange={(e) => setBCode(e.target.value)} data-testid="blocked-code" /></label>
            <button className="button" type="submit" data-testid="blocked-add"><Icon name="plus" /><T>Add country</T></button>
          </form>
        )}
        <Result r={bMsg} />
      </Card>

      <Card as="section" className="section-card" aria-labelledby="s-hol">
        <h2 id="s-hol"><T>Holidays</T></h2>
        <p className="lead"><T>Days the company is closed. Waiting times skip them.</T></p>
        {holidays.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No holidays yet.</T></p> : (
          <ul className="people-list">
            {holidays.map((h) => (
              <li key={h.day}><span><b dir="ltr">{h.day}</b> <span dir="auto">{h.note}</span></span>
                {canEdit && <button type="button" className="button small" onClick={() => putHolidays(holidays.filter((x) => x.day !== h.day))}><T>Remove</T></button>}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form className="inline-form" noValidate onSubmit={(e) => {
            e.preventDefault();
            if (!hDay) return setHMsg({ ok: false, text: tr('Choose a day.') });
            void putHolidays([...holidays.filter((x) => x.day !== hDay), { day: hDay, note: hNote.trim() }].sort((a, b) => a.day.localeCompare(b.day))).then(() => { setHDay(''); setHNote(''); });
          }}>
            <label className="field"><span><T>Day</T></span><input className="input" type="date" name="holidayDay" value={hDay} onChange={(e) => setHDay(e.target.value)} /></label>
            <label className="field"><span><T>Note (optional)</T></span><input className="input" name="holidayNote" dir="auto" value={hNote} onChange={(e) => setHNote(e.target.value)} /></label>
            <button className="button" type="submit"><Icon name="plus" /><T>Add holiday</T></button>
          </form>
        )}
        <Result r={hMsg} />
      </Card>
    </div>
  );
}
