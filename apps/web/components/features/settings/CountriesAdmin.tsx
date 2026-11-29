'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

type Val = string | number | boolean | string[] | null;
interface Field { value: Val; source: string; as_of: string | null }
export interface CountryRow { regions?: Array<{ key: string; name: string; profile: { version: number; fields: Record<string, Field> } | null }>; country: string; name: string; enabled: boolean; has_template: boolean; profile: { version: number; fields: Record<string, Field>; created_by: string; created_at: string } | null; tariff_edition: { name: string; effective_from: string | null } | null }
export interface EditionRow { id: string; name: string; source: string; country: string | null; legacy: boolean; effective_from: string | null; effective_to: string | null; line_count: number }
const show = (v: Val) => (Array.isArray(v) ? v.join(', ') : v === null ? '' : String(v));
/** The fields a profile can hold (the same list as packages/kernel/src/country-profile.ts), so one that is not there yet can be entered. */
const KEYS: Array<[string, 'text' | 'number' | 'text_list']> = [['system_name', 'text'], ['tariff_code_length', 'number'], ['duty_base', 'text'], ['customs_currency', 'text'], ['import_vat_percent', 'number'], ['deemed_insurance_when_not_insured', 'text'], ['pre_filing_deadline_hours', 'number'], ['required_documents_import', 'text_list'], ['required_documents_export', 'text_list'], ['required_documents_transit', 'text_list'], ['controlled_code_prefixes', 'text_list'], ['broker_authorisation_required', 'text'], ['document_pack_days_before_eta', 'number'], ['declaration_target_hours_before_arrival', 'number'], ['manifest_hours_before_arrival_far', 'number'], ['manifest_hours_before_arrival_near', 'number'], ['near_origin_countries', 'text_list'], ['guarantee_regimes', 'text_list'], ['bloc_name', 'text'], ['timezone', 'text'], ['pre_filing_warning_lead_hours', 'number'], ['vat_number_pattern', 'text'], ['status_age_rules', 'text_list'], ['bloc_countries', 'text_list'], ['conformity_scheme', 'text'], ['conformity_required_from', 'text'], ['conformity_shipment_doc', 'text'], ['conformity_product_doc', 'text'], ['conformity_authority_pattern', 'text'], ['manifest_task_starts_hours_before_arrival', 'number'], ['manifest_escalation_hours_before_arrival', 'number'], ['document_escalation_days_before_eta', 'number'], ['reexport_alert_days', 'text_list'], ['gcc_origin_rule_text', 'text'], ['gcc_duty_paid_rule_text', 'text'], ['required_documents_bonded_entry', 'text_list'], ['required_documents_bonded_release', 'text_list'], ['required_documents_re_export', 'text_list'], ['required_documents_temporary_admission', 'text_list'], ['required_documents_free_zone_entry', 'text_list'], ['required_documents_free_zone_release', 'text_list'], ['estimate_tolerance_percent', 'number'], ['arabic_description_required', 'text'], ['permit_authorities', 'text_list'], ['inspection_lanes', 'text_list'], ['weekend_days', 'text_list']];
const KIND: Record<string, string> = Object.fromEntries(KEYS);
const parse = (key: string, text: string, was: Val): Val => {
  const kind = KIND[key] ?? (Array.isArray(was) ? 'text_list' : typeof was === 'number' ? 'number' : 'text');
  if (kind === 'text_list' || kind === 'list') return text.split(',').map((x) => x.trim()).filter(Boolean);
  if (kind === 'number') return text.trim() === '' ? null : Number(text);
  return text.trim() === '' ? null : (key === 'deemed_insurance_when_not_insured' && Number.isFinite(Number(text)) ? Number(text) : text);
};

/** The Owner's customs countries: turn a country on (its rules start from MARSA's template, every value marked unconfirmed), and edit them. An edit is a new version. */
type Unit = { id: string; country: string; region: string; name: string; profile: { version: number; fields: Record<string, Field> } | null };
const unitsOf = (c: CountryRow): Unit[] => [{ id: c.country, country: c.country, region: '', name: c.name, profile: c.profile }, ...(c.regions ?? []).map((r) => ({ id: `${c.country}:${r.key}`, country: c.country, region: r.key, name: r.name, profile: r.profile }))];

