'use client';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import { StatusPill } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface MailboxRow { id: string; display_name: string; provider?: string; address: string; status: string; sync_state: string; paused: boolean; last_sync_at: string | null; send_allowed: boolean; send_paused: boolean }

/** Owner: every connected mailbox in the company, with pause and disconnect. */
export function MailboxAdmin({ rows }: { rows: MailboxRow[] }) {
  const tr = useTr();
  const router = useRouter();
  const post = async (path: string, body: unknown) => {
    await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    router.refresh();
  };
  if (!rows.length) return <p className="secondary" style={{ margin: 0 }}><T>No mailbox is connected. People connect their own from Account.</T></p>;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th><T>Person</T></th><th><T>Reading</T></th><th><T>Sending</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
      <tbody>{rows.map((m) => (
        <tr key={m.id}>
          <td><b>{m.display_name}</b><div className="small muted">{m.address} · {m.provider === 'imap' ? tr('IMAP (app password)') : m.provider === 'microsoft' ? tr('Outlook') : tr('Google')}</div></td>
          <td>{m.status === 'reconnect_needed' ? <StatusPill tone="need"><T>Reconnect needed</T></StatusPill> : m.paused ? <StatusPill tone="neutral" icon="pause"><T>Paused</T></StatusPill>
            : m.sync_state === 'active' ? <StatusPill tone="ok"><T>Reading</T></StatusPill> : <StatusPill tone="wait"><T>Not started</T></StatusPill>}
            <div className="small muted">{m.last_sync_at ? tr('checked {v0}', { v0: fmtInZone(m.last_sync_at) }) : ''}</div></td>
          <td>{!m.send_allowed ? <span className="muted"><T>Not allowed</T></span> : m.send_paused ? <StatusPill tone="neutral" icon="pause"><T>Paused</T></StatusPill> : <StatusPill tone="ok"><T>Allowed</T></StatusPill>}</td>
          <td style={{ textAlign: 'end' }}><span className="actions" style={{ justifyContent: 'flex-end' }}>
            <button className="button" onClick={() => post(`/mailboxes/${m.id}/pause`, { paused: !m.paused })}>{m.paused ? tr('Resume reading') : tr('Pause reading')}</button>
            {m.send_allowed && <button className="button" onClick={() => post(`/mailboxes/${m.id}/send-pause`, { paused: !m.send_paused })}>{m.send_paused ? tr('Resume sending') : tr('Pause sending')}</button>}
            <button className="button danger" onClick={() => post(`/mailboxes/${m.id}/disconnect`, {})}><T>Disconnect</T></button>
          </span></td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}
