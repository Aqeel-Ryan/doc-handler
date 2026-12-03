'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Button, Card, Latin, StatusPill } from '@/components/ui';
import { T, TD, useTr, useTrD } from '@/components/T';
import { FORMAT_WORDS, guessFormat, toBase64, type ImportResultData, type SanctionsListRow, type SanctionsListsData } from './sanctions';

const ListTable = ({ rows }: { rows: SanctionsListRow[] }) => {
  const tr = useTr();
  return (
    <div className="table-wrap">
      <table className="stack-table" data-testid="sanctions-lists">
        <thead><tr><th><T>List</T></th><th><T>Format</T></th><th><T>List date</T></th><th><T>Age</T></th><th><T>Entries</T></th></tr></thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id} data-testid="sanctions-list-row" data-name={l.name}>
              <td data-label={tr('List')}><b dir="auto">{l.name}</b></td>
              <td data-label={tr('Format')}>{FORMAT_WORDS[l.format] ? <TD>{FORMAT_WORDS[l.format]!}</TD> : l.format}</td>
              <td data-label={tr('List date')}>{l.listDate ? <Latin>{l.listDate}</Latin> : <span className="muted"><T>Not stated: the day it was loaded counts</T></span>}</td>
              <td data-label={tr('Age')}>
                <T vars={{ n: l.ageDays }}>{'{n} days'}</T>{' '}
                {l.stale && <StatusPill tone="need" icon="clock"><T>Too old</T></StatusPill>}
              </td>
              <td data-label={tr('Entries')}><Latin>{String(l.entryCount)}</Latin></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export function SanctionsSettings({ data }: { data: SanctionsListsData }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [name, setName] = useState('');
  const [format, setFormat] = useState<'csv' | 'json' | 'un_xml' | 'ofac_xml'>('csv');
  const [date, setDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<ImportResultData | null>(null);
  const [problems, setProblems] = useState<string[]>([]);

  async function pick(f: File | null) {
    setFile(f); setErr(null); setDone(null);
    if (!f) return;
    if (!name) setName(f.name.replace(/\.[^.]+$/, ''));
    setFormat(guessFormat(f.name, await f.slice(0, 4096).text().catch(() => '')));
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return setErr(tr('Choose the file first.'));
    if (file.size > data.maxBytes) return setErr(tr('The file is larger than 20 MB.'));
    setBusy(true); setErr(null); setDone(null); setProblems([]);
    const content = toBase64(await file.arrayBuffer());
    const r = await apiFetch('/sanctions/lists/import', json('POST', { name: name.trim(), format, content, encoding: 'base64', listDate: date || null })).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) {
      const copy = r.clone();
      setErr(await errorText(r));
      const b = (await copy.json().catch(() => null)) as { error?: { params?: { problems?: string[] } } } | null;
      setProblems(b?.error?.params?.problems ?? []);
      return;
    }
    setDone((await r.json()) as ImportResultData);
    setFile(null);
    router.refresh();
  }

  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="sl-h">
        <h2 id="sl-h"><T>The lists you loaded</T></h2>
        <p className="lead" data-testid="sanctions-sentence"><T>This is a name check against the lists you loaded, not clearance. Spot ships no list.</T></p>
        {data.noLists && <p className="notice" style={{ margin: 0 }} data-testid="sanctions-none" role="status"><T>Sanctions lists are not loaded: this was not screened.</T></p>}
        {data.staleLists.length > 0 && (
          <p className="notice" style={{ margin: 0 }} data-testid="sanctions-stale-warning" role="status"><T vars={{ n: data.staleLists.length, days: data.maxAgeDays }}>{'{n} of your lists are older than the {days} days you allow. Every send will carry a warning until a newer file is loaded.'}</T></p>
        )}
        {data.lists.length > 0 && <ListTable rows={data.lists} />}
        {data.superseded.length > 0 && <p className="muted small" style={{ margin: 0 }}><T vars={{ n: data.superseded.length }}>{'{n} older versions are kept, so an earlier check can still say what it used.'}</T></p>}
      </Card>

      {data.canImport ? (
        <Card as="section" className="section-card" aria-labelledby="si-h">
          <h2 id="si-h"><T>Load a list</T></h2>
          <p className="lead"><T>Choose the file the publisher gave you. A newer file with the same name replaces the old one; the old one is kept. An older file, or the same file again, is refused.</T></p>
          <form className="stack" onSubmit={(e) => void submit(e)} data-testid="sanctions-import">
            <div className="form-grid">
              <label className="field"><span><T>Name of the list</T></span><input className="input" name="listName" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} required /></label>
              <label className="field"><span><T>Format</T></span>
                <select className="input" name="listFormat" value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
                  {Object.entries(FORMAT_WORDS).map(([k, v]) => <option key={k} value={k}>{trd(v)}</option>)}
                </select></label>
              <label className="field"><span><T>List date (only if the file does not say)</T></span><input className="input" type="date" name="listDate" dir="ltr" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            </div>
            <label className="field"><span><T>The file (up to 20 MB)</T></span><input className="input" type="file" name="listFile" accept=".csv,.json,.xml,text/csv,application/json,text/xml,application/xml" onChange={(e) => void pick(e.target.files?.[0] ?? null)} data-testid="sanctions-file" /></label>
            <p className="muted small" style={{ margin: 0 }}><T>CSV columns: ref, type, name, name_ar, aliases, country, dob, id_numbers, remarks. Separate several aliases or numbers with a | sign.</T></p>
            <div><Button variant="primary" icon="upload" type="submit" disabled={busy} data-testid="sanctions-import-submit"><T>Load the list</T></Button></div>
            {err && <div role="alert" className="form-error" data-testid="sanctions-import-error"><p style={{ margin: 0 }}>{err}</p>{problems.length > 0 && <ul className="plain-list">{problems.map((p, i) => <li key={i} dir="auto">{p}</li>)}</ul>}</div>}
            {done && (
              <div className="notice" role="status" data-testid="sanctions-import-done">
                <p style={{ margin: 0 }}><T vars={{ n: done.entries, name: done.name }}>{'Loaded {n} entries into “{name}”.'}</T>{done.supersedes && <>{' '}<T>The older version is kept and no longer used.</T></>}</p>
                <p style={{ margin: 0 }}><T vars={{ rfqs: done.rescreened.rfqs, customers: done.rescreened.customers, partners: done.rescreened.partners, hits: done.rescreened.newHits }}>{'Checked again: {rfqs} open RFQs, {customers} customers, {partners} partners. New possible matches: {hits}.'}</T></p>
                {done.problems.length > 0 && <p style={{ margin: 0 }}><T vars={{ n: done.problems.length }}>{'{n} rows could not be used and were skipped.'}</T></p>}
              </div>
            )}
          </form>
        </Card>
      ) : <p className="muted" data-testid="sanctions-owner-only"><T>Only the Owner loads or replaces a list.</T></p>}

      <Card as="section" className="section-card" aria-labelledby="sb-h">
        <h2 id="sb-h"><T>Blocked countries</T></h2>
        <p className="lead"><T>This list is the company's own and is empty to start. A route through a listed country opens the same review as a possible match.</T></p>
        {data.blockedCountries.length > 0 ? <ul className="tag-list" data-testid="sanctions-countries">{data.blockedCountries.map((c) => <li key={c}><Latin>{c}</Latin></li>)}</ul> : <p className="muted" style={{ margin: 0 }} data-testid="sanctions-countries-none"><T>No country is listed.</T></p>}
        <p style={{ margin: 0 }}><Link href="/settings" className="task-link"><T>The list is kept with the other company settings</T></Link></p>
      </Card>
    </div>
  );
}
