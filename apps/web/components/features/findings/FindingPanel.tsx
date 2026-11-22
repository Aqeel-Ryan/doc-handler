'use client';
import { DOC_LABEL, ROLE_LABEL, fmtInZone, qar } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import type { ShipmentFinding } from '@/lib/types';
import { FindingActions } from '@/components/features/findings/FindingActions';
import { useProvenance } from '@/components/features/findings/Provenance';
import { T } from '@/components/T';

/** Finding card under the shipment reference (docs/design/marsa-demo.html): one row per document, then owner, fix-by, cost. */
export function FindingPanel({ f, d, canResolve = true, canComment = true }: { f: ShipmentFinding; d: Dict; canResolve?: boolean; canComment?: boolean }) {
  const open = useProvenance();
  const isOpen = f.state === 'open';
  const evidence = f.evidence ?? [];
  const confidence = evidence.length ? Math.min(...evidence.map((e) => e.confidence)) : null;

  const c = f.owner_contact;
  const party = c.party ?? ROLE_LABEL[f.owner_party_role] ?? f.owner_party_role;
  const team = c.role === 'docs' ? 'documentation' : c.role;
  const owner = [c.name, [party, team].filter(Boolean).join(', ')].filter(Boolean).join(' — ');
  const cost = [f.cost_qar != null ? qar(f.cost_qar) : null, f.cost_note].filter(Boolean).join(' · ');

  return (
    <article id={`finding-${f.id}`} className={`sfinding ${isOpen ? '' : 'closed'} ${f.severity}`}>
      <div className="sfinding-head">
        <b>{f.title}</b>
        <span className="tag">{isOpen ? d[f.severity] : f.state.replace('_', ' ')}</span>
      </div>
      <div className="sfinding-body">
        {evidence.length > 0 ? (
          <div className="cmp">
            {evidence.map((e) => (
              <div key={e.fieldId} className="cmp-row">
                <span className="cmp-d">
                  {DOC_LABEL[e.docType] ?? e.docType}
                  {e.role === 'reference' ? ` · ${d.reference_}` : e.page ? ` · ${d.page} ${e.page}` : ''}
                </span>
                <button className={`cmp-v mono ${e.role === 'subject' ? 'bad' : ''}`} onClick={() => open(e.fieldId)} title={d.provenance}>
                  {e.raw ?? '—'}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="sfinding-detail">{f.detail}</p>
        )}
        {f.field_path.startsWith('cargo.hs_codes') && <div className="muted small">{d.hsDisclaimer}</div>}
        <dl className="meta">
          <dt>{d.owner}</dt><dd>{owner}</dd>
          <dt>{d.fixBy}</dt><dd>{f.deadline_at ? `${fmtInZone(f.deadline_at)}${f.deadline_basis ? ` — ${f.deadline_basis}` : ''}` : d.noDeadline}</dd>
          <dt>{d.ifUnresolved}</dt><dd>{cost || '—'}</dd>
        </dl>
        <details className="disclosure">
          <summary><T>Details</T></summary>
          <dl className="meta" style={{ borderBlockStart: 0 }}>
            <dt><T>Rule</T></dt><dd className="mono">{f.rule_id}</dd>
            {confidence != null && <><dt>{d.confidence}</dt><dd className="mono">{confidence.toFixed(2)}</dd></>}
          </dl>
        </details>
        <FindingActions f={f} d={d} activity={f.activity} canDecide={canResolve} canComment={canComment} />
      </div>
    </article>
  );
}
