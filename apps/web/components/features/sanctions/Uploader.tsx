'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { fill } from './SanctionsPanel';

/** Preview, then import, of a sanctions list or a set of customs rules. Same file both times; the report names every row with a problem. */
export function Uploader({ kind, t }: { kind: 'list' | 'rules'; t: Record<string, string> }) {
  const router = useRouter();
  const base = kind === 'list' ? '/sanctions/lists' : '/customs/rules';
  const [file, setFile] = useState<File | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [problems, setProblems] = useState<Array<{ line: number; message: string }>>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = (e: HTMLFormElement) => { const f = new FormData(e); if (file) f.set('file', file); return f; };
  async function go(e: React.FormEvent<HTMLFormElement>, action: 'preview' | 'import') {
    e.preventDefault();
    if (!file) return;
    setBusy(true); setErr(null); setMsg(null);
    const body = form(e.currentTarget);
    if (action === 'preview') { for (const k of [...body.keys()]) if (k !== 'file') body.delete(k); }
    const r = await apiFetch(`${base}/${action}`, { method: 'POST', body });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const b = await r.json();
    setProblems(b.problems ?? []);
    if (action === 'preview') {
      setMsg(`${b.format ? `${b.format}: ` : ''}${fill(t.sx_preview_result!, { n: b.entries ?? b.rules, p: b.problem_count })}`);
      // the file states its own date and version: offered, the person confirms
      const f = e.currentTarget; const set = (n: string, v: string | null | undefined) => { const el = f.elements.namedItem(n) as HTMLInputElement | null; if (el && v && !el.value) el.value = v; };
      set('list_date', b.detected?.listDate); set('version', b.detected?.version);
    }
    else { setMsg(kind === 'list' ? fill(t.sx_imported!, { n: b.entries, s: b.rescreened?.screened ?? 0, h: b.rescreened?.hits ?? 0 }) : fill(t.cr_imported!, { n: b.rows })); router.refresh(); }
  }
  return (
    <Card className="card-pad">
      <h2 className="card-title">{kind === 'list' ? t.sx_import : t.cr_title}</h2>
      <p className="small muted" dir="auto">{kind === 'list' ? t.sx_columns : t.cr_columns}</p>
      <form className="form-stack" onSubmit={(e) => go(e, 'import')}>
        <label className="field"><span>{t.sx_file}</span><input className="input" data-testid="upload-file" type="file" accept=".csv,.txt,.json,.xml" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <div className="grid-2" style={{ gap: 8 }}>
          <label className="field"><span>{kind === 'list' ? t.sx_list_name : t.cr_name}</span><input className="input" name="name" required /></label>
          <label className="field"><span>{kind === 'list' ? t.sx_version : t.cr_version}</span><input className="input" name="version" required /></label>
          {kind === 'list' && <label className="field"><span>{t.sx_list_date}</span><input className="input" name="list_date" type="date" required /></label>}
          <label className="field"><span>{t.sx_source}</span><input className="input" name="source_note" /></label>
        </div>
        <div className="actions">
          <button className="button" type="button" data-testid="upload-preview" disabled={!file || busy} onClick={(e) => { const f = (e.currentTarget as HTMLButtonElement).form!; go({ preventDefault() {}, currentTarget: f } as unknown as React.FormEvent<HTMLFormElement>, 'preview'); }}>{t.sx_preview}</button>
          <button className="button primary" type="submit" data-testid="upload-import" disabled={!file || busy}>{t.sx_import_btn}</button>
        </div>
      </form>
      {msg && <p role="status" data-testid="upload-message" style={{ margin: '8px 0 0' }}>{msg}</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
      {problems.length > 0 && <><h3 style={{ marginBlock: '8px 4px' }}>{t.sx_problems}</h3><ul data-testid="upload-problems" className="small" style={{ margin: 0 }}>{problems.map((p, i) => <li key={i} dir="auto">{p.line}: {p.message}</li>)}</ul></>}
    </Card>
  );
}
