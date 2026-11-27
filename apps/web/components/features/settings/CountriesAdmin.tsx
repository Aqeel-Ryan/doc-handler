'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

type Val = string | number | boolean | string[] | null;
interface Field { value: Val; source: string; as_of: string | null }
export interface CountryRow { country: string; name: string; enabled: boolean; has_template: boolean; profile: { version: number; fields: Record<string, Field>; created_by: string; created_at: string } | null; tariff_edition: { name: string; effective_from: string | null } | null }
export interface EditionRow { id: string; name: string; source: string; country: string | null; legacy: boolean; effective_from: string | null; effective_to: string | null; line_count: number }
const show = (v: Val) => (Array.isArray(v) ? v.join(', ') : v === null ? '' : String(v));
const parse = (text: string, was: Val): Val => (Array.isArray(was) ? text.split(',').map((x) => x.trim()).filter(Boolean) : typeof was === 'number' ? (text.trim() === '' ? null : Number(text)) : typeof was === 'boolean' ? text === 'true' : text === '' ? null : text);

/** The Owner's customs countries: turn a country on (its rules start from MARSA's template, every value marked unconfirmed), and edit them. An edit is a new version. */
export function CountriesAdmin({ countries, editions }: { countries: CountryRow[]; editions: EditionRow[] }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Record<string, Record<string, Field & { text: string }>>>({});
  async function call(path: string, method: string, body: unknown, ok?: string) {
    setBusy(true); setErr(null); setMsg(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    if (ok) setMsg(ok);
    router.refresh();
  }
  const fieldsOf = (c: CountryRow) => draft[c.country] ?? Object.fromEntries(Object.entries(c.profile?.fields ?? {}).map(([k, f]) => [k, { ...f, text: show(f.value) }]));
  const edit = (c: CountryRow, k: string, patch: Partial<Field & { text: string }>) => setDraft((d) => ({ ...d, [c.country]: { ...fieldsOf(c), [k]: { ...fieldsOf(c)[k]!, ...patch } } }));
  const save = (c: CountryRow) => call(`/customs/countries/${c.country}/profile`, 'POST', { fields: Object.fromEntries(Object.entries(fieldsOf(c)).map(([k, f]) => [k, { value: parse(f.text, c.profile?.fields[k]?.value ?? null), source: f.source, as_of: f.as_of }])), note: null }, tr('Saved as a new version.'));
  const label = (k: string) => k.replace(/_/g, ' ');
  return (
    <div className="stack">
      {msg && <p className="small" role="status">{msg}</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
      <p className="secondary"><T>Turn on the countries your company clears goods in. Only a turned-on country’s rules are used: for any other country, MARSA says "No rules configured" and applies nothing. The values below are a starting point, marked as not confirmed: check them with the authority and enter the source and date. A change applies to new worksheets; one already prepared keeps the version it was prepared under.</T></p>
      {countries.map((c) => (
        <Card key={c.country} className="card-pad" data-testid="country-card" data-country={c.country} data-enabled={c.enabled}>
          <div className="actions" style={{ justifyContent: 'space-between' }}>
            <h2 className="card-title" style={{ margin: 0 }} dir="auto">{c.name}</h2>
            <label className="check"><input type="checkbox" checked={c.enabled} disabled={busy} onChange={(e) => call(`/customs/countries/${c.country}`, 'PUT', { enabled: e.target.checked })} data-testid={`enable-${c.country}`} /> <T>On</T></label>
          </div>
          {c.enabled && c.profile && (
            <>
              <p className="small muted">{tr('Version {n}', { n: String(c.profile.version) })}{c.tariff_edition ? ` · ${c.tariff_edition.name}` : ` · ${tr('no tariff loaded for this country')}`}</p>
              <table><thead><tr><th><T>Rule</T></th><th><T>Value</T></th><th><T>Source</T></th><th><T>Date</T></th></tr></thead>
                <tbody>{Object.entries(fieldsOf(c)).map(([k, f]) => (
                  <tr key={k}>
                    <td>{label(k)}</td>
                    <td><input className="input" value={f.text} onChange={(e) => edit(c, k, { text: e.target.value })} aria-label={label(k)} dir="auto" /></td>
                    <td><input className="input" value={f.source} onChange={(e) => edit(c, k, { source: e.target.value })} aria-label={tr('Source')} dir="auto" /></td>
                    <td><input className="input" value={f.as_of ?? ''} onChange={(e) => edit(c, k, { as_of: e.target.value || null })} aria-label={tr('Date')} dir="ltr" placeholder="2026-01-31" /></td>
                  </tr>))}</tbody></table>
              <div className="actions" style={{ marginBlockStart: 8 }}><button className="button primary" disabled={busy || !draft[c.country]} onClick={() => save(c)} data-testid={`save-profile-${c.country}`}><T>Save as a new version</T></button></div>
            </>
          )}
        </Card>
      ))}
      <Card className="card-pad" data-testid="tariff-editions">
        <h2 className="card-title"><T>Tariffs loaded</T></h2>
        <table><thead><tr><th><T>Country</T></th><th><T>Edition</T></th><th><T>From</T></th><th><T>To</T></th><th><T>Lines</T></th></tr></thead>
          <tbody>{editions.map((e) => <tr key={e.id}><td>{e.country ?? '—'}</td><td dir="auto">{e.legacy ? tr('GCC – source unknown, imported before versioning') : e.name}</td><td>{e.effective_from ?? '—'}</td><td>{e.effective_to ?? '—'}</td><td>{e.legacy ? '—' : e.line_count}</td></tr>)}</tbody></table>
        <p className="small muted"><T>Official tariffs are loaded by MARSA from the authority’s file, with its source and the date it takes effect.</T></p>
      </Card>
    </div>
  );
}
