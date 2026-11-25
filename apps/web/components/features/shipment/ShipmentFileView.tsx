import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api, lang, me as getMe, t, getTr } from '@/lib/api';
import { DEADLINE_LABEL, DEADLINE_LABEL_AR, DOC_LABEL, ROLE_LABEL, fmtInZone, fmtShort, reasonText, relHours } from '@/lib/format';
import { fill, type Dict } from '@/lib/i18n';
import type { MailStatus, ShipmentFile, ShipmentFinding, TariffLookupResult } from '@/lib/types';
import { ProvenanceProvider } from '@/components/features/findings/Provenance';
import { SummaryValue } from '@/components/features/shipment/SummaryValue';
import { Upload } from '@/components/features/shipment/Upload';
import { Icon } from '@/components/ui';
import { AutoRefresh } from '@/components/features/shipment/AutoRefresh';
import { DraftMessage, type SavedDraft } from '@/components/features/shipment/DraftMessage';
import { FindingPanel } from '@/components/features/findings/FindingPanel';
import { RetryExtraction } from '@/components/features/shipment/RetryExtraction';
import { ShipmentActions } from '@/components/features/shipment/ShipmentActions';
import { TariffLine } from '@/components/features/shipment/TariffLine';
import { VoyagePanel, type Voyage } from '@/components/features/shipment/VoyagePanel';
import { ReadAgain } from '@/components/features/shipment/ReadAgain';
import { DocumentsChecklist } from '@/components/features/shipment/DocumentsChecklist';
import { ReplacementCard } from '@/components/features/shipment/ReplacementCard';
import { SanctionsPanel, type SanctionsState } from '@/components/features/sanctions/SanctionsPanel';
import { People } from '@/components/features/shipment/People';
import { TariffLookupAny } from '@/components/features/shipment/TariffLookupAny';
import { StatusPill, type Tone } from '@/components/ui';
import { actionLabel, actorLabel } from '@/lib/audit-labels';
import { BackLink } from '@/components/layout/BackLink';
import { T, TD } from '@/components/T';
import { inDocumentScope } from '@/lib/doc-scope';
import { uiText } from '@/lib/tr';

