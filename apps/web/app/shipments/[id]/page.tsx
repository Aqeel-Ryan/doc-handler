import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api, lang, t } from '@/lib/api';
import { DEADLINE_LABEL, DEADLINE_LABEL_AR, DOC_LABEL, ROLE_LABEL, fmtInZone, relHours } from '@/lib/format';
import { fill, type Dict } from '@/lib/i18n';
import type { ShipmentFile, ShipmentFinding, TariffLookupResult } from '@/lib/types';
import { ProvenanceProvider } from '@/components/Provenance';
import { SummaryValue } from '@/components/SummaryValue';
import { Upload } from '@/components/Upload';
import { AutoRefresh } from '@/components/shipment/AutoRefresh';
import { DraftMessage } from '@/components/shipment/DraftMessage';
import { FindingPanel } from '@/components/shipment/FindingPanel';
import { ShipmentActions } from '@/components/shipment/ShipmentActions';
import { TariffLine } from '@/components/shipment/TariffLine';
import { TariffLookupAny } from '@/components/shipment/TariffLookupAny';

/** Shipment view, arranged as marsa-demo.html: header, cut-off strip, documents | reference + findings. */
export default async function ShipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await t();
  const cutLabel = (await lang()) === 'ar' ? DEADLINE_LABEL_AR : DEADLINE_LABEL;
  let data: ShipmentFile;
  try {
    data = await api<ShipmentFile>(`/shipments/${id}`);
  } catch (e) {
    if ((e as { status?: number }).status === 404) notFound();
    throw e;
  }
  const { shipment: s, header: h } = data;
  const now = Date.now();
  const open = data.findings.filter((f) => f.state === 'open');
  const closed = data.findings.filter((f) => f.state !== 'open');
  const blocking = open.filter((f) => f.severity === 'blocking');
  const upcoming = data.deadlines.filter((x) => new Date(x.due_at).getTime() > now);
  const next = upcoming.find((x) => x.kind !== 'etd' && !x.kind.startsWith('eta')) ?? upcoming[0];
  const processing = data.documents.some((doc) => doc.status === 'received' || doc.status === 'extracting');
  const missing = data.expected.filter((x) => !x.received);
  const receivedExpected = data.expected.length - missing.length;

  const lane = h.pol || h.pod
    ? <>{port(h.pol)} → {port(h.pod)}</>
    : <>{s.origin_country ?? '?'} → {s.destination_country ?? '?'}</>;
  const etd = h.etd.at ? fmtShort(h.etd.at, h.etd.timezone ?? undefined) : h.etd.raw;

  let risk = <span className="riskline">{d.noFindings}</span>;
  if (blocking.length && next) {
    risk = <span className="riskline sig">{fill(d.blockingLine, { n: blocking.length, deadline: cutLabel[next.kind] ?? next.kind, h: relHours(next.due_at, now).text.replace(/^in /, '') })}</span>;
  } else if (open.length) {
    risk = <span className="riskline sig">{fill(d.openFindingsN, { n: open.length })}</span>;
  }

  return (
    <ProvenanceProvider>
      <AutoRefresh active={processing} />
      <div className="sview">
        <header className="jobbar">
          <h1 className="mono">{s.reference}</h1>
          <div className="route">
            {lane}
            {[s.mode, h.equipment].filter(Boolean).length > 0 && <> · {[s.mode, h.equipment].filter(Boolean).join(' · ')}</>}
            {s.direction && <span className="muted"> · {s.direction}</span>}
            {s.is_retrospective && <span className="pill" style={{ marginInlineStart: 8 }}>retrospective audit</span>}
          </div>
          <div className="vessel">
            {[[h.vessel, h.voyage].filter(Boolean).join(' '), etd ? `ETD ${etd}` : null].filter(Boolean).join(' · ')}
            {(s.booking_no || s.bl_no) && <div className="mono small">{[s.booking_no, s.bl_no && `B/L ${s.bl_no}`].filter(Boolean).join(' · ')}</div>}
          </div>
        </header>
        <div className="sactions-row">
          <ShipmentActions key={JSON.stringify(s)} s={s} empty={!data.documents.length && !data.findings.length} d={d} />
        </div>

        <div className="cutstrip" aria-label={d.deadlines}>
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
        </div>

        <div className="cols">
          <section className="col left">
            <div className="col-title">
              <h2>{d.docsReceived}</h2>
              <em>{data.expected.length ? fill(d.ofExpected, { n: receivedExpected, m: data.expected.length }) : fill(d.docsCount, { n: data.documents.length })}</em>
            </div>
            <div style={{ marginBlockEnd: 10 }}><Upload shipmentId={s.id} d={d} /></div>
            {data.documents.map((doc) => <DocCard key={doc.id} doc={doc} data={data} d={d} />)}
            {missing.map((x) => (
              <div key={x.key} className="doc missing" title={x.basis}>
                <div className="doc-name">{x.label}</div>
                <div className="doc-src">{x.basis}</div>
                <div className="doc-state">{d.notReceived}</div>
              </div>
            ))}
            {data.timeline.length > 0 && (
              <details className="timeline">
                <summary>{d.timeline}</summary>
                {data.timeline.map((e, i) => (
                  <div key={i} className="tl-row">
                    <span className="mono muted">{fmtInZone(e.at)}</span><span>{e.action}</span><span className="muted">{e.actor}</span>
                  </div>
                ))}
              </details>
            )}
          </section>

          <section className="col">
            <div className="col-title">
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

            <TariffSection data={data} d={d} />

            {open.map((f) => (
              <div key={f.id}>
                <FindingPanel f={f} d={d} />
                {!s.is_retrospective && <DraftMessage findingId={f.id} draft={f.draft} toLabel={ownerLabel(f, d)} d={d} />}
              </div>
            ))}
            {closed.length > 0 && (
              <details className="closed-findings">
                <summary>{fill(d.closedN, { n: closed.length })}</summary>
                {closed.map((f) => <FindingPanel key={f.id} f={f} d={d} />)}
              </details>
            )}
          </section>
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
    <div className="summary tariff">
      <div className="summary-head"><b>{d.tariffLookup}</b><span>{d.tariffSource}</span></div>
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
    </div>
  );
}

