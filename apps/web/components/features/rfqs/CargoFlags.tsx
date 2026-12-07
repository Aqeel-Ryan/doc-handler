'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { flagWords, KIND_WORDS, type CargoFlagsData, type CargoFlagView } from '@/lib/colleague';
import { Card, Icon } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { AskForm } from '@/components/features/colleague/ColleaguePanel';

const FACT_OF: Record<CargoFlagView['kind'], string> = { long_piece: 'piece_size', heavy_piece: 'piece_weight', not_stackable: 'stackable', dangerous_goods: 'dangerous_goods', temperature: 'temperature' };

/**
 * CARGO FIT (decision 49), on "Check the request". What the customer STATED about the pieces (size, weight of a piece, stackable, dangerous goods, temperature), each as a plain fact with the figure and the
 * limit it crosses: arithmetic only, nothing here tells anyone what to do. A fact the customer did not state is not shown. Beside each flag, "Ask a colleague" makes the cargo-acceptance draft for it.
 * Every limit is one line of one table in the code (docs/records/REVIEW-LATER.md lists them with their source: a standard dimension or an assumption).
 */
export function CargoFlags({ rfqId, canEdit }: { rfqId: string; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [data, setData] = useState<CargoFlagsData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/cargo-flags`).catch(() => null);
    if (r?.ok) setData((await r.json()) as CargoFlagsData);
  }, [rfqId]);
  useEffect(() => { void load(); }, [load]);
  async function remove(f: CargoFlagView) {
    setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/cargo-facts/remove`, json('POST', { key: FACT_OF[f.kind] })).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    await load(); router.refresh();
  }
  if (!data || data.flags.length === 0) return null;
  return (
    <Card as="section" className="section-card" aria-labelledby="cargo-h" data-testid="cargo-flags">
      <h2 id="cargo-h"><T>What the customer said about the pieces</T></h2>
      <p className="muted small" style={{ margin: 0 }}><T>These are the customer's own figures set beside the usual limits. They are facts to look at, not instructions.</T></p>
      <ul className="stack plain-list">
        {data.flags.map((f, i) => (
          <li key={`${f.kind}-${f.what}-${i}`} className="stack" style={{ gap: 6 }} data-testid="cargo-flag" data-kind={f.kind} data-crosses={f.crosses ? '1' : '0'}>
            <p style={{ margin: 0 }}><Icon name="alert" size={16} /> <b><TD>{KIND_WORDS[f.kind]}</TD></b>: <span data-testid="cargo-flag-text" dir="auto">{flagWords(f, tr)}</span></p>
            <p className="muted small" style={{ margin: 0 }} dir="auto"><T vars={{ said: f.evidence }}>{'The customer wrote: “{said}”'}</T>{f.source && <> · {f.source === 'standard dimension' ? <T>Limit: a standard dimension</T> : <T>Limit: an assumption</T>}</>}</p>
            {canEdit && (
              <div className="row-wrap">
                <AskForm rfqId={rfqId} template="cargo_acceptance" flagKind={f.kind} compact />
                <button type="button" className="button" onClick={() => void remove(f)} data-testid="cargo-flag-remove"><Icon name="x" size={16} /><T>This was read wrongly: remove it</T></button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </Card>
  );
}
