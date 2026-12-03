import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api, me as getMe, t, getTr } from '@/lib/api';
import { mayAllocateEnquiry, worksShipmentFiles } from '@/lib/roles';
import type { AccountsViewData, CustomsViewData, DeclarationViewData, DepartmentInfo, LateAmendmentData, TransportViewData, FileViewData, JobDetailData, SalesViewData } from '@/lib/types';
import { fmtDay } from '@/lib/format';
import { CustomsPanel, DeclarationPanel, FilePanel } from '@/components/features/jobs/DepartmentPanels';
import { ResultRecord, type ResultData } from '@/components/features/jobs/ResultRecord';
import { AiTrailPanel, type TrailItem } from '@/components/features/jobs/AiTrailPanel';
import { RegimePanel, type RegimeData } from '@/components/features/jobs/RegimePanel';
import { TimelinePanel, type TimelineData } from '@/components/features/jobs/TimelinePanel';
import { FreeTimePanel, type FreeTimeData } from '@/components/features/jobs/FreeTimePanel';
import { PaymentsPanel, type PaymentsData } from '@/components/features/jobs/PaymentsPanel';
import { FilingPackView } from '@/components/features/jobs/FilingPackView';
import { FilingControls, type FilingData } from '@/components/features/jobs/FilingControls';
import { DeclarationLines, type LinesData } from '@/components/features/jobs/DeclarationLines';
import { CustomsCountryNote, type CustomsCountryData } from '@/components/features/jobs/CustomsCountryNote';
import { JobActions } from '@/components/features/jobs/JobActions';
import { HandoverBanner } from '@/components/features/jobs/HandoverBanner';
import { OutsideSteps } from '@/components/features/jobs/OutsideSteps';
import { DocumentChecklist } from '@/components/features/documents/DocumentChecklist';
import { AllocateControl, type SalesManagerOption } from '@/components/features/jobs/AllocateControl';
import { JobForm } from '@/components/features/jobs/JobForm';
import { JobStepper } from '@/components/features/jobs/JobParts';
import { JobTimeline } from '@/components/features/jobs/JobTimeline';
import { AccountsPanel } from '@/components/features/jobs/AccountsPanel';
import { TransportPanel } from '@/components/features/jobs/TransportPanel';
import { PausedBanner } from '@/components/features/jobs/PausedBanner';
import { JobOutcome } from '@/components/features/jobs/JobOutcome';
import { LateRequestsPanel, type LateRequestData } from '@/components/features/jobs/LateRequestsPanel';
import { LateAmendmentPanel } from '@/components/features/jobs/LateAmendmentPanel';
import type { ReceivedReply } from '@/components/features/jobs/ReceivedQuotes';
import { EnquiryMail } from '@/components/features/jobs/EnquiryMail';
import { SalesPanel } from '@/components/features/jobs/SalesPanel';
import { salesProgress, type StepKey as SalesStepKey } from '@/lib/sales-progress';
import { documentationNow, transportNow } from '@/lib/dept-progress';
import { Card, Details, Icon, StatusPill } from '@/components/ui';
import { T, TD } from '@/components/T';
import { uiText } from '@/lib/tr';
import { currentStep, jobSteps, STEP_KEYS, STEP_MODULE, type StepKey } from '@/lib/job-steps';
import { ShipmentFileView } from '@/components/features/shipment/ShipmentFileView';
import { Ship } from '@/components/assistant/Ship';
import { TrackingStep } from '@/components/features/tracking/TrackingStep';

/** How a job that is not open any more is named in the header. */
const JOB_END: Record<string, string> = { won: uiText('Won'), lost: uiText('Lost: the customer declined'), cancelled: uiText('Cancelled'), done: uiText('Done') };
const place = (country: string | null, port: string | null) => [port, country].filter(Boolean).join(', ') || '—';