/** Shipment view, arranged as docs/design/marsa-demo.html: header, cut-off strip, documents | reference + findings. */
const TABS = [
  { id: 'documents', label: uiText('Documents'), icon: 'file' },
  { id: 'people', label: uiText('People'), icon: 'users' },
  { id: 'timeline', label: uiText('Timeline'), icon: 'clock' },
  { id: 'tariff', label: uiText('Tariff lookup'), icon: 'search' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/**
 * One shipment file: documents, problems, timeline. Opened on its own at /shipments/[id] (a file with no job), and INSIDE its job as the Documents step (`embedded`), where the job's own header
 * replaces this one and the tab links stay on the job page.
 */
export async function ShipmentFileView({ id, tab: asked, embedded, view }: { id: string; tab?: string; embedded?: { jobId: string }; view?: 'info' | 'actions' }) {
  // Inside a job the file is split in two: what to look up (information) and what to do (the problems to settle). Standing alone it is shown whole.
  const showInfo = view !== 'actions', showActions = view !== 'info';
  const tr = await getTr();
  const here = embedded ? `/jobs/${embedded.jobId}?step=documents` : `/shipments/${id}`;
  const tab: Tab = TABS.some((t) => t.id === asked) ? (asked as Tab) : 'documents';
  const d = await t();
  const me = await getMe();
  const can = (p: string) => !!me?.permissions.includes(p);
  const cutLabel = (await lang()) === 'ar' ? DEADLINE_LABEL_AR : DEADLINE_LABEL;
  let data: ShipmentFile;
  try {
    data = await api<ShipmentFile>(`/shipments/${id}`);
  } catch (e) {
    if ((e as { status?: number }).status === 404) { if (embedded) return null; notFound(); }
    throw e;
  }
  const { shipment: s, header: h } = data;
  const docsHere = data.documents.filter((x) => inDocumentScope(x.doc_type, me?.departments ?? []));
  const docsElsewhere = data.documents.filter((x) => !inDocumentScope(x.doc_type, me?.departments ?? []));
  const mailStatus = can('message.draft') ? await api<MailStatus>('/mail/status').catch(() => null) : null;
  const savedDrafts = can('message.draft') ? await api<SavedDraft[]>(`/shipments/${id}/message-drafts`).catch(() => [] as SavedDraft[]) : [];
  const voyage = await api<Voyage>(`/shipments/${id}/voyage`).catch(() => null);
  const sanctionsState = await api<SanctionsState>(`/shipments/${id}/sanctions`).catch(() => null);
  const reread = can('team.manage') ? await api<{ enabled: boolean; documents: number; note: string }>(`/shipments/${id}/reextract`).catch(() => null) : null;
  const mb = mailStatus?.mailbox ?? null;
  const sendReady = !!mb && mb.status === 'connected' && mb.send_allowed && !mb.send_paused;
  const now = Date.now();
  const open = data.findings.filter((f) => f.state === 'open');
  const closed = data.findings.filter((f) => f.state !== 'open');
  const blocking = open.filter((f) => f.severity === 'blocking');
  const upcoming = data.deadlines.filter((x) => new Date(x.due_at).getTime() > now);
  const next = upcoming.find((x) => x.kind !== 'etd' && !x.kind.startsWith('eta')) ?? upcoming[0];
  const processing = data.documents.some((doc) => doc.status === 'received' || doc.status === 'extracting');
  const retryable = data.documents.filter((doc) => doc.can_retry_extraction).length;

  const lane = h.pol || h.pod
    ? <>{port(h.pol)} → {port(h.pod)}</>
    : s.origin_country || s.destination_country
      ? <>{s.origin_country ?? '?'} → {s.destination_country ?? '?'}</>
      : <span className="muted"><T>Route not known yet</T></span>;
  const etd = h.etd.at ? fmtShort(h.etd.at, h.etd.timezone ?? undefined) : h.etd.raw;

  let risk = <span className="riskline">{d.noFindings}</span>;
  if (blocking.length && next) {
    risk = <span className="riskline sig">{fill(d.blockingLine, { n: blocking.length, deadline: cutLabel[next.kind] ?? next.kind, h: relHours(next.due_at, now).text.replace(/^in /, '') })}</span>;
  } else if (open.length) {
    risk = <span className="riskline sig">{fill(d.openFindingsN, { n: open.length })}</span>;
  }

  return (
    <ProvenanceProvider>
      <AutoRefresh active everyMs={processing ? 5000 : 20000} />
      <div className="sview">
        {!embedded && <BackLink href={s.archived_at ? '/shipments?archived=1' : '/shipments'}><T>All shipments</T></BackLink>}
        {!embedded ? <header className="jobbar">
          <h1 className="mono">{s.reference}</h1>
          <div className="route">
            {lane}
            {[s.mode, h.equipment].filter(Boolean).length > 0 && <> · {[s.mode, h.equipment].filter(Boolean).join(' · ')}</>}
            {s.direction && <span className="muted"> · {s.direction}</span>}
            {s.is_retrospective && <span className="pill" style={{ marginInlineStart: 8 }}><T>retrospective audit</T></span>}
          </div>
          <div className="vessel">
            {[[h.vessel, h.voyage].filter(Boolean).join(' '), etd ? `ETD ${etd}` : null].filter(Boolean).join(' · ')}
            {(s.booking_no || s.bl_no) && <div className="mono small">{[s.booking_no, s.bl_no && `B/L ${s.bl_no}`].filter(Boolean).join(' · ')}</div>}
          </div>
          {(can('shipment.create') || can('shipment.archive') || can('shipment.delete')) && (
            <ShipmentActions key={JSON.stringify(s)} s={s} documents={data.documents.length} canEdit={can('shipment.create')} can={{ archive: can('shipment.archive'), del: can('shipment.delete') }} d={d} />
          )}
        </header> : null}

        {showInfo && <div className="cutstrip" aria-label={d.deadlines}>
          {data.deadlines.length === 0 && <span className="muted small">{d.noDeadlines}</span>}
          {data.deadlines.map((x) => {
            const past = new Date(x.due_at).getTime() < now;
            return (
              <div key={x.kind} className={`cut ${past ? 'past' : x.kind === next?.kind ? 'near' : ''}`} title={x.timezone}>
                <span className="cut-l">{cutLabel[x.kind] ?? x.kind}</span>
                <span className="cut-v mono">{fmtShort(x.due_at, x.timezone, true)}</span>
              </div>
            );
          })}
          {risk}
        </div>}

        <div className="stabs">
          <nav className="stab-nav" aria-label={tr('Shipment sections')}>
            {showInfo && TABS.filter((t) => t.id === 'documents' || t.id === 'timeline' || tab === t.id).map((t) => (
              <Link key={t.id} href={t.id === 'documents' ? here : `${here}${embedded ? '&' : '?'}tab=${t.id}`} scroll={false} replace
                className={`stab ${tab === t.id ? 'on' : ''}`} aria-current={tab === t.id ? 'page' : undefined}>
                <Icon name={t.icon} size={18} /><TD>{t.label}</TD>
                {t.id === 'timeline' && data.timeline.length > 0 && <span className="stab-n">{data.timeline.length}</span>}
              </Link>
            ))}
            {showInfo && ((tab as string) !== 'people' || (tab as string) !== 'tariff') ? (
              <details className="stab-more" data-testid="tabs-more"><summary className="stab"><Icon name="more" size={18} /><T>More</T></summary>
                <div className="stab-more-list">
                  {tab !== 'people' && <Link href={`${here}${embedded ? '&' : '?'}tab=people`} scroll={false} replace className="stab"><Icon name="users" size={18} /><T>People</T></Link>}
                  {tab !== 'tariff' && <Link href={`${here}${embedded ? '&' : '?'}tab=tariff`} scroll={false} replace className="stab"><Icon name="search" size={18} /><T>Tariff lookup</T></Link>}
                </div>
              </details>
            ) : null}
          </nav>
          <div className="stab-panel">
        {tab === 'people' && <People shipmentId={s.id} />}
        {tab === 'tariff' && <TariffSection data={data} d={d} />}
        {tab === 'timeline' && (
          <section className="summary">
            <div className="summary-head"><b>{d.timeline}</b><span>{data.timeline.length} <T>event</T>{data.timeline.length === 1 ? '' : 's'}</span></div>
            {data.timeline.length === 0 ? <div className="empty" style={{ padding: 16 }}><T>Nothing recorded yet.</T></div> : (
              <div className="timeline-list">
                {data.timeline.map((e, i) => {
                  const who = actorLabel(e.actor, e.actor_name, e.actor_unverified);
                  return (
                    <div key={i} className="tl-row">
                      <span className="muted">{fmtInZone(e.at)}</span>
                      <span>{actionLabel(e.action, e.data)}</span>
                      <span className="muted">{who.name}{who.unverified && <span className="unverified" title={tr('Recorded before sign-in existed: the name was not checked')}><T>unverified</T></span>}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
        {tab === 'documents' && <>
        {showInfo && <DocumentsChecklist checklist={data.checklist} shipmentId={s.id} canAdd={can('document.upload') && !s.archived_at} from={here} docTypes={Object.entries(DOC_LABEL).map(([id, label]) => ({ id, label }))} />}

        {showInfo && sanctionsState && <details className="disclosure" data-testid="sanctions-more" open={sanctionsState.blocked || sanctionsState.hits.length > 0}><summary><T>Sanctions check</T></summary><SanctionsPanel shipmentId={s.id} s={sanctionsState} t={Object.fromEntries(Object.entries(d).filter(([k]) => /^sx_/.test(k))) as Record<string, string>} canScreen={can('finding.resolve')} /></details>}
        {showInfo && voyage?.enabled && <VoyagePanel shipmentId={s.id} voyage={voyage} canEdit={can('document.upload') && !s.archived_at} />}

        <div className="cols">
          {showInfo && <section className="col left">
            <div className="col-title">
              <h2>{d.docsReceived}</h2>
              <em>{fill(d.docsCount, { n: data.documents.length })}</em>
              {can('document.upload') && !s.archived_at && <Upload shipmentId={s.id} d={d} variant="button" />}
            </div>
            {can('finding.resolve') && retryable > 1 && (
              <div style={{ marginBlockEnd: 10 }}><RetryExtraction target={{ shipmentId: s.id }} label={fill(d.retryAll, { n: retryable })} d={d} /></div>
            )}
            {reread?.enabled && !s.archived_at && <ReadAgain shipmentId={s.id} documents={reread.documents} note={reread.note} />}
            {can('finding.resolve') && data.replacements.map((r) => (
              <ReplacementCard key={r.id} p={r} shipmentId={s.id} problem={data.findings.find((f) => f.id === r.finding_id)?.title ?? null} />
            ))}
            {docsHere.map((doc) => <DocCard key={doc.id} doc={doc} data={data} d={d} canReview={can('finding.resolve')} canUpload={can('document.upload')} now={now} />)}
            {docsElsewhere.length > 0 && (
              <details className="disclosure" data-testid="other-documents"><summary><T>Documents from other departments</T> ({docsElsewhere.length})</summary>
                <div className="stack" style={{ marginBlockStart: 10 }}>{docsElsewhere.map((doc) => <DocCard key={doc.id} doc={doc} data={data} d={d} canReview={can('finding.resolve')} canUpload={can('document.upload')} now={now} />)}</div>
              </details>
            )}
          </section>}

          <section className="col">
            {showActions && (open.length === 0 ? (processing ? null :
              <div className="all-checked" role="status"><T>No open problems: everything checked ✓</T></div>
            ) : (<>
            {open.map((f) => (
              <div key={f.id}>
                <FindingPanel f={f} d={d} canResolve={can('finding.resolve')} canComment={can('finding.resolve') || can('message.draft')} />
                {!s.is_retrospective && can('message.draft') && (
                  <DraftMessage
                    findingId={f.id} draft={f.draft} toLabel={ownerLabel(f, d)} d={d}
                    ctx={{ shipmentId: s.id, reference: s.reference, title: f.title, to: f.owner_contact.email ? [f.owner_contact.email] : [], mailboxId: mb?.id ?? null,
                      sendReady, canSend: can('message.approve_send'), canDraft: can('message.draft'), saved: savedDrafts.find((x) => x.finding_id === f.id) ?? null }} />
                )}
              </div>
            ))}
            </>))}
            {showInfo && <><div className="col-title">
              <h2>{d.shipmentRef}</h2>
              <em>{refSource(data)}</em>
            </div>
            <div className="summary">
              <div className="summary-head"><b>{d.checkedAgainst}</b><span>{fill(d.fieldsN, { n: data.summary.length })}</span></div>
              <div className="ref-fields">
                {data.summary.length === 0 && <div className="empty">{d.noReference}</div>}
                {data.summary.map((row) => {
                  const bad = row.values.filter((v) => v.flagged);
                  const checked = !bad.length && row.values.length > 1;
                  const code = row.path.startsWith('cargo.hs') || row.path.startsWith('cargo.containers');
                  const refVal = row.reference
                    ? row.path.endsWith('[*]') || row.path.includes('[*]')
                      ? [...new Set(row.values.filter((v) => !v.flagged).map((v) => v.raw))].join(' · ')
                      : null
                    : null;
                  return (
                    <div key={row.path} className={`f ${bad.length ? 'conflict' : checked ? 'checked' : ''}`}>
                      <span className="f-l">{row.label}</span>
                      <span className={`f-v ${code ? 'mono' : ''}`}>
                        {refVal ?? (row.reference ? <SummaryValue fieldId={row.reference.fieldId} raw={row.reference.raw} mono={code || /^cargo\.(package|gross|volume)/.test(row.path)} /> : '—')}
                      </span>
                      <span className="f-c">
                        {bad.length
                          ? bad.map((v) => fill(d.onDoc, { v: v.raw, doc: (DOC_LABEL[v.docType] ?? v.docType).toLowerCase() })).join('; ')
                          : checked ? '✓' : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            </>}
            {showActions && closed.length > 0 && (
              <details className="closed-findings">
                <summary>{fill(d.closedN, { n: closed.length })}</summary>
                {closed.map((f) => <FindingPanel key={f.id} f={f} d={d} canResolve={can('finding.resolve')} canComment={can('finding.resolve') || can('message.draft')} />)}
              </details>
            )}
          </section>
        </div>
        </>}
          </div>
        </div>
      </div>
    </ProvenanceProvider>
  );
}

type Doc = ShipmentFile['documents'][number];

/** Every HS code read from the shipment's documents, looked up in the tariff as printed. */
async function TariffSection({ data, d }: { data: ShipmentFile; d: Dict }) {
  const sources = new Map<string, Set<string>>();
  for (const doc of data.documents) {
    for (const f of doc.fields) {
      if (!f.path.startsWith('cargo.hs_codes') || !f.value_raw?.trim()) continue;
      const raw = f.value_raw.trim();
      if (!sources.has(raw)) sources.set(raw, new Set());
      sources.get(raw)!.add(doc.doc_type ? DOC_LABEL[doc.doc_type] ?? doc.label : doc.filename);
    }
  }
  const looked = await Promise.all([...sources].map(async ([raw, docs]) => ({
    raw, docs,
    r: await api<TariffLookupResult>(`/customs-lookup/${encodeURIComponent(raw)}`).catch(() => null),
  })));
  // Codes printed differently (dots, spaces) that resolve to the same line are shown once.
  const lines = new Map<string, { raws: Set<string>; docs: Set<string>; r: TariffLookupResult | null }>();
  for (const x of looked) {
    const key = x.r?.code12 ?? `raw:${x.raw}`;
    const cur = lines.get(key) ?? { raws: new Set<string>(), docs: new Set<string>(), r: x.r };
    cur.raws.add(x.raw);
    x.docs.forEach((doc) => cur.docs.add(doc));
    lines.set(key, cur);
  }

  return (
    <section className="summary tariff">
      <div className="summary-head"><b>{d.tariffLookup}</b><span>{tariffCount([...lines.values()])}</span></div>
      <p className="tariff-src muted small">{d.tariffSource}</p>
      {lines.size === 0 && <div className="empty" style={{ padding: 16 }}>{d.tariffNoCodes}</div>}
      {[...lines.values()].map((x) => (
        <div key={[...x.raws].join('|')} className="tariff-line">
          <div className="tariff-code">
            <b className="mono">{[...x.raws].join(' · ')}</b>
            {x.r && <span className={`pill ${x.r.status === 'found' ? 'ok' : 'flag'}`}>{x.r.status === 'found' ? d.tariffFound : d.tariffNotFound}</span>}
            <span className="src">{fill(d.tariffOn, { docs: [...x.docs].join(', ').toLowerCase() })}</span>
          </div>
          {x.r ? <TariffLine r={x.r} d={d} /> : <div className="tariff-nf" style={{ color: 'var(--danger)' }}>{d.tariffError}</div>}
        </div>
      ))}
      <TariffLookupAny d={d} />
    </section>
  );
}

/** "1 code found", "2 codes · 1 not found"; shown on the closed Tariff lookup bar. */
function tariffCount(lines: Array<{ r: TariffLookupResult | null }>): string {
  if (!lines.length) return 'No codes yet';
  const bad = lines.filter((x) => x.r?.status !== 'found').length;
  const n = `${lines.length} code${lines.length === 1 ? '' : 's'}`;
  return bad ? `${n} · ${bad} not found` : `${n} found`;
}

/** Longer than this "being read" and the reading job was probably lost; the worker also re-queues on its own. */
const SLOW_READ_MS = 3 * 60_000;

async function DocCard({ doc, data, d, canReview, canUpload, now }: { doc: Doc; data: ShipmentFile; d: Dict; canReview: boolean; canUpload: boolean; now: number }) {
  const tr = await getTr();
  const reviewHref = `/review/${doc.id}?scope=doc&from=${encodeURIComponent(`/shipments/${data.shipment.id}`)}`;
  const flagged = data.findings.filter((f) => f.state === 'open' && f.subject_document_id === doc.id).length;
  const compared = data.summary.flatMap((r) => r.values).filter((v) => v.documentId === doc.id);
  const docNo = ['refs.booking_no', 'refs.invoice_no', 'refs.bl_no', 'refs.document_no']
    .map((p) => doc.fields.find((f) => f.path === p)?.value_raw).find(Boolean);

  let state: { text: string; tone: Tone; scanning?: boolean } = { text: d.received, tone: 'neutral' };
  const waiting = doc.status === 'extracting' || doc.status === 'received';
  const slow = waiting && now - new Date(doc.version_created_at).getTime() > SLOW_READ_MS;
  if (waiting) state = { text: d.checking, tone: 'wait', scanning: !slow };
  else if (doc.status === 'failed' || doc.status === 'rejected') state = { text: d.failed, tone: 'need' };
  else if (doc.status === 'triage' || doc.status === 'review' || doc.status === 'match_conflict') state = { text: d.needsReview, tone: 'need' };
  if (!doc.doc_type && doc.doc_family && doc.status === 'review') state = { text: tr('Draft or final?'), tone: 'need' };
  else if (doc.status === 'applied' || doc.status === 'review') {
    if (flagged) state = { text: fill(d.mismatchN, { n: flagged }), tone: 'need' };
    else if (doc.status === 'applied' && doc.doc_type === 'booking_confirmation') state = { text: d.summaryBuilt, tone: 'ok' };
    else if (doc.status === 'applied' && compared.length) state = { text: fill(d.matchN, { n: compared.length, m: compared.length }), tone: 'ok' };
  }

  return (
    <div className={`doc ${state.scanning ? 'scanning' : ''}`}>
      <div className="doc-name">
        <Link href={reviewHref}>{doc.doc_type ? DOC_LABEL[doc.doc_type] ?? doc.label : doc.doc_family ? doc.label : d.unclassified}{docNo ? ` ${docNo}` : ''}</Link>
      </div>
      <div className="doc-src">
        {[doc.filename + (doc.version_no > 1 ? ` · v${doc.version_no}` : ''), fmtShort(doc.version_created_at, undefined, true)].filter(Boolean).join(' · ')}
      </div>
      {doc.versions.length > 1 && (
        <details className="versions">
          <summary>{doc.versions.length - 1} <T>earlier version</T>{doc.versions.length > 2 ? 's' : ''}</summary>
          {doc.versions.slice(1).map((v) => (
            <div key={v.version_no} className="version-row">
              <span>v{v.version_no} · {v.filename}</span>
              <span className="muted small">{v.replaced_at ? tr('Replaced by v{v0} on {v1}', { v0: v.replaced_by_version_no ?? doc.version_no, v1: fmtShort(v.replaced_at, undefined, false) }) : tr('Not replaced')} · {v.source === 'email' ? tr('email') : tr('upload')}</span>
            </div>
          ))}
        </details>
      )}
      <div className="doc-state">
        <StatusPill tone={state.tone}>{state.text}</StatusPill>
        {canReview && doc.open_tasks > 0 && <Link className="small" href={reviewHref}><T>Review →</T></Link>}
        {canReview && doc.can_retry_extraction && <RetryExtraction target={{ documentId: doc.id }} label={d.retryExtraction} d={d} />}
        {canUpload && slow && <RetryExtraction target={{ readAgain: doc.id }} label={d.retryExtraction} d={d} />}
      </div>
      {slow && <div className="doc-detail">{d.slowRead}</div>}
      {!slow && doc.status_detail && state.tone !== 'ok' && <div className="doc-detail">{reasonText(doc.status_detail, doc.doc_type)}</div>}
      <div className="scanbar"><i /></div>
    </div>
  );
}

function refSource(data: ShipmentFile): string {
  const types = new Set(data.summary.map((r) => r.reference?.docType).filter(Boolean) as string[]);
  if (types.size === 1) return `derived from ${(DOC_LABEL[[...types][0]!] ?? '').toLowerCase()}`;
  return types.size ? `derived from ${types.size} documents` : '';
}

function ownerLabel(f: ShipmentFinding, d: Dict): string {
  return f.draft.to ?? fill(d.draftToParty, { role: (ROLE_LABEL[f.owner_party_role] ?? f.owner_party_role).toLowerCase() });
}

function port(p: { name: string; code: string | null } | null) {
  if (!p) return '?';
  return <>{p.name}{p.code && <span className="muted mono"> {p.code}</span>}</>;
}

