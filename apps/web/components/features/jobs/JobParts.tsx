import Link from 'next/link';
import type { DepartmentInfo, JobItem } from '@/lib/types';
import { fmtInZone } from '@/lib/format';
import { StatusPill } from '@/components/ui';
import { T, TD } from '@/components/T';
import { getTr } from '@/lib/api';

const place = (country: string | null, port: string | null) => [port, country].filter(Boolean).join(', ') || '—';

export async function JobTable({ rows, showDepartment }: { rows: JobItem[]; showDepartment: boolean }) {
  const tr = await getTr();
  return (
    <div className="table-wrap"><table>
      <thead><tr><th><T>Job</T></th><th><T>Customer</T></th><th><T>Route</T></th><th><T>Step</T></th>{showDepartment && <th><T>Department</T></th>}<th><T>Updated</T></th></tr></thead>
      <tbody>
        {rows.map((j) => (
          <tr key={j.id}>
            <td><Link href={`/jobs/${j.id}`} className="task-link"><b>{j.reference}</b></Link>
              <div className="small muted">{j.source === 'email' ? tr('From an email') : tr('Entered by hand')}</div></td>
            <td>{j.customer_name ?? <span className="muted"><T>Not read yet</T></span>}{j.commodity && <div className="small muted">{j.commodity}</div>}</td>
            <td>{place(j.origin_country, j.origin_port)} → {place(j.destination_country, j.destination_port)}{j.mode && <div className="small muted">{j.mode}{j.container_count ? ` · ${j.container_count} × ${j.container_type ?? 'container'}` : ''}</div>}</td>
            <td><StatusPill tone={j.access === 'view' ? 'neutral' : 'need'}>{j.access === 'view' ? tr('With {current_department}', { current_department: j.current_department }) : <TD>{j.stage_label}</TD>}</StatusPill></td>
            {showDepartment && <td className="small">{j.current_department}</td>}
            <td className="small muted">{fmtInZone(j.updated_at)}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

/** The steps of the department the job is in, with where it is now. */
export async function JobStepper({ info, stage }: { info: DepartmentInfo; stage: string }) {
  const tr = await getTr();
  const at = info.stages.findIndex((s) => s.key === stage);
  return (
    <ol className="job-steps" aria-label={tr('{short} steps', { short: info.short })}>
      {info.stages.map((s, i) => (
        <li key={s.key} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="job-step-dot" aria-hidden>{i < at ? '✓' : i + 1}</span>
          <span><b><TD>{s.label}</TD></b>{s.auto && <span className="small muted"> <T>· automatic</T></span>}</span>
        </li>
      ))}
    </ol>
  );
}
