'use client';
import Link from 'next/link';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface CustomsHomeData {
  by_status: Array<{ status: string; n: number }>; deadlines: Array<{ reference: string; job_id: string; what: string; due: string }>; audit_open: number;
  board: Array<{ job_id: string; reference: string; customer: string | null; stage: string; eta: string | null; free_days_left: number | null; blocker: string | null; owner: string | null; next_action: string | null; next_due: string | null }>;
}

/** The Customs home: my declarations by status, what is due in the next 48 hours, audit findings waiting for me, and the clearance board. */
export function CustomsHome({ d }: { d: CustomsHomeData }) {
  const tr = useTr();
  const STATUS: Record<string, string> = { draft: tr('Preparing'), ready: tr('Ready to file'), submitted: tr('Filed'), inspection: tr('Held for inspection'), duty_paid: tr('Duty paid'), released: tr('Released') };
  return (
    <div className="stack" data-testid="customs-home">
      <Card className="card-pad" data-testid="my-declarations">
        <h2 className="card-title"><T>My declarations</T></h2>
        {d.by_status.length === 0 ? <p className="muted"><T>None.</T></p> : <div className="actions">{d.by_status.map((s) => <span key={s.status} className="pill" data-status={s.status}>{STATUS[s.status] ?? s.status}: <b>{s.n}</b></span>)}</div>}
        {d.audit_open > 0 && <p style={{ marginBlockEnd: 0 }}><Link href="/customs-audit" data-testid="audit-open-link">{tr('Audit findings to resolve')}: <b>{d.audit_open}</b></Link></p>}
      </Card>
      <Card className="card-pad" data-testid="due-48h">
        <h2 className="card-title"><T>Due in the next 48 hours</T></h2>
        {d.deadlines.length === 0 ? <p className="muted"><T>Nothing is due.</T></p> : <ul style={{ margin: 0, paddingInlineStart: 20 }}>{d.deadlines.map((x, i) => <li key={i}><Link href={`/jobs/${x.job_id}`}>{x.reference}</Link> · <span dir="auto">{x.what}</span> · {x.due.slice(0, 16).replace('T', ' ')}</li>)}</ul>}
      </Card>
      <Card className="card-pad" data-testid="board">
        <h2 className="card-title"><T>Clearance board</T></h2>
        {d.board.length === 0 ? <p className="muted"><T>No cargo arriving in the next 7 days or waiting in port.</T></p> : (
          <table><thead><tr><th><T>Job</T></th><th><T>Arrival</T></th><th><T>Free days left</T></th><th><T>Stage</T></th><th><T>Blocked by</T></th><th><T>Owner</T></th><th><T>Next</T></th></tr></thead>
            <tbody>{d.board.map((b) => <tr key={b.job_id} data-testid="board-row"><td><Link href={`/jobs/${b.job_id}`}>{b.reference}</Link><div className="small muted" dir="auto">{b.customer}</div></td><td>{b.eta?.slice(0, 10) ?? '—'}</td><td>{b.free_days_left ?? '—'}</td><td>{b.stage}</td><td dir="auto">{b.blocker ?? '—'}</td><td dir="auto">{b.owner ?? '—'}</td><td dir="auto">{b.next_action ?? '—'}{b.next_due ? ` · ${b.next_due.slice(0, 16).replace('T', ' ')}` : ''}</td></tr>)}</tbody></table>
        )}
      </Card>
    </div>
  );
}