/** The names on the step bar. */
const STEP_NAME: Record<StepKey, string> = {
  enquiry: uiText('Enquiry'), quote: uiText('Quote'), booking: uiText('Booking'), documents: uiText('Documents'),
  tracking: uiText('Tracking'), customs: uiText('Customs'), delivery: uiText('Delivery'), invoice: uiText('Invoice'),
};
interface References { shipment: { id: string; reference: string } | null; bookings: Array<{ id: string; reference: string }>; bookingNo: string | null; blNo: string | null; containers: string[] }

/**
 * One job, one page. At the top: the job number, the customer and the route, and a bar of steps. The step being worked on is open with one action; finished steps are ticked, later ones are named.
 * The shipment file (documents, problems, timeline) is the Documents step and tracking is the Tracking step: nobody has to leave the job for them. Everything not needed every day is under "More details".
 */
export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ step?: string; tab?: string; view?: string; sstep?: string }> }) {
  const tr = await getTr();
  const { id } = await params;
  const sp = await searchParams;
  const [job, catalogue] = await Promise.all([
    api<JobDetailData>(`/jobs/${id}`).catch((e: { status?: number }) => { if (e.status === 404) notFound(); throw e; }),
    api<DepartmentInfo[]>('/departments'),
  ]);
  // Prices and margins are Sales' alone: the API answers 404 to anyone outside Sales, so the panel simply is not there.
  const sales = await api<SalesViewData>(`/jobs/${id}/sales`).catch(() => null);
  const [file, customs, declaration, transport, accounts, late, d, lateReqs, replies, haulReplies, refs] = await Promise.all([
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
    api<References>(`/jobs/${id}/references`).catch(() => null),
  ]);
  const countryInfo = declaration ? await api<CustomsCountryData>(`/jobs/${id}/customs-country`).catch(() => null) : null;
  const linesInfo = declaration ? await api<LinesData>(`/jobs/${id}/declaration/lines`).catch(() => null) : null;
  const filingInfo = declaration ? await Promise.all([api<FilingData['national']>(`/jobs/${id}/declaration/national-status`).catch(() => null), api<FilingData['broker']>(`/jobs/${id}/customer-customs/broker`).catch(() => [])]) : null;
  const resultInfo = declaration ? await api<ResultData>(`/jobs/${id}/declaration/result`).catch(() => null) : null;
  const paymentsInfo = declaration ? await api<PaymentsData>(`/jobs/${id}/payments`).catch(() => null) : null;
  const freeInfo = declaration ? await api<FreeTimeData>(`/jobs/${id}/free-time`).catch(() => null) : null;
  const timelineInfo = declaration ? await api<TimelineData>(`/jobs/${id}/timeline`).catch(() => null) : null;
  const regimeInfo = declaration ? await api<RegimeData>(`/jobs/${id}/declaration/regime`).catch(() => null) : null;
  const trail = await api<{ items: TrailItem[] }>(`/jobs/${id}/ai-trail`).catch(() => ({ items: [] as TrailItem[] }));
  const me = await getMe();
  const managers = job.current_department === 'sales' && job.status === 'open' && mayAllocateEnquiry(me) ? await api<SalesManagerOption[]>('/sales/managers').catch(() => null) : null;
  const info = catalogue.find((c) => c.department === job.current_department)!;
  const progress = sales && job.current_department === 'sales' && job.status === 'open' ? salesProgress(sales) : null;
  const docNow = job.current_department === 'documentation' && job.status === 'open' ? documentationNow(file, job.stage) : null;
  const trNow = job.current_department === 'transport' && job.status === 'open' ? transportNow(transport, job.stage) : null;
  const deptNow = docNow ?? trNow;
  const inSales = job.current_department === 'sales';
  const dept = (x: string | null) => catalogue.find((c) => c.department === x)?.short ?? x ?? '';

  const steps = jobSteps(job, me?.modules);
  const now = currentStep(job);
  const asked = STEP_KEYS.find((k) => k === sp.step);
  const shown: StepKey = asked && steps.some((x) => x.key === asked) ? asked : now;
  // The bar of a Sales job shows the Sales work (Partner quotes, Compare and choose, Quote the customer, Booking), not the whole shipment. It is used while Sales holds the job, and always for a Sales-only company
  // (which has no later steps). Once the job has gone on and the company licenses more, the bar shows the shipment's steps again.
  const salesOnly = steps.every((x) => STEP_MODULE[x.key] === 'sales');
  const salesBar = sales && ((inSales && job.status === 'open') || salesOnly) ? salesProgress(sales) : null;
  const salesNow: SalesStepKey = salesBar ? (salesBar.current === 'handover' ? 'booking' : salesBar.current) : 'partners';
  const salesTab: SalesStepKey = (['partners', 'compare', 'customer', 'booking'] as const).find((k) => k === sp.sstep) ?? salesNow;
  const stateOf = steps.find((x) => x.key === shown)?.state ?? 'current';
  const canFile = !!job.shipment_id && worksShipmentFiles(me);
  // The Documents step is split in two: Information (what to look up) and Actions (what is also in Tasks: problems to settle, documents to review, messages to send). Information is shown first.
  const view: 'info' | 'actions' = sp.view === 'actions' ? 'actions' : 'info';
  const actionCount = file && 'signals' in file && file.signals ? file.signals.problems.length + file.signals.toReview + file.messages.filter((m) => m.status === 'draft').length + (file.mismatches.length ? 1 : 0) : 0;
  // What the documents say that the job does not: a small marker beside the route, the same check as before (documents win; the job's typed value is shown in the Documents step).
  const differs = (f: string) => !!(file && 'mismatches' in file && file.mismatches.some((m) => m.field === f));
  const facts: Array<[string, string]> = ([
    [tr('Cargo'), job.commodity ?? ''],
    [tr('Load'), [job.mode, job.direction].filter(Boolean).join(' · ')],
    [tr('Containers'), job.container_count ? `${job.container_count} × ${job.container_type ?? 'container'}` : ''],
    [tr('Weight / volume'), [job.weight_kg ? tr('{weight_kg} kg', { weight_kg: job.weight_kg }) : '', job.volume_cbm ? tr('{volume_cbm} cbm', { volume_cbm: job.volume_cbm }) : ''].filter(Boolean).join(' · ')],
    [tr('Incoterm'), job.incoterm ?? ''],
    [tr('Cargo ready'), job.ready_date ? fmtDay(job.ready_date) : ''],
    [tr('Needed by'), job.required_by ? fmtDay(job.required_by) : ''],
    [tr('Customer email'), job.customer_email ?? ''],
  ] as Array<[string, string]>).filter(([, v]) => v);
  const refLine = [refs?.shipment?.reference, ...(refs?.bookings ?? []).map((b) => b.reference), refs?.bookingNo, refs?.blNo && `B/L ${refs.blNo}`].filter(Boolean);

  const stepBody = (key: StepKey) => {
    switch (key) {
      case 'enquiry': case 'quote': case 'booking':
        return (
          <div className="stack">
            <LateRequestsPanel requests={lateReqs} canWork={job.access === 'work'} />
            {late?.proposal && <LateAmendmentPanel jobId={job.id} d={late} />}
            {sales ? <SalesPanel jobId={job.id} v={sales} replies={replies} tab={salesTab} /> : <p className="secondary"><T>Sales handled this step.</T></p>}
            {(inSales || job.allocation) && <Card className="card-pad"><AllocateControl jobId={job.id} current={job.allocation} managers={managers} /></Card>}
            {(() => {
              const dd = (job.details ?? {}) as { from?: string; subject?: string; mail_where?: { received_at?: string | null } };
              return dd.mail_where ? <Card className="card-pad"><EnquiryMail jobId={job.id} from={dd.from ?? null} subject={dd.subject ?? null} receivedAt={dd.mail_where.received_at ?? null} canRead={job.access === 'work'} /></Card> : null;
            })()}
          </div>
        );
      case 'documents':
        return (
          <div className="stack">
            <nav className="jview" aria-label={tr('Show')} data-testid="job-view">
              <Link href={`/jobs/${job.id}?step=documents`} scroll={false} aria-current={view === 'info' ? 'page' : undefined} data-testid="view-info"><T>Information</T></Link>
              <Link href={`/jobs/${job.id}?step=documents&view=actions`} scroll={false} aria-current={view === 'actions' ? 'page' : undefined} data-testid="view-actions"><T>To do on this job</T>{actionCount > 0 && <b className="badge">{actionCount}</b>}</Link>
            </nav>
            {view === 'actions' ? (
              <>
                <p className="secondary" style={{ margin: 0 }}><T>These are also in your Tasks.</T></p>
                {file && <FilePanel jobId={job.id} f={file} embedded />}
                {canFile && job.shipment_id && <ShipmentFileView id={job.shipment_id} embedded={{ jobId: job.id }} view="actions" />}
              </>
            ) : canFile && job.shipment_id ? <><DocumentChecklist jobId={job.id} canWork={job.access === 'work'} /><ShipmentFileView id={job.shipment_id} tab={sp.tab} embedded={{ jobId: job.id }} view="info" /></> : <p className="secondary"><T>The shipment file is not open yet.</T></p>}
          </div>
        );
      case 'tracking':
        return job.shipment_id ? <TrackingStep id={job.shipment_id} /> : <p className="secondary"><T>Tracking starts when the shipment file is open.</T></p>;
      case 'customs':
        return (
          <div className="stack">
            {declaration && countryInfo && <CustomsCountryNote jobId={job.id} data={countryInfo} canSet={!!me?.permissions.includes('job.work')} />}
            {declaration && resultInfo && declaration.declaration && !['draft', 'ready'].includes(declaration.declaration.status) && <ResultRecord jobId={job.id} data={resultInfo} canRecord={!!me?.permissions.includes('declaration.file') && declaration.can_work} />}
            {declaration && paymentsInfo && <PaymentsPanel jobId={job.id} data={paymentsInfo} canWork={!!me?.permissions.includes('job.work')} />}
            {declaration && freeInfo && <FreeTimePanel jobId={job.id} data={freeInfo} canWork={!!me?.permissions.includes('job.work')} />}
            {me && !me.modules.includes('accounts') && <p className="small"><a href={`/api/proxy/jobs/${job.id}/charges.csv`} data-testid="charges-csv"><T>Download the charges summary (CSV)</T></a> <span className="muted"><T>Your invoicing is outside MARSA: this lists what was paid and what is owed on this job.</T></span></p>}
            <AiTrailPanel items={trail.items.filter((i) => i.kind === 'tariff_code' || i.kind === 'arabic_translation' || i.kind === 'reply_classification' || i.kind === 'status_reading' || i.kind === 'document_classification')} />
            {declaration && regimeInfo && <RegimePanel jobId={job.id} data={regimeInfo} canDeclare={!!me?.permissions.includes('declaration.file')} />}
            {declaration && timelineInfo && <TimelinePanel jobId={job.id} data={timelineInfo} canWork={!!me?.permissions.includes('job.work')} />}
            {declaration && <FilingPackView jobId={job.id} />}
            {declaration && filingInfo?.[0] && <FilingControls jobId={job.id} data={{ national: filingInfo[0], broker: filingInfo[1] as FilingData['broker'], country: countryInfo?.country ?? null, brokerRequired: !!countryInfo?.broker_required }} canConfirm={!!me?.permissions.includes('declaration.file') && declaration.can_work} canManage={!!me?.permissions.includes('job.work')} />}
            {declaration && linesInfo && <DeclarationLines jobId={job.id} data={linesInfo} canEdit={!!me?.permissions.includes('job.work') && declaration.can_work} canConfirm={!!me?.permissions.includes('declaration.file') && declaration.can_work} />}
            {declaration && <DeclarationPanel jobId={job.id} v={declaration} canFile={!!me?.permissions.includes('declaration.file')} />}
            {customs && <CustomsPanel jobId={job.id} c={customs} d={d} />}
            {!declaration && !customs && <p className="secondary"><T>Customs handles this step.</T></p>}
          </div>
        );
      case 'delivery':
        return transport ? <TransportPanel jobId={job.id} v={transport} replies={haulReplies} /> : <p className="secondary"><T>Transport handles this step.</T></p>;
      case 'invoice':
        return accounts ? <AccountsPanel jobId={job.id} v={accounts} /> : <p className="secondary"><T>Accounts handles this step.</T></p>;
    }
  };

  return (
    <>
      <div className="page-head job-head">
        <h1>{job.reference}</h1>
        <StatusPill tone={job.access === 'view' ? 'neutral' : progress ? progress.now.tone : deptNow ? deptNow.tone : job.status === 'open' ? 'need' : 'neutral'}><TD>{dept(job.current_department)}</TD> · {progress ? <TD vars={progress.now.label.v}>{progress.now.label.t}</TD> : deptNow ? <TD vars={deptNow.label.v}>{deptNow.label.t}</TD> : job.status === 'open' ? <TD>{job.stage_label}</TD> : <TD>{JOB_END[job.status] ?? job.status}</TD>}</StatusPill>
      </div>
      <p className="job-line" data-testid="job-line">
        <b dir="auto">{job.customer_name ?? tr('Customer not read yet')}</b>
        <span> · {place(job.origin_country, job.origin_port)} → {place(job.destination_country, job.destination_port)}</span>
        {(differs('origin') || differs('destination')) && <Link className="muted small" href={`/jobs/${job.id}?step=documents`} data-testid="route-differs"> · <T>the documents say something different</T></Link>}
      </p>
      {refLine.length > 0 && (
        <details className="refs" data-testid="references"><summary><T>References</T></summary>
          <ul>
            {refs?.shipment && <li><span className="muted"><T>Shipment file</T></span> <b className="mono">{refs.shipment.reference}</b></li>}
            {refs?.bookings.map((b) => <li key={b.id}><span className="muted"><T>Booking</T></span> <b className="mono">{b.reference}</b></li>)}
            {refs?.bookingNo && <li><span className="muted"><T>Carrier booking number</T></span> <b className="mono">{refs.bookingNo}</b></li>}
            {refs?.blNo && <li><span className="muted"><T>B/L number</T></span> <b className="mono">{refs.blNo}</b></li>}
            {refs && refs.containers.length > 0 && <li><span className="muted"><T>Containers</T></span> <b className="mono">{refs.containers.join(', ')}</b></li>}
          </ul>
        </details>
      )}
      {job.handed_person && job.status === 'open' && <p className="secondary" data-testid="handed-to" style={{ margin: '0 0 12px' }}><T>Handed to</T> <b dir="auto">{job.handed_person.name}</b> ({dept(job.handed_person.department)})</p>}
      <HandoverBanner jobId={job.id} />
      {job.details?.paused && job.status === 'open' && <PausedBanner jobId={job.id} paused={job.details.paused} canWork={job.access === 'work'} />}
      {job.status === 'open' && job.current_department === 'sales' && job.access === 'work' && me?.modules.includes('sales') && <JobOutcome jobId={job.id} canWon={job.stage === 'booked' && !me.modules.includes('ops_docs')} />}

      <OutsideSteps jobId={job.id} canWork={job.access === 'work'} />
      {salesBar ? (
        <nav className="jsteps" aria-label={tr('Steps of this job')} data-testid="job-steps" style={{ ['--n' as string]: salesBar.steps.length, ['--i' as string]: salesBar.steps.findIndex((x) => x.key === salesNow), ['--from' as string]: Math.max(0, salesBar.steps.findIndex((x) => x.key === salesNow) - 1) }}>
          <ol>
            {salesBar.steps.map((x) => (
              <li key={x.key} data-state={x.status === 'todo' ? 'future' : x.status} data-step={x.key} aria-current={x.key === salesTab ? 'step' : undefined}>
                <Link href={`/jobs/${job.id}?sstep=${x.key}`} scroll={false} data-testid={`stab-${x.key}`}>
                  <span className="jstep-dot" aria-hidden>{x.status === 'done' ? <Icon name="check" size={14} /> : null}</span>
                  <span className="jstep-name"><TD>{x.title}</TD></span>
                </Link>
              </li>
            ))}
          </ol>
          {!salesBar.left && <span className="jship" aria-hidden data-testid="job-ship"><Ship size={40} className="ship-sail-job" /></span>}
        </nav>
      ) : <nav className="jsteps" aria-label={tr('Steps of this job')} data-testid="job-steps" style={{ ['--n' as string]: steps.length, ['--i' as string]: Math.max(0, steps.findIndex((x) => x.state === 'current')), ['--from' as string]: Math.max(0, steps.findIndex((x) => x.state === 'current') - 1) }}>
        <ol>
          {steps.map((x) => (
            <li key={x.key} data-state={x.state} data-step={x.key} aria-current={x.key === shown ? 'step' : undefined}>
              <Link href={`/jobs/${job.id}?step=${x.key}`} scroll={false}>
                <span className="jstep-dot" aria-hidden>{x.state === 'done' ? <Icon name="check" size={14} /> : null}</span>
                <span className="jstep-name"><TD>{STEP_NAME[x.key]}</TD></span>
              </Link>
            </li>
          ))}
        </ol>
        {steps.some((x) => x.state === 'current') && <span className="jship" aria-hidden data-testid="job-ship"><Ship size={40} className="ship-sail-job" /></span>}
      </nav>
      }

      <section className="jstep-body" data-testid="job-step-body" data-step={shown} data-state={stateOf}>
        {stateOf === 'future' && <p className="secondary" data-testid="step-future"><T>This step has not started yet.</T></p>}
        {stateOf !== 'future' && stepBody(shown)}
        {shown === now && job.status === 'open' && (shown !== 'documents' || view === 'actions') && <Card className="card-pad" data-testid="step-action"><JobActions job={job} catalogue={catalogue} modules={me?.modules} /></Card>}
      </section>

      <div style={{ marginBlockStart: 24 }}>
        <Details label={tr('More details')}>
          <div className="stack" style={{ marginBlockStart: 12 }} data-testid="more-details">
            <Card className="card-pad">
              <h2 className="card-title" style={{ marginBlockEnd: 12 }}><TD>{info.label}</TD></h2>
              <JobStepper info={info} stage={progress?.current === 'booking' || progress?.current === 'handover' ? 'booked' : job.stage} />
            </Card>
            {facts.length > 0 && (
              <Card className="card-pad"><dl className="job-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd dir="auto">{v}</dd></div>)}</dl></Card>
            )}
            {job.access === 'work' && <Card className="card-pad"><Details label={tr('Edit details')}><JobForm job={job} /></Details></Card>}
            <Card className="card-pad">
              <h2 className="card-title" style={{ marginBlockEnd: 12 }}><T>What happened</T></h2>
              <JobTimeline events={job.events.map((e) => ({ id: e.id, summary: e.summary, code: e.code, params: e.params, auto: e.actor.startsWith('service:'), department: e.department ? dept(e.department) : null, at: e.created_at }))} />
            </Card>
            <p className="muted small mono" data-testid="internal-ids">{job.id}{job.shipment_id ? ` · ${job.shipment_id}` : ''}</p>
          </div>
        </Details>
      </div>
    </>
  );
}
