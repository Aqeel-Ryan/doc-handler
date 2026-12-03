'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Settings } from '@/lib/types';
import { Icon, Card, Latin } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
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

/** Company settings. The Owner edits; everyone else reads. One Save for the plain fields; domains and holidays save as they change. */
export function SettingsForm({ s, canEdit }: { s: Settings; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const ro = !canEdit;
  const [f, setF] = useState({
    rfqVisibility: s.rfqVisibility, commonMailboxAddress: s.commonMailboxAddress ?? '', unclaimedAlertHours: s.unclaimedAlertHours,
    workingDays: s.workingDays, workingStart: hhmm(s.workingStart), workingEnd: hhmm(s.workingEnd), timezone: s.timezone,
    defaultMarginPct: s.defaultMarginPct, rfqWaitHours: s.rfqWaitHours, quoteCurrency: s.quoteCurrency, quoteValidDays: s.quoteValidDays,
    fxMaxAgeDays: s.fxMaxAgeDays, volumetricDivisor: s.volumetricDivisor, sanctionsMaxAgeDays: s.sanctionsMaxAgeDays, coordinatorsMayClear: s.coordinatorsMayClear, mfaRequired: s.mfaRequired, mailViaGateway: s.mailViaGateway,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const [saved, setSaved] = useState<Saved>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setSaved(null);
    const body = { ...f, commonMailboxAddress: f.commonMailboxAddress.trim() === '' ? null : f.commonMailboxAddress.trim().toLowerCase(), quoteCurrency: f.quoteCurrency.trim().toUpperCase() };
    const r = await apiFetch('/settings', json('PATCH', body));
    setBusy(false);
    if (!r.ok) return setSaved({ ok: false, text: await errorText(r) });
    setSaved({ ok: true, text: tr('Saved') });
    router.refresh();
  }

  const [domain, setDomain] = useState('');
  const [domainMsg, setDomainMsg] = useState<Saved>(null);
  async function addDomain(e: React.FormEvent) {
    e.preventDefault();
    const d = domain.trim().toLowerCase();
    if (!d) return setDomainMsg({ ok: false, text: tr('Type a company domain, for example yourcompany.com.') });
    setDomainMsg(null);
    const r = await apiFetch('/settings/domains', json('POST', { domain: d }));
    if (r.status === 422) return setDomainMsg({ ok: false, text: tr('That is a public webmail domain, not a company one. Add your own company domain.') });
    if (!r.ok) return setDomainMsg({ ok: false, text: await errorText(r) });
    setDomain(''); setDomainMsg({ ok: true, text: tr('Added') });
    router.refresh();
  }
  async function removeDomain(id: string) {
    const r = await apiFetch(`/settings/domains/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!r.ok) return setDomainMsg({ ok: false, text: await errorText(r) });
    router.refresh();
  }

  const [holidays, setHolidays] = useState(s.holidays.map((h) => ({ day: h.day.slice(0, 10), note: h.note ?? '' })));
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

  return (
    <div className="stack">
      <form onSubmit={save} className="stack" noValidate>
        <Card as="section" className="section-card" aria-labelledby="s-vis">
          <h2 id="s-vis"><T>Who sees which RFQs</T></h2>
          <label className="field"><span><T>Visibility</T></span>
            <select className="input" name="rfqVisibility" value={f.rfqVisibility} disabled={ro} onChange={(e) => set('rfqVisibility', e.target.value)}>
              <option value="own_and_unassigned">{tr('Each coordinator sees their own RFQs and the unassigned ones')}</option>
              <option value="all">{tr('Every coordinator sees every RFQ')}</option>
            </select>
            <span className="hint-text"><T>The Owner always sees all of them. A coordinator cannot open an RFQ they may not see.</T></span>
          </label>
          <label className="field"><span><T>Common mailbox address</T></span>
            <input className="input" name="commonMailboxAddress" type="email" dir="ltr" value={f.commonMailboxAddress} disabled={ro} placeholder={tr('rfq@yourcompany.com')} onChange={(e) => set('commonMailboxAddress', e.target.value)} />
            <span className="hint-text"><T>The shared address customers write to. Connect its mailbox on the Mailboxes page. Spot only reads it and never sends from it.</T></span>
          </label>
          <label className="field"><span><T>Alert when an RFQ is unclaimed for (working hours)</T></span>
            <input className="input" name="unclaimedAlertHours" type="number" min={1} max={240} value={f.unclaimedAlertHours} disabled={ro} onChange={(e) => set('unclaimedAlertHours', Number(e.target.value))} />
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
            <label className="field"><span><T>Default markup on cost (%)</T></span><input className="input" type="number" step="0.01" min={0} max={99.99} name="defaultMarginPct" value={f.defaultMarginPct} disabled={ro} onChange={(e) => set('defaultMarginPct', Number(e.target.value))} /></label>
            <label className="field"><span><T>Wait for partner replies (hours)</T></span><input className="input" type="number" min={1} max={720} name="rfqWaitHours" value={f.rfqWaitHours} disabled={ro} onChange={(e) => set('rfqWaitHours', Number(e.target.value))} /></label>
            <label className="field"><span><T>Quotation currency</T></span><input className="input" name="quoteCurrency" dir="ltr" maxLength={3} value={f.quoteCurrency} disabled={ro} onChange={(e) => set('quoteCurrency', e.target.value)} /></label>
            <label className="field"><span><T>Quotation valid for (days)</T></span><input className="input" type="number" min={1} max={365} name="quoteValidDays" value={f.quoteValidDays} disabled={ro} onChange={(e) => set('quoteValidDays', Number(e.target.value))} /></label>
            <label className="field"><span><T>Warn when an exchange rate is older than (days)</T></span><input className="input" type="number" min={1} max={365} name="fxMaxAgeDays" value={f.fxMaxAgeDays} disabled={ro} onChange={(e) => set('fxMaxAgeDays', Number(e.target.value))} /></label>
            <label className="field"><span><T>Volumetric divisor (cm³ per kg)</T></span><input className="input" type="number" min={1000} max={20000} step={1} name="volumetricDivisor" dir="ltr" value={f.volumetricDivisor} disabled={ro} onChange={(e) => set('volumetricDivisor', Number(e.target.value))} /><span className="hint-text"><T>Air freight is charged on the greater of the actual weight and the volume divided by this number. 6000 is the usual value.</T></span></label>
          </div>
          <MarkupNote cost={1000} pct={Number.isFinite(f.defaultMarginPct) && f.defaultMarginPct >= 0 && f.defaultMarginPct < 100 ? f.defaultMarginPct : null} currency="" testId="default-markup-preview" />
          <Switch name="paymentTermsEnabled" checked={false} disabled title={tr('Payment terms on quotations')} hint={tr('Off. Payment terms arrive in a later round.')} />
        </Card>

        <Card as="section" className="section-card" aria-labelledby="s-safe">
          <h2 id="s-safe"><T>Safety checks</T></h2>
          <label className="field"><span><T>Sanctions lists are too old after (days)</T></span><input className="input" type="number" min={1} max={365} name="sanctionsMaxAgeDays" value={f.sanctionsMaxAgeDays} disabled={ro} onChange={(e) => set('sanctionsMaxAgeDays', Number(e.target.value))} /></label>
          <Switch name="coordinatorsMayClear" checked={f.coordinatorsMayClear} disabled={ro} onChange={(v) => set('coordinatorsMayClear', v)} title={tr('Coordinators may clear a sanctions hit')} hint={tr('Off, only the Owner and the people the Owner names as sanctions reviewers can clear one.')} />
          <div>
            <b><T>Blocked countries</T></b>
            <p className="lead" style={{ margin: '4px 0 8px' }}><T>This list is the company's own and is empty to start. A route or party in a listed country opens a review. Editing the list arrives in a later round.</T></p>
            {s.blockedCountries.length > 0 && <ul className="tag-list">{s.blockedCountries.map((c) => <li key={c}><Latin>{c}</Latin></li>)}</ul>}
          </div>
        </Card>

        <Card as="section" className="section-card" aria-labelledby="s-sign">
          <h2 id="s-sign"><T>Sign-in and mail</T></h2>
          <Switch name="mfaRequired" checked={f.mfaRequired} disabled={ro} onChange={(v) => set('mfaRequired', v)} title={tr('Require two-step sign-in for everyone')} hint={tr('Each person is asked on their Account page to set it up. Nobody is stopped from signing in.')} />
          <label className="check-row">
            <input type="checkbox" name="mailViaGateway" checked={f.mailViaGateway} disabled={ro} onChange={(e) => set('mailViaGateway', e.target.checked)} />
            <span><b><T>Our mail arrives through a mail gateway</T></b><br /><span className="small muted"><T>Tick this if a gateway sits in front of your mailboxes. Spot then cannot tell who really sent a mail, so mail from inside the company goes to a person.</T></span></span>
          </label>
        </Card>

        {canEdit ? (
          <div className="save-row">
            <button className="button primary" type="submit" disabled={busy}>{busy ? tr('Saving…') : tr('Save settings')}</button>
            <Result r={saved} />
          </div>
        ) : <div className="note-box"><Icon name="info" size={18} /><span><T>Only the Owner can change settings.</T></span></div>}
      </form>

      <Card as="section" className="section-card" aria-labelledby="s-dom">
        <h2 id="s-dom"><T>Company domains</T></h2>
        <p className="lead"><T>Mail from these domains counts as mail from inside your company. A public webmail domain such as gmail.com is refused.</T></p>
        {s.domains.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No company domains yet.</T></p> : (
          <ul className="tag-list" data-testid="domains">
            {s.domains.map((d) => (
              <li key={d.id}><span dir="ltr">{d.domain}</span>
                {canEdit && <button type="button" className="button" aria-label={tr('Remove {domain}', { domain: d.domain })} onClick={() => removeDomain(d.id)}><Icon name="x" size={16} /></button>}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form className="inline-form" onSubmit={addDomain} noValidate>
            <label className="field"><span><T>Add a domain</T></span><input className="input" name="domain" dir="ltr" value={domain} placeholder={tr('yourcompany.com')} onChange={(e) => setDomain(e.target.value)} /></label>
            <button className="button" type="submit"><Icon name="plus" /><T>Add domain</T></button>
          </form>
        )}
        <Result r={domainMsg} />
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
