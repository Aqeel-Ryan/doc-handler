'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

export interface InboxRow {
  id: string; status: string; from_addr: string | null; subject: string | null; reason: string; intent: string | null; priority: string | null;
  owner: { user_id: string; name: string } | null; handed_from: { user_id: string; name: string } | null; created_at: string; has_body: boolean; closed_reason: string | null; closed_category: string | null;
}
export interface Person { id: string; display_name: string; company_department_id: string | null; department_name: string | null }

const INTENT: Record<string, string> = { pre_alert: 'Pre-alert', booking_confirmation: 'Booking confirmation', bl_instruction: 'B/L instruction', booking_request: 'Booking request', rate_request: 'Rate request', status_enquiry: 'Status enquiry', complaint: 'Complaint', document_delivery: 'Documents sent', internal: 'Internal', not_shipment: 'Not about a shipment' };
const CLOSE: Array<[string, string]> = [['handled', 'Mark as handled'], ['not_shipment', 'Not shipment mail'], ['duplicate', 'Duplicate'], ['not_marsa', 'Not something MARSA does']];
const CATEGORY: Array<[string, string]> = [['quotation_elsewhere', 'Quotation done in another tool'], ['accounts_or_payment', 'Accounts or payment question'], ['customs_advice', 'Customs advice'], ['hr_or_admin', 'HR or administration'], ['marketing_or_sales_pitch', 'Marketing or a sales pitch to us'], ['other', 'Something else']];
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function InboxList({ items, people, meId, meRole, closed }: { items: InboxRow[]; people: Person[]; meId: string; meRole: string; closed: boolean }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; what: 'hand' | 'close' } | null>(null);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('handled');
  const [category, setCategory] = useState('other');
  const teams = [...new Map(people.filter((p) => p.company_department_id).map((p) => [p.company_department_id!, p.department_name ?? 'Team'])).entries()];

  async function run(id: string, path: string, body: unknown = {}) {
    setBusy(id); setErr(null);
    const r = await post(`/inbox/items/${id}/${path}`, body);
    setBusy(null);
    if (!r.ok) return setErr(await errorText(r));
    setOpen(null); setNote(''); setTo('');
    router.refresh();
  }
  const handOver = (id: string) => run(id, 'hand-over', { ...(to.startsWith('team:') ? { team_id: to.slice(5) } : { to_user_id: to }), ...(note ? { note } : {}) });
  const close = (id: string) => run(id, 'close', { reason, ...(reason === 'not_marsa' ? { category } : {}), ...(note ? { note } : {}) });

  return (
    <>
      {err && <p className="form-error" role="alert">{err}</p>}
      <ul className="plain">
        {items.map((i) => {
          const mine = i.owner?.user_id === meId;
          const canAct = !closed && (mine || ['owner', 'manager'].includes(meRole));
          return (
            <Card as="li" key={i.id} className="waiting-row">
              <div>
                <b>{i.subject ?? '(no subject)'}</b>
                <p>
                  {i.from_addr ?? 'unknown sender'} · {INTENT[i.intent ?? ''] ?? 'Unsorted'}{i.priority === 'urgent' && <strong> · Urgent</strong>} · Owner: {i.owner?.name ?? 'nobody'}
                  {i.handed_from && !closed ? ` (from ${i.handed_from.name})` : ''}
                  {closed && i.closed_reason ? ` · Closed: ${CLOSE.find((c) => c[0] === i.closed_reason)?.[1] ?? i.closed_reason.replaceAll('_', ' ')}` : ''}
                </p>
                {open?.id === i.id && open.what === 'hand' && (
                  <div className="stack">
                    <label>Hand over to <select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>
                      {teams.length > 0 && <optgroup label="A team (the member with the fewest open items)">{teams.map(([id, name]) => <option key={id} value={`team:${id}`}>{name}</option>)}</optgroup>}
                      <optgroup label="A person">{people.filter((p) => p.id !== i.owner?.user_id).map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}</optgroup></select></label>
                    <label>Note for them <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
                    <button className="button primary" disabled={!to || busy === i.id} onClick={() => handOver(i.id)}>Hand over</button>
                  </div>
                )}
                {open?.id === i.id && open.what === 'close' && (
                  <div className="stack">
                    <label>Why <select value={reason} onChange={(e) => setReason(e.target.value)}>{CLOSE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                    {reason === 'not_marsa' && <label>What kind of request <select value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
                    <label>Note <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
                    <button className="button primary" disabled={busy === i.id} onClick={() => close(i.id)}>Close</button>
                  </div>
                )}
              </div>
              {!closed && (
                <span className="actions">
                  {!mine && <button className="button" disabled={busy === i.id} onClick={() => run(i.id, 'take')}>Take it</button>}
                  {canAct && <button className="button" onClick={() => setOpen({ id: i.id, what: 'hand' })}>Hand over</button>}
                  {mine && i.handed_from && <button className="button" disabled={busy === i.id} onClick={() => run(i.id, 'hand-back')}>Hand back</button>}
                  {canAct && <button className="button" onClick={() => setOpen({ id: i.id, what: 'close' })}>Close</button>}
                </span>
              )}
            </Card>
          );
        })}
      </ul>
    </>
  );
}
