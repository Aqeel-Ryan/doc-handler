'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

interface Result { row: number; email: string; ok: boolean; department: string | null; token: string | null; error: string | null }

/** Parses "email, department" lines (comma, semicolon or tab; a header line is skipped). */
export function parsePeople(text: string): Array<{ email: string; department?: string }> {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .map((l) => l.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, '')))
    .filter((c, i) => !(i === 0 && /^e-?mail/i.test(c[0] ?? '')))
    .map((c) => ({ email: c[0] ?? '', ...(c[1] ? { department: c[1] } : {}) }));
}

/** Many invite links at once. Each person gets their own link to copy and send; MARSA does not email them. */
export function BulkInvite({ departments, onDone }: { departments: Array<{ id: string; name: string }>; onDone?: () => void }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [fallback, setFallback] = useState(departments[0]?.id ?? '');
  const [results, setResults] = useState<Result[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const link = (t: string) => `${window.location.origin}/invite/${t}`;
  const made = results?.filter((r) => r.ok) ?? [];

  async function send() {
    const people = parsePeople(text);
    if (!people.length) return setErr('Add at least one email.');
    setErr(null);
    setBusy(true);
    const r = await apiFetch('/team/invites/bulk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ people, department_id: fallback || null }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setResults(((await r.json()) as { results: Result[] }).results);
    router.refresh();
    onDone?.();
  }

  return (
    <div className="form-stack">
      <label className="field"><span>One person per line: email, then their department</span>
        <textarea className="input" rows={6} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
          placeholder={`sara@yourcompany.com, ${departments[0]?.name ?? 'Sales'}\nali@yourcompany.com, ${departments[1]?.name ?? departments[0]?.name ?? 'Accounts'}`} />
      </label>
      <div className="actions">
        <label className="button">Choose a CSV file
          <input type="file" accept=".csv,.txt,text/csv,text/plain" className="visually-hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); e.target.value = ''; }} />
        </label>
        <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><span className="small">Lines with no department go to</span>
          <select className="input" value={fallback} onChange={(e) => setFallback(e.target.value)}>
            <option value="">(nobody: they need a department)</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Department names must match one of yours. Everyone is invited as a Team member; you can change a role later on the Team page.</p>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div><button className="button primary" type="button" disabled={busy} onClick={send}>{busy ? 'Making links…' : 'Make invite links'}</button></div>
      {results && (
        <div className="stack">
          <p className="notice ok" role="status" style={{ margin: 0 }}>{made.length} invite link{made.length === 1 ? '' : 's'} made{results.length - made.length ? `, ${results.length - made.length} not made` : ''}. Send each person their own link; it works once, for 7 days.</p>
          <div className="table-wrap"><table>
            <thead><tr><th>Email</th><th>Department</th><th>Result</th></tr></thead>
            <tbody>{results.map((r) => (
              <tr key={r.row}>
                <td>{r.email || <span className="muted">(blank)</span>}</td>
                <td>{r.department ?? '—'}</td>
                <td>{r.ok && r.token
                  ? <button className="button" type="button" onClick={() => navigator.clipboard.writeText(link(r.token!))}>Copy link</button>
                  : <span className="form-error">{r.error}</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
          {made.length > 1 && <div><button className="button" type="button" onClick={() => navigator.clipboard.writeText(made.map((r) => `${r.email}  ${link(r.token!)}`).join('\n'))}>Copy all links</button></div>}
        </div>
      )}
    </div>
  );
}
