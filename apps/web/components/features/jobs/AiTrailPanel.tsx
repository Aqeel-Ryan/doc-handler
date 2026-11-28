'use client';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface TrailItem { id: string; kind: string; source: string; model: string | null; prompt_version: string | null; certainty: string | null; decision: string; decided_by_name: string | null; decision_reason: string | null; line: string }

/** What was suggested to people on this job by AI (or by a fixed rule standing in for it), how sure it was, and what a person decided. Never hidden: it is the record the audit pack carries. */
export function AiTrailPanel({ items }: { items: TrailItem[] }) {
  const tr = useTr();
  if (!items.length) return null;
  const KIND: Record<string, string> = { tariff_code: tr('Tariff code'), arabic_translation: tr('Arabic description'), document_classification: tr('Document type'), extraction_value: tr('Value read from a document'), status_reading: tr('Status read from a mail'), reply_classification: tr('Mail reading') };
  return (
    <Card className="card-pad" data-testid="ai-trail">
      <h2 className="card-title"><T>AI decision trail</T></h2>
      <ul className="small" style={{ paddingInlineStart: 20, margin: 0 }}>
        {items.slice(0, 60).map((i) => (
          <li key={i.id} data-testid="ai-trail-item" data-kind={i.kind} data-decision={i.decision}>
            <b>{KIND[i.kind] ?? i.kind}</b> · <span dir="auto">{i.line}</span>
            <span className="muted"> · {[i.model, i.prompt_version, i.certainty].filter(Boolean).join(' · ')}</span>
          </li>))}
      </ul>
      {items.length > 60 && <p className="small muted">{tr('{n} more are in the audit pack.', { n: String(items.length - 60) })}</p>}
    </Card>
  );
}