function DocCard({ doc, data, d }: { doc: Doc; data: ShipmentFile; d: Dict }) {
  const flagged = data.findings.filter((f) => f.state === 'open' && f.subject_document_id === doc.id).length;
  const compared = data.summary.flatMap((r) => r.values).filter((v) => v.documentId === doc.id);
  const docNo = ['refs.booking_no', 'refs.invoice_no', 'refs.bl_no', 'refs.document_no']
    .map((p) => doc.fields.find((f) => f.path === p)?.value_raw).find(Boolean);

  let state = { text: d.received, cls: '' };
  if (doc.status === 'extracting' || doc.status === 'received') state = { text: d.checking, cls: 'scanning' };
  else if (doc.status === 'failed' || doc.status === 'rejected') state = { text: d.failed, cls: 'flag' };
  else if (doc.status === 'triage' || doc.status === 'review' || doc.status === 'match_conflict') state = { text: d.needsReview, cls: 'review' };
  if (!doc.doc_type && doc.doc_family && doc.status === 'review') state = { text: 'Draft or final?', cls: 'review' };
  else if (doc.status === 'applied' || doc.status === 'review') {
    if (flagged) state = { text: fill(d.mismatchN, { n: flagged }), cls: 'flag' };
    else if (doc.status === 'applied' && doc.doc_type === 'booking_confirmation') state = { text: d.summaryBuilt, cls: 'clear' };
    else if (doc.status === 'applied' && compared.length) state = { text: fill(d.matchN, { n: compared.length, m: compared.length }), cls: 'clear' };
  }

  return (
    <div className={`doc ${state.cls === 'flag' ? 'flagged' : ''} ${state.cls === 'scanning' ? 'scanning' : ''}`}>
      <div className="doc-name">
        <Link href={`/review/${doc.id}`}>{doc.doc_type ? DOC_LABEL[doc.doc_type] ?? doc.label : doc.doc_family ? doc.label : d.unclassified}</Link>
      </div>
      <div className="doc-src">
        {[docNo, doc.filename + (doc.version_no > 1 ? ` · v${doc.version_no}` : ''), fmtShort(doc.version_created_at, undefined, true)].filter(Boolean).join(' · ')}
      </div>
      <div className={`doc-state ${state.cls}`}>
        {state.text}
        {doc.open_tasks > 0 && <div><Link className="small" href={`/review/${doc.id}`}>{d.review} →</Link></div>}
      </div>
      {doc.status_detail && state.cls !== 'clear' && <div className="doc-detail">{doc.status_detail}</div>}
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

function fmtShort(iso: string, tz = 'Asia/Qatar', time = false): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, day: 'numeric', month: 'short', ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).format(new Date(iso));
}
