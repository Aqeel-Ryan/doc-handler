'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card, IconDisc } from '@/components/ui';
import { BookingActions } from '@/components/features/bookings/BookingActions';

export interface InboxRow {
  id: string; status: string; from_addr: string | null; subject: string | null; reason: string; intent: string | null; priority: string | null;
  owner: { user_id: string; name: string } | null; handed_from: { user_id: string; name: string } | null; created_at: string; has_body: boolean; closed_reason: string | null; closed_category: string | null;
  summary: string | null; suggested_team: { id: string; name: string } | null;
}
export interface Person { id: string; display_name: string; company_department_id: string | null; department_name: string | null }

const CLOSE_REASONS = ['handled', 'not_shipment', 'duplicate', 'not_marsa'] as const;
const CATEGORIES = ['quotation_elsewhere', 'accounts_or_payment', 'customs_advice', 'hr_or_admin', 'marketing_or_sales_pitch', 'other'] as const;
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function InboxList({ items, people, meId, meRole, closed, t, panel = false }: { items: InboxRow[]; people: Person[]; meId: string; meRole: string; closed: boolean; t: Record<string, string>; panel?: boolean }) {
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
      <ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((i) => {
          const mine = i.owner?.user_id === meId;
          const canAct = !closed && (mine || ['owner', 'manager'].includes(meRole));
          return (
            <Card as="li" key={i.id} className={panel ? 'tr-card' : 'waiting-row'} data-testid={panel ? undefined : 'inbox-item'} data-item-id={i.id} data-owner={i.owner?.user_id ?? ''}>
              {!panel && <IconDisc tone={i.priority === 'urgent' ? 'need' : 'neutral'} icon="mail" />}
              <div>
                {!panel && <b>{i.subject ?? t.ib_no_subject}</b>}
                {i.summary && <p data-testid="item-summary" dir="auto">{i.summary}</p>}
                {i.suggested_team && !closed && <p className="small muted" data-testid="item-suggested">{t.ib_suggested.replace('{team}', i.suggested_team.name)}</p>}
                <p data-testid="item-line">
                  {i.from_addr ?? t.ib_unknown_sender} · {i.intent ? t[`ic_${i.intent}`] ?? i.intent : t.ib_unsorted}{i.priority === 'urgent' && <strong> · {t.ib_urgent}</strong>} · {t.ib_owner}: <span data-testid="item-owner">{i.owner?.name ?? t.ib_nobody}</span>
                  {i.handed_from && !closed ? ` (${t.ib_from.replace('{name}', i.handed_from.name)})` : ''}
                  {closed && i.closed_reason ? ` · ${t.ib_closed_label}: ${t[`cr_${i.closed_reason}`] ?? i.closed_reason}` : ''}
                </p>
                {open?.id === i.id && open.what === 'hand' && (
                  <div className="stack" style={{ marginBlockStart: 12, maxInlineSize: 420 }}>
                    <label>{t.ib_hand_to} <select className="input" name="hand-to" value={to} onChange={(e) => setTo(e.target.value)}><option value="">{t.ib_choose}</option>
                      {teams.length > 0 && <optgroup label={t.ib_team_group}>{teams.map(([id, name]) => <option key={id} value={`team:${id}`}>{name}</option>)}</optgroup>}
                      <optgroup label={t.ib_person_group}>{people.filter((p) => p.id !== i.owner?.user_id).map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}</optgroup></select></label>
                    <label>{t.ib_note_for_them} <input className="input" name="note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
                    <button className="button primary" data-testid="confirm-hand-over" disabled={!to || busy === i.id} onClick={() => handOver(i.id)}>{t.ib_hand_over}</button>
                  </div>
                )}
                {open?.id === i.id && open.what === 'close' && (
                  <div className="stack" style={{ marginBlockStart: 12, maxInlineSize: 420 }}>
                    <label>{t.ib_why} <select className="input" name="close-reason" value={reason} onChange={(e) => setReason(e.target.value)}>{CLOSE_REASONS.map((v) => <option key={v} value={v}>{t[`cr_${v}`]}</option>)}</select></label>
                    {reason === 'not_marsa' && <label>{t.ib_kind_of_request} <select className="input" name="close-category" value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((v) => <option key={v} value={v}>{t[`uc_${v}`]}</option>)}</select></label>}
                    <label>{t.ib_note} <input className="input" name="note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
                    <button className="button primary" data-testid="confirm-close" disabled={busy === i.id} onClick={() => close(i.id)}>{t.ib_close}</button>
                  </div>
                )}
              </div>
              {!closed && (
                <span className="actions">
                  {!mine && <button className="button" data-testid="take" disabled={busy === i.id} onClick={() => run(i.id, 'take')}>{t.ib_take}</button>}
                  {canAct && <button className="button" data-testid="hand-over" onClick={() => { setOpen({ id: i.id, what: 'hand' }); setTo(i.suggested_team ? `team:${i.suggested_team.id}` : ''); }}>{t.ib_hand_over}</button>}
                  {mine && i.handed_from && <button className="button" data-testid="hand-back" disabled={busy === i.id} onClick={() => run(i.id, 'hand-back')}>{t.ib_hand_back}</button>}
                  {canAct && !closed && ['booking_request', 'rate_request'].includes(i.intent ?? '') && t.bk_from_item && <BookingActions mode="item" itemId={i.id} label={t.bk_from_item} />}
                  {canAct && <button className="button" data-testid="close" onClick={() => setOpen({ id: i.id, what: 'close' })}>{t.ib_close}</button>}
                </span>
              )}
            </Card>
          );
        })}
      </ul>
    </>
  );
}
