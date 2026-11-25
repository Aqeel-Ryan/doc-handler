'use client';
import { DOC_LABEL, ROLE_LABEL, fmtInZone, qar, relHours } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import type { Finding } from '@/lib/types';
import { FindingActions } from '@/components/features/findings/FindingActions';
import { useProvenance } from '@/components/features/findings/Provenance';
import { findingText } from '@/lib/finding-text';
import { T, useTr } from '@/components/T';

export function FindingCard({ f, d, showShipment = false }: { f: Finding; d: Dict; showShipment?: boolean }) {
  const tr = useTr();
  const open = useProvenance();
  const due = relHours(f.deadline_at);
  const text = findingText(f, tr);

  const isOpen = f.state === 'open';
  return (
    <article className={`finding ${isOpen ? 'open' : 'closed'}`}>
      <div className="head">
        <span className={`pill ${isOpen ? f.severity : 'ok'}`}>{isOpen ? f.severity : f.state.replace('_', ' ')}</span>
        <b>{text.title}</b>
        <span className="muted small mono">{f.rule_id}</span>
        {f.mode === 'retrospective' && <span className="pill"><T>retrospective — never messaged</T></span>}
      </div>
      <div className="bodyf">
        <div>{text.detail}</div>
        {f.field_path.startsWith('cargo.hs_codes') && <div className="muted small">{d.hsDisclaimer}</div>}
        {f.evidence && f.evidence.length > 0 && (
          <div className="evidence">
            {f.evidence.map((e) => (
              <div key={e.fieldId} className={`ev ${e.role}`}>
                <span className="who">{DOC_LABEL[e.docType] ?? e.docType}</span>
                <button className="val" onClick={() => open(e.fieldId)} title={tr('{provenance}: page {v1}, {confidence} {confidence2}', { provenance: d.provenance, v1: e.page ?? '?', confidence: d.confidence, confidence2: e.confidence })}>
                  {e.raw}
                </button>
                {e.role === 'subject' && <span className="dot flag" aria-label={tr('disagrees')} />}
              </div>
            ))}
          </div>
        )}
        <div className="meta">
          {showShipment && f.shipment_reference && <span><a href={`/shipments/${f.shipment_id}`}>{f.shipment_reference}</a></span>}
          <span>{d.owner}: <b>{ROLE_LABEL[f.owner_party_role] ?? f.owner_party_role}</b></span>
          <span title={f.deadline_basis ?? ''}>
            <T>Fix by:</T> <b>{f.deadline_at ? fmtInZone(f.deadline_at) : d.noDeadline}</b>
            {f.deadline_at && isOpen && <span className={`due ${due.cls}`}> · {due.text}</span>}
          </span>
          <span>{d.cost}: <b>{qar(f.cost_qar)}</b></span>
        </div>
        {f.deadline_basis && <div className="muted small">{f.deadline_basis}</div>}
        <FindingActions f={f} d={d} activity={f.activity} />
      </div>
    </article>
  );
}
