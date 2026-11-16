import Link from 'next/link';
import type { DepartmentInfo, JobItem } from '@/lib/types';
import { fmtInZone } from '@/lib/format';
import { StatusPill } from '@/components/ui';

const place = (country: string | null, port: string | null) => [port, country].filter(Boolean).join(', ') || '—';

export function JobTable({ rows, showDepartment }: { rows: JobItem[]; showDepartment: boolean }) {
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Job</th><th>Customer</th><th>Route</th><th>Step</th>{showDepartment && <th>Department</th>}<th>Updated</th></tr></thead>
      <tbody>
        {rows.map((j) => (
          <tr key={j.id}>
            <td><Link href={`/jobs/${j.id}`} className="task-link"><b>{j.reference}</b></Link>
              <div className="small muted">{j.source === 'email' ? 'From an email' : 'Entered by hand'}</div></td>
            <td>{j.customer_name ?? <span className="muted">Not read yet</span>}{j.commodity && <div className="small muted">{j.commodity}</div>}</td>
            <td>{place(j.origin_country, j.origin_port)} → {place(j.destination_country, j.destination_port)}{j.mode && <div className="small muted">{j.mode}{j.container_count ? ` · ${j.container_count} × ${j.container_type ?? 'container'}` : ''}</div>}</td>
            <td><StatusPill tone={j.access === 'view' ? 'neutral' : 'need'}>{j.access === 'view' ? `With ${j.current_department}` : j.stage_label}</StatusPill></td>
            {showDepartment && <td className="small">{j.current_department}</td>}
            <td className="small muted">{fmtInZone(j.updated_at)}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

/** The steps of the department the job is in, with where it is now. */
export function JobStepper({ info, stage }: { info: DepartmentInfo; stage: string }) {
  const at = info.stages.findIndex((s) => s.key === stage);
  return (
    <ol className="job-steps" aria-label={`${info.short} steps`}>
      {info.stages.map((s, i) => (
        <li key={s.key} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="job-step-dot" aria-hidden>{i < at ? '✓' : i + 1}</span>
          <span><b>{s.label}</b>{s.auto && <span className="small muted"> · automatic</span>}</span>
        </li>
      ))}
    </ol>
  );
}
