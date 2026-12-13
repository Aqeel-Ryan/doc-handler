'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { dayWords, liveCheck, rateText, type FxData, type FxRate } from '@/lib/fx';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { InfoTip } from '@/components/ui/Notice';
import { T, useLang, useTr } from '@/components/T';

/** The exchange rates: the latest of each pair with its day, age and who entered it; a form to enter one; the history of each pair. Spot never fetches a rate. */
export function ExchangeRates({ data }: { data: FxData }) {
  const tr = useTr();
  const lang = useLang();
  const router = useRouter();
  const [form, setForm] = useState({ base: 'USD', quote: data.currencies.some((c) => c.code === 'QAR') ? 'QAR' : '', rate: '', asOf: data.today, note: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const check = liveCheck(form.base, form.quote, form.rate);
  const pairs = [...new Set(data.history.map((h) => `${h.base}>${h.quote}`))];

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const rate = Number(form.rate.trim().replace(',', '.'));
    if (!form.base || !form.quote || form.base === form.quote) return setMsg({ ok: false, text: tr('Choose two different currencies.') });
    if (form.rate.trim() === '' || !Number.isFinite(rate) || rate <= 0) return setMsg({ ok: false, text: tr('The rate must be a number more than zero.') });
    if (!form.asOf) return setMsg({ ok: false, text: tr('Give the day the rate is for, as a date.') });
    if (form.asOf > data.today) return setMsg({ ok: false, text: tr('The day the rate is for cannot be in the future.') });
    setBusy(true);
    const r = await apiFetch('/fx', json('POST', { base: form.base, quote: form.quote, rate, asOf: form.asOf, note: form.note.trim() || null })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg({ ok: false, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    setMsg({ ok: true, text: tr('Rate saved') });
    setForm({ ...form, rate: '', note: '' });
    router.refresh();
  }
  const age = (r: FxRate) => (r.ageDays === 0 ? tr('Today') : tr('{n|day} old', { n: r.ageDays }));
  const options = data.currencies.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>);

  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="fx-h" data-testid="fx">
        <div className="title-row"><h2 id="fx-h"><T>Latest rate of each pair</T></h2><InfoTip testId="fx-never-fetches"><T>Spot never fetches rates: you enter them.</T> <T>A price in a currency with no rate cannot be compared (it is not ranked).</T></InfoTip></div>
        <p className="small muted" style={{ margin: 0 }} data-testid="fx-limit"><T vars={{ n: data.maxAgeDays }}>{'A rate older than {n|day} shows a warning on the comparison and on the quotation draft; it still works. The Owner sets this limit in Settings.'}</T> <Link href="/settings" className="task-link"><T>Settings</T></Link></p>
        {data.latest.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="fx-empty"><T>No exchange rates yet: a price in another currency stays unpriced in the comparison.</T></p> : (
          <div className="table-wrap">
            <table className="stack-table" aria-label={tr('Exchange rates')} data-testid="fx-table">
              <thead><tr><th><T>Pair</T></th><th><T>Rate</T></th><th><T>As of</T></th><th><T>Age</T></th><th><T>State</T></th><th><T>Entered by</T></th><th><T>Note</T></th></tr></thead>
              <tbody>
                {data.latest.map((r) => (
                  <tr key={r.id} data-testid="fx-row" data-pair={`${r.base}>${r.quote}`} data-stale={r.stale ? 'yes' : 'no'}>
                    <td data-label={tr('Pair')}><b><Latin>{r.base} → {r.quote}</Latin></b></td>
                    <td data-label={tr('Rate')}><Latin>{r.base} 1 = {r.quote} {rateText(r.rate)}</Latin></td>
                    <td data-label={tr('As of')}><Latin>{dayWords(r.asOf, lang)}</Latin></td>
                    <td data-label={tr('Age')}>{age(r)}</td>
                    <td data-label={tr('State')}>{r.stale ? <StatusPill tone="need" icon="clock"><span data-testid="fx-stale"><T>Stale</T></span></StatusPill> : <StatusPill tone="ok" icon="check"><T>Current</T></StatusPill>}</td>
                    <td data-label={tr('Entered by')} dir="auto">{r.enteredBy ?? ''}</td>
                    <td data-label={tr('Note')} dir="auto">{r.note ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.canEdit && (
          <form className="stack" onSubmit={(e) => void save(e)} data-testid="fx-form">
            <h3><T>Enter a rate</T></h3>
            <div className="inline-form">
              <label className="field"><span><T>From</T></span><select className="input" name="fxBase" value={form.base} onChange={(e) => setForm({ ...form, base: e.target.value })}>{options}</select></label>
              <label className="field"><span><T>To</T></span><select className="input" name="fxQuote" value={form.quote} onChange={(e) => setForm({ ...form, quote: e.target.value })}><option value="">{tr('Choose a currency')}</option>{options}</select></label>
              <label className="field"><span><T>Rate</T></span><input className="input" name="fxRate" inputMode="decimal" dir="ltr" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></label>
              <label className="field"><span><T>As of (the day the rate is for)</T></span><input className="input" type="date" name="fxAsOf" dir="ltr" max={data.today} value={form.asOf} onChange={(e) => setForm({ ...form, asOf: e.target.value })} /></label>
              <label className="field"><span><T>Where it came from (optional)</T></span><input className="input" name="fxNote" maxLength={200} placeholder={tr('QCB 3 Dec')} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
            </div>
            <p className="small" style={{ margin: 0 }} data-testid="fx-check" aria-live="polite">{check ? <Latin>{check}</Latin> : <span className="muted"><T>Choose two currencies and type the rate to see it written out.</T></span>}</p>
            <div><button type="submit" className="button primary" data-testid="fx-save" disabled={busy}><Icon name="plus" /><T>Save the rate</T></button></div>
            <p className="small muted" style={{ margin: 0 }}><T>A rate is never changed. To correct one, enter it again for the same day: the latest entry wins, and the earlier one stays in the history.</T></p>
          </form>
        )}
        {msg && <p className={msg.ok ? 'notice' : 'form-error'} role={msg.ok ? 'status' : 'alert'} data-testid="fx-msg" style={{ margin: 0 }}>{msg.text}</p>}
      </Card>
      {pairs.length > 0 && (
        <Card as="section" className="section-card" aria-labelledby="fx-hist" data-testid="fx-history">
          <h2 id="fx-hist"><T>History</T></h2>
          {pairs.map((p) => {
            const [base, quote] = p.split('>');
            const rows = data.history.filter((h) => `${h.base}>${h.quote}` === p);
            return (
              <details key={p} data-testid="fx-history-pair" data-pair={p}>
                <summary><b><Latin>{base} → {quote}</Latin></b> <span className="muted"><T vars={{ n: rows.length }}>{'{n} entries'}</T></span></summary>
                <div className="table-wrap">
                  <table className="stack-table" aria-label={tr('Rate history')}>
                    <thead><tr><th><T>Rate</T></th><th><T>As of</T></th><th><T>Entered by</T></th><th><T>Entered on</T></th><th><T>Note</T></th><th><T>State</T></th></tr></thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} data-testid="fx-history-row">
                          <td data-label={tr('Rate')}><Latin>{rateText(r.rate)}</Latin></td>
                          <td data-label={tr('As of')}><Latin>{r.asOf}</Latin></td>
                          <td data-label={tr('Entered by')} dir="auto">{r.enteredBy ?? ''}</td>
                          <td data-label={tr('Entered on')}><Latin>{r.enteredAt.slice(0, 16).replace('T', ' ')}</Latin></td>
                          <td data-label={tr('Note')} dir="auto">{r.note ?? ''}</td>
                          <td data-label={tr('State')}>{r.replaced ? <span className="muted"><T>Replaced by a later entry for the same day</T></span> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            );
          })}
        </Card>
      )}
    </div>
  );
}
