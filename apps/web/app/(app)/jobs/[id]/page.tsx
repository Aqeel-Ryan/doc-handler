import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api, me as getMe, t, getTr } from '@/lib/api';
import { worksShipmentFiles } from '@/lib/roles';
import type { AccountsViewData, CustomsViewData, DeclarationViewData, DepartmentInfo, LateAmendmentData, TransportViewData, FileViewData, JobDetailData, SalesViewData } from '@/lib/types';
import { fmtDay } from '@/lib/format';
import { CustomsPanel, DeclarationPanel, FilePanel } from '@/components/features/jobs/DepartmentPanels';
import { JobActions } from '@/components/features/jobs/JobActions';
import { AllocateControl, type SalesManagerOption } from '@/components/features/jobs/AllocateControl';
import { JobForm } from '@/components/features/jobs/JobForm';
import { JobStepper } from '@/components/features/jobs/JobParts';
import { JobTimeline } from '@/components/features/jobs/JobTimeline';
import { AccountsPanel } from '@/components/features/jobs/AccountsPanel';
import { TransportPanel } from '@/components/features/jobs/TransportPanel';
import { PausedBanner } from '@/components/features/jobs/PausedBanner';
import { LateRequestsPanel, type LateRequestData } from '@/components/features/jobs/LateRequestsPanel';
import { LateAmendmentPanel } from '@/components/features/jobs/LateAmendmentPanel';
import type { ReceivedReply } from '@/components/features/jobs/ReceivedQuotes';
import { EnquiryMail } from '@/components/features/jobs/EnquiryMail';
import { SalesPanel } from '@/components/features/jobs/SalesPanel';
import { StepSection } from '@/components/features/jobs/StepSection';
import { salesProgress } from '@/lib/sales-progress';
import { documentationNow, transportNow } from '@/lib/dept-progress';
import { Card, Details, StatusPill } from '@/components/ui';
import { T, TD } from '@/components/T';
import { uiText } from '@/lib/tr';

