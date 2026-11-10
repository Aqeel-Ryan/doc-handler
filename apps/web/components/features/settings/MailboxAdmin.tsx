'use client';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import { StatusPill } from '@/components/ui';

export interface MailboxRow { id: string; display_name: string; provider?: string; address: string; status: string; sync_state: string; paused: boolean; last_sync_at: string | null; send_allowed: boolean; send_paused: boolean }

/** Owner: every connected mailbox in the company, with pause and disconnect. */
export function MailboxAdmin({ rows }: { rows: MailboxRow[] }) {
  const router = useRouter();
  const post = async (path: string, body: unknown) => {
    await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    router.refresh();
  };
  if (!rows.length) return <p className="secondary" style={{ margin: 0 }}>No mailbox is connected. People connect their own from Account.</p>;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Person</th><th>Reading</th><th>Sending</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
      <tbody>{rows.map((m) => (
        <tr key={m.id}>
          <td><b>{m.display_name}</b><div className="small muted">{m.address} · {m.provider === 'imap' ? 'IMAP (app password)' : m.provider === 'microsoft' ? 'Outlook' : 'Google'}</div></td>
          <td>{m.status === 'reconnect_needed' ? <StatusPill tone="need">Reconnect needed</StatusPill> : m.paused ? <StatusPill tone="neutral" icon="pause">Paused</StatusPill>
            : m.sync_state === 'active' ? <StatusPill tone="ok">Reading</StatusPill> : <StatusPill tone="wait">Not started</StatusPill>}
            <div className="small muted">{m.last_sync_at ? `checked ${fmtInZone(m.last_sync_at)}` : ''}</div></td>
          <td>{!m.send_allowed ? <span className="muted">Not allowed</span> : m.send_paused ? <StatusPill tone="neutral" icon="pause">Paused</StatusPill> : <StatusPill tone="ok">Allowed</StatusPill>}</td>
          <td style={{ textAlign: 'end' }}><span className="actions" style={{ justifyContent: 'flex-end' }}>
            <button className="button" onClick={() => post(`/mailboxes/${m.id}/pause`, { paused: !m.paused })}>{m.paused ? 'Resume reading' : 'Pause reading'}</button>
            {m.send_allowed && <button className="button" onClick={() => post(`/mailboxes/${m.id}/send-pause`, { paused: !m.send_paused })}>{m.send_paused ? 'Resume sending' : 'Pause sending'}</button>}
            <button className="button danger" onClick={() => post(`/mailboxes/${m.id}/disconnect`, {})}>Disconnect</button>
          </span></td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}