export function CountriesAdmin({ countries, editions, fourEyes }: { countries: CountryRow[]; editions: EditionRow[]; fourEyes: boolean }) {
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
  const fieldsOf = (c: Unit) => draft[c.id] ?? Object.fromEntries([...KEYS.map(([k]) => k), ...Object.keys(c.profile?.fields ?? {})].filter((k, i, a) => a.indexOf(k) === i).map((k) => { const f = c.profile?.fields[k]; return [k, { value: f?.value ?? null, source: f?.source ?? '', as_of: f?.as_of ?? null, text: show(f?.value ?? null) }]; }));
  const edit = (c: Unit, k: string, patch: Partial<Field & { text: string }>) => setDraft((d) => ({ ...d, [c.id]: { ...fieldsOf(c), [k]: { ...fieldsOf(c)[k]!, ...patch } } }));
  const save = (c: Unit) => call(`/customs/countries/${c.country}/profile${c.region ? `?region=${c.region}` : ''}`, 'POST', { fields: Object.fromEntries(Object.entries(fieldsOf(c)).filter(([k, f]) => f.text.trim() !== '' || c.profile?.fields[k]).map(([k, f]) => [k, { value: parse(k, f.text, c.profile?.fields[k]?.value ?? null), source: f.source, as_of: f.as_of }])), note: null }, tr('Saved as a new version.'));
  const LABEL: Record<string, string> = {
    system_name: tr('National customs system'), tariff_code_length: tr('Tariff code length'), duty_base: tr('Duty base'), customs_currency: tr('Customs currency'), import_vat_percent: tr('Import VAT rate (%)'),
    deemed_insurance_when_not_insured: tr('Deemed insurance when not insured'), pre_filing_deadline_hours: tr('Pre-filing deadline (hours before arrival)'), required_documents_import: tr('Required documents: import'),
    required_documents_export: tr('Required documents: export'), required_documents_transit: tr('Required documents: transit'), controlled_code_prefixes: tr('Dual-use and controlled goods: code prefixes'), broker_authorisation_required: tr('A broker authorisation is required to clear for a customer'), document_pack_days_before_eta: tr('Documents complete this many days before arrival'), declaration_target_hours_before_arrival: tr('Target: declaration submitted this many hours before arrival'), manifest_hours_before_arrival_far: tr('The manifest exists this many hours before arrival (distant origins)'), manifest_hours_before_arrival_near: tr('The manifest exists this many hours before arrival (nearby origins)'), near_origin_countries: tr('Nearby origin countries'), guarantee_regimes: tr('Regimes that need a guarantee'), bloc_name: tr('Customs bloc name'), timezone: tr('Time zone'), pre_filing_warning_lead_hours: tr('Warn this many hours before the pre-filing deadline'), vat_number_pattern: tr('VAT number format'), status_age_rules: tr('Status-age escalation rules'), bloc_countries: tr('Countries of the customs bloc'), conformity_scheme: tr('Conformity scheme'), conformity_required_from: tr('Conformity certificate required from'), conformity_shipment_doc: tr('Conformity: shipment certificate document type'), conformity_product_doc: tr('Conformity: product certificate document type'), conformity_authority_pattern: tr('Conformity: which tariff permit authorities need the product certificate'), manifest_task_starts_hours_before_arrival: tr('Manifest task: daily from this many hours before arrival'), manifest_escalation_hours_before_arrival: tr('Manifest task: escalate to the Owners this many hours before arrival'), document_escalation_days_before_eta: tr('Missing documents: escalate this many days before arrival'), reexport_alert_days: tr('Re-export reminders (days before the date)'), gcc_origin_rule_text: tr('GCC origin: the conditions that apply (value added and so on)'), gcc_duty_paid_rule_text: tr('Goods already duty-paid on first entry in another GCC state: the rule'), required_documents_bonded_entry: tr('Required documents: bonded entry'), required_documents_bonded_release: tr('Required documents: bonded release'), required_documents_re_export: tr('Required documents: re-export'), required_documents_temporary_admission: tr('Required documents: temporary admission'), required_documents_free_zone_entry: tr('Required documents: free-zone entry'), required_documents_free_zone_release: tr('Required documents: free-zone release'), estimate_tolerance_percent: tr('How far the duty paid may be from the estimate (%)'), arabic_description_required: tr('Every goods line needs an Arabic description'), permit_authorities: tr('Permit authorities'), inspection_lanes: tr('Inspection lanes'), weekend_days: tr('Working week: weekend days'),
  };
  const label = (k: string) => LABEL[k] ?? k.replace(/_/g, ' ');
  return (
    <div className="stack">
      {msg && <p className="small" role="status">{msg}</p>}
      <Card className="card-pad"><label className="check"><input type="checkbox" checked={fourEyes} disabled={busy} onChange={(e) => call('/customs/settings', 'PUT', { four_eyes: e.target.checked })} data-testid="four-eyes" /> <T>The person who prepared a declaration cannot approve or file it (four-eyes)</T></label></Card>
      {err && <p className="form-error" role="alert">{err}</p>}
      <p className="secondary"><T>Turn on the countries your company clears goods in. Only a turned-on country’s rules are used: for any other country, MARSA says "No rules configured" and applies nothing. The values below are a starting point, marked as not confirmed: check them with the authority and enter the source and date. A change applies to new worksheets; one already prepared keeps the version it was prepared under.</T></p>
      {countries.map((c) => (
        <Card key={c.country} className="card-pad" data-testid="country-card" data-country={c.country} data-enabled={c.enabled}>
          <div className="actions" style={{ justifyContent: 'space-between' }}>
            <h2 className="card-title" style={{ margin: 0 }} dir="auto">{c.name}</h2>
            <label className="check"><input type="checkbox" checked={c.enabled} disabled={busy} onChange={(e) => call(`/customs/countries/${c.country}`, 'PUT', { enabled: e.target.checked })} data-testid={`enable-${c.country}`} /> <T>On</T></label>
          </div>
          {c.enabled && unitsOf(c).filter((u) => u.profile).map((u) => (
            <div key={u.id} data-testid="profile-unit" data-unit={u.id} style={{ marginBlockStart: 12 }}>
              {u.region && <h3 dir="auto">{u.name}</h3>}
              <p className="small muted">{tr('Version {n}', { n: String(u.profile!.version) })}{!u.region ? (c.tariff_edition ? ` · ${c.tariff_edition.name}` : ` · ${tr('no tariff loaded for this country')}`) : ''}</p>
              <table><thead><tr><th><T>Rule</T></th><th><T>Value</T></th><th><T>Source</T></th><th><T>Date</T></th></tr></thead>
                <tbody>{Object.entries(fieldsOf(u)).map(([k, f]) => (
                  <tr key={k}>
                    <td>{label(k)}</td>
                    <td><input className="input" value={f.text} onChange={(e) => edit(u, k, { text: e.target.value })} aria-label={label(k)} dir="auto" /></td>
                    <td><input className="input" value={f.source} onChange={(e) => edit(u, k, { source: e.target.value })} aria-label={tr('Source')} dir="auto" /></td>
                    <td><input className="input" value={f.as_of ?? ''} onChange={(e) => edit(u, k, { as_of: e.target.value || null })} aria-label={tr('Date')} dir="ltr" placeholder="2026-01-31" /></td>
                  </tr>))}</tbody></table>
              <div className="actions" style={{ marginBlockStart: 8 }}><button className="button primary" disabled={busy || !draft[u.id]} onClick={() => save(u)} data-testid={`save-profile-${u.id}`}><T>Save as a new version</T></button></div>
            </div>
          ))}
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