/** How a job that is not open any more is named in the header. */
const JOB_END: Record<string, string> = { won: uiText('Won'), lost: uiText('Lost: the customer declined'), cancelled: uiText('Cancelled'), done: uiText('Done') };
const place = (country: string | null, port: string | null) => [port, country].filter(Boolean).join(', ') || '—';

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getTr();
  const { id } = await params;
  const [job, catalogue] = await Promise.all([
    api<JobDetailData>(`/jobs/${id}`).catch((e: { status?: number }) => { if (e.status === 404) notFound(); throw e; }),
    api<DepartmentInfo[]>('/departments'),
  ]);
  // Prices and margins are Sales' alone: the API answers 404 to anyone outside Sales, so the panel simply is not there.
  const sales = await api<SalesViewData>(`/jobs/${id}/sales`).catch(() => null);
  // The shipment file (Operations, Customs; a summary for Sales) and the HS code / duty (whoever can see the job) come from the departments that own them.
  const [file, customs, declaration, transport, accounts, late, d, lateReqs, replies, haulReplies] = await Promise.all([
    api<FileViewData>(`/jobs/${id}/file`).catch(() => null),
    api<CustomsViewData>(`/jobs/${id}/customs`).catch(() => null),
    api<DeclarationViewData>(`/jobs/${id}/declaration`).catch(() => null),
    api<TransportViewData>(`/jobs/${id}/transport`).catch(() => null),
    api<AccountsViewData>(`/jobs/${id}/accounts`).catch(() => null),
    api<LateAmendmentData>(`/jobs/${id}/late-amendment`).catch(() => null),
    t(),
    api<LateRequestData[]>(`/jobs/${id}/late-requests`).catch(() => [] as LateRequestData[]),
    api<ReceivedReply[]>(`/jobs/${id}/received-quotes`).catch(() => [] as ReceivedReply[]),
    api<ReceivedReply[]>(`/jobs/${id}/received-quotes?purpose=haulage`).catch(() => [] as ReceivedReply[]),
  ]);
  const me = await getMe();
  // The list of Sales managers is only sent to the people who may allocate (the server answers 403 to everyone else).
  const managers = job.current_department === 'sales' && job.status === 'open' ? await api<SalesManagerOption[]>('/sales/managers').catch(() => null) : null;
  const info = catalogue.find((c) => c.department === job.current_department)!;
  // While Sales holds the job, the status says where the work really is (waiting on partners, choose a quote, waiting on the customer...), not just the name of the stage.
  const progress = sales && job.current_department === 'sales' && job.status === 'open' ? salesProgress(sales) : null;
  const docNow = job.current_department === 'documentation' && job.status === 'open' ? documentationNow(file, job.stage) : null;
  const trNow = job.current_department === 'transport' && job.status === 'open' ? transportNow(transport, job.stage) : null;
  const deptNow = docNow ?? trNow;
  const inSales = job.current_department === 'sales';
  const dept = (d: string | null) => catalogue.find((c) => c.department === d)?.short ?? d ?? '';
  return (
    <>
      <div className="page-head">
        <h1>{job.reference}</h1>
        <StatusPill tone={job.access === 'view' ? 'neutral' : progress ? progress.now.tone : deptNow ? deptNow.tone : job.status === 'open' ? 'need' : 'neutral'}><TD>{dept(job.current_department)}</TD> · {progress ? <TD vars={progress.now.label.v}>{progress.now.label.t}</TD> : deptNow ? <TD vars={deptNow.label.v}>{deptNow.label.t}</TD> : job.status === 'open' ? <TD>{job.stage_label}</TD> : <TD>{JOB_END[job.status] ?? job.status}</TD>}</StatusPill>
        {job.shipment_id && worksShipmentFiles(me) && <Link className="button" style={{ marginInlineStart: 'auto' }} href={`/shipments/${job.shipment_id}`}><T>Open the shipment file</T></Link>}
      </div>
      {job.handed_person && job.status === 'open' && <p className="secondary" data-testid="handed-to" style={{ margin: '-8px 0 12px' }}><T>Handed to</T> <b dir="auto">{job.handed_person.name}</b> ({dept(job.handed_person.department)})</p>}
      {job.details?.paused && job.status === 'open' && <PausedBanner jobId={job.id} paused={job.details.paused} canWork={job.access === 'work'} />}
      <div className="grid-2">
        <div className="stack">
          <LateRequestsPanel requests={lateReqs} canWork={job.access === 'work'} />
          {late?.proposal && <LateAmendmentPanel jobId={job.id} d={late} />}
          {sales && <SalesPanel jobId={job.id} v={sales} replies={replies} />}
          {declaration && (declaration.declaration || job.current_department === 'customs') && <DeclarationPanel jobId={job.id} v={declaration} canFile={!!me?.permissions.includes('declaration.file')} />}
          {accounts && (accounts.ledger.charges.length > 0 || job.current_department === 'accounts') && <AccountsPanel jobId={job.id} v={accounts} />}
          {transport && (transport.order || job.current_department === 'transport') && <TransportPanel jobId={job.id} v={transport} replies={haulReplies} />}
          {file && (inSales
            ? <StepSection id="step-file" title={<T>Documents and follow-up</T>} status="todo" tone="neutral" open={false} bare><FilePanel jobId={job.id} f={file} /></StepSection>
            : <FilePanel jobId={job.id} f={file} />)}
          {customs && (customs.hs_code || customs.hs_flag || customs.can_set || customs.can_flag || ['customs', 'accounts'].includes(job.current_department)) && (inSales
            ? <StepSection id="step-hs" title={<T>HS code and duty</T>} status="todo" tone="neutral" open={false} bare><CustomsPanel jobId={job.id} c={customs} d={d} /></StepSection>
            : <CustomsPanel jobId={job.id} c={customs} d={d} />)}
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}>{job.customer_name ?? tr('Customer not read yet')}</h2>
            <dl className="job-facts">
              <div><dt><T>Route</T></dt><dd>{place(job.origin_country, job.origin_port)} → {place(job.destination_country, job.destination_port)}</dd></div>
              <div><dt><T>Load</T></dt><dd>{job.mode ?? '—'}{job.direction ? ` · ${job.direction}` : ''}</dd></div>
              <div><dt><T>Cargo</T></dt><dd>{job.commodity ?? '—'}</dd></div>
              <div><dt><T>Containers</T></dt><dd>{job.container_count ? `${job.container_count} × ${job.container_type ?? 'container'}` : '—'}</dd></div>
              <div><dt><T>Weight / volume</T></dt><dd>{job.weight_kg ? tr('{weight_kg} kg', { weight_kg: job.weight_kg }) : '—'} · {job.volume_cbm ? tr('{volume_cbm} cbm', { volume_cbm: job.volume_cbm }) : '—'}</dd></div>
              <div><dt><T>Incoterm</T></dt><dd>{job.incoterm ?? '—'}</dd></div>
              <div><dt><T>Cargo ready</T></dt><dd>{job.ready_date ? fmtDay(job.ready_date) : '—'}</dd></div>
              <div><dt><T>Needed by</T></dt><dd>{job.required_by ? fmtDay(job.required_by) : '—'}</dd></div>
              <div><dt><T>Customer email</T></dt><dd>{job.customer_email ?? '—'}</dd></div>
            </dl>
            {(() => {
              const dd = (job.details ?? {}) as { from?: string; subject?: string; mail_where?: { received_at?: string | null } };
              return dd.mail_where ? <EnquiryMail jobId={job.id} from={dd.from ?? null} subject={dd.subject ?? null} receivedAt={dd.mail_where.received_at ?? null} canRead={job.access === 'work'} /> : null;
            })()}
            {job.access === 'work' && <div style={{ marginBlockStart: 16 }}><Details label={tr('Edit details')}><JobForm job={job} /></Details></div>}
          </Card>
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 12 }}><T>What happened</T></h2>
            <JobTimeline events={job.events.map((e) => ({ id: e.id, summary: e.summary, code: e.code, params: e.params, auto: e.actor.startsWith('service:'), department: e.department ? dept(e.department) : null, at: e.created_at }))} />
          </Card>
        </div>
        <div className="stack">
          <Card className="card-pad">
            <h2 className="card-title" style={{ marginBlockEnd: 4 }}>{info.label}</h2>
            <p className="secondary" style={{ margin: '0 0 14px' }}><TD>{info.stages.find((s) => s.key === job.stage)?.hint ?? ''}</TD></p>
            <JobStepper info={info} stage={progress?.current === 'booking' || progress?.current === 'handover' ? 'booked' : job.stage} />
          </Card>
          {(inSales || job.allocation) && <Card className="card-pad"><AllocateControl jobId={job.id} current={job.allocation} managers={managers} /></Card>}
          <Card className="card-pad"><JobActions job={job} catalogue={catalogue} /></Card>
        </div>
      </div>
    </>
  );
}
