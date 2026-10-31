'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import { ROLE_NAME } from '@/lib/roles';
import { Icon } from '@/components/ui';

interface PeopleData {
  people: Array<{ user_id: string; display_name: string; email: string; role: string; source: string; added_by_name: string; added_at: string; evidence: { header?: string; date?: string } }>;
  can_add: boolean; can_remove: boolean; can_invite: boolean;
  team: Array<{ id: string; display_name: string; email: string; role: string }>;
}

function how(p: PeopleData['people'][number]): string {
  const when = fmtInZone(p.added_at).split(',')[0];
  if (p.source === 'creator') return `Created this shipment · ${when}`;
  if (p.source === 'mailbox') return `Their mailbox linked an email to this shipment · ${when}`;
  if (p.source === 'email') return `Was ${p.evidence.header ? `in ${p.evidence.header.charAt(0).toUpperCase()}${p.evidence.header.slice(1)} of` : 'on'} a linked email · ${when}`;
  return `Added by ${p.added_by_name} · ${when}`;
}

/** People on this shipment. Owner, Manager and Documentation add or remove; a Sales manager on the shipment may add. */
export function People({ shipmentId, compact = false }: { shipmentId: string; compact?: boolean }) {
  const router = useRouter();
  const [data, setData] = useState<PeopleData | null>(null);
  const [pick, setPick] = useState('');
  const [query, setQuery] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const pop = useRef<HTMLDetailsElement>(null);
  // The header popover closes on a click outside it or Escape.
  useEffect(() => {
    if (!compact) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      const d = pop.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [compact]);
  const load = () => apiFetch(`/shipments/${shipmentId}/people`).then((r) => (r.ok ? r.json() : null)).then(setData);
  useEffect(() => { load(); }, [shipmentId]);

  if (!data) return null;
  const q = query.trim().toLowerCase();
  const matches = data.team.filter((u) => !q || u.display_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
  // One match is the person meant; no need to also click them in the list.
  const chosen = pick || (q && matches.length === 1 ? matches[0]!.id : '');
  async function act(path: string, body?: unknown) {
    setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    if (!r.ok) setErr(await errorText(r));
    setPick('');
    setQuery('');
    await load();
    router.refresh();
  }
  const body = (
      <div className="card-pad" style={{ paddingBlock: 12 }}>
        {data.people.length === 0 ? (
          <p className="secondary" style={{ margin: 0 }}>Nobody yet. Only people who see every shipment can see this one.</p>
        ) : (
          <ul className="people-list">
            {data.people.map((p) => (
              <li key={p.user_id}>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <span className="avatar" aria-hidden>{p.display_name.slice(0, 1).toUpperCase()}</span>
                  <span><b>{p.display_name}</b> <span className="small muted">{ROLE_NAME[p.role]}</span><br /><span className="small muted">{how(p)}</span></span>
                </span>
                {data.can_remove && <button className="button" type="button" onClick={() => act(`/shipments/${shipmentId}/people/${p.user_id}/remove`)}>Remove</button>}
              </li>
            ))}
          </ul>
        )}
        {data.can_add && (
          <form className="form-stack" style={{ marginBlockStart: 14 }} onSubmit={(e) => { e.preventDefault(); if (chosen) act(`/shipments/${shipmentId}/people`, { user_id: chosen }); }}>
            <label className="field"><span>Add someone from your team</span>
              <input className="input" placeholder="Type a name or email" value={query} onChange={(e) => { setQuery(e.target.value); setPick(''); }} />
            </label>
            {q && (
              matches.length ? (
                <select className="input" aria-label="Choose the person" value={chosen} onChange={(e) => setPick(e.target.value)} size={Math.min(5, matches.length + 1)}>
                  {matches.map((u) => <option key={u.id} value={u.id}>{u.display_name} · {u.email}</option>)}
                </select>
              ) : (
                <p className="secondary" style={{ margin: 0 }}>Nobody on the team matches.{' '}
                  {data.can_invite ? <Link href="/team">Invite them first</Link> : 'Ask your Owner to invite them first.'}</p>
              )
            )}
            <div><button className="button" type="submit" disabled={!chosen}><Icon name="plus" />Add to this shipment</button></div>
          </form>
        )}
        {err && <p className="form-error" role="alert">{err}</p>}
      </div>
  );
  if (compact) {
    const shown = data.people.slice(0, 3);
    return (
      <details className="people-pop" ref={pop}>
        <summary aria-label={`People on this shipment: ${data.people.length}`} title="People on this shipment">
          {shown.length === 0 ? <span className="avatar empty" aria-hidden><Icon name="plus" size={14} /></span>
            : shown.map((p) => <span key={p.user_id} className="avatar" aria-hidden>{p.display_name.slice(0, 1).toUpperCase()}</span>)}
          {data.people.length > 3 && <span className="avatar more" aria-hidden>+{data.people.length - 3}</span>}
        </summary>
        <div className="people-panel">
          <div className="summary-head"><b>People on this shipment</b><span>Everyone here can see the whole shipment</span></div>
          {body}
        </div>
      </details>
    );
  }
  return (
    <section className="summary" aria-labelledby="people-title" style={{ marginBlockEnd: 14 }}>
      <div className="summary-head"><b id="people-title">People on this shipment</b><span>Everyone here can see the whole shipment</span></div>
      {body}
    </section>
  );
}
