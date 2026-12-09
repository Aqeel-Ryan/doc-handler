'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { CHECK_WHY_WORDS, FACT_WORDS, flagWords, KIND_WORDS, type CargoCheckView, type CargoFlagsData, type CargoFlagView } from '@/lib/colleague';
import { Card, Icon } from '@/components/ui';
import { T, TD, useLang, useTr } from '@/components/T';
import { AskForm } from '@/components/features/colleague/ColleaguePanel';

const FACT_OF: Record<CargoFlagView['kind'], string> = { long_piece: 'piece_size', heavy_piece: 'piece_weight', not_stackable: 'stackable', dangerous_goods: 'dangerous_goods', temperature: 'temperature' };

/**
 * CARGO FIT (decision 49), on "Check the request". What the customer STATED about the pieces (size, weight of a piece, stackable, dangerous goods, temperature), each as a plain fact with the figure and the
 * limit it crosses: arithmetic only, nothing here tells anyone what to do. A fact the customer did not state is not shown. Beside each flag, "Ask a colleague" makes the cargo-acceptance draft for it.
 * Every limit is one line of one table in the code (docs/records/REVIEW-LATER.md lists them with their source: a standard dimension or an assumption).
 * Round 3.3: the mail is read twice (the enquiry model and the rules). A fact both readings agree on is a fact (above); one they do not agree on, or one only the rules read (the model was not asked
 * or failed), is listed under "Check these details", never as a fact, until the person keeps one reading or removes it (asked once per RFQ).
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
  async function answerCheck(c: CargoCheckView, source: 'model' | 'rules' | null) {
    setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/cargo-checks/${source ? 'confirm' : 'remove'}`, json('POST', source ? { key: c.key, source } : { key: c.key })).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    await load(); router.refresh();
  }
  const checks = data?.checks ?? [];
  if (!data || (data.flags.length === 0 && checks.length === 0 && !data.lclCold)) return null;
  return (
    <Card as="section" className="section-card" aria-labelledby={data.flags.length ? 'cargo-h' : checks.length ? 'cargo-check-h' : undefined} data-testid="cargo-flags">
      {data.lclCold && (
        <div className="note-box" data-testid="lcl-cold-note"><Icon name="info" /><span>
          <T>A temperature was asked for on a shared (LCL) shipment. Chilled shared containers are uncommon.</T>
          {canEdit && <> <AskForm rfqId={rfqId} template="cargo_acceptance" flagKind="temperature" compact /></>}
        </span></div>
      )}
      {checks.length > 0 && <CargoChecks checks={checks} canEdit={canEdit} onAnswer={answerCheck} />}
      {data.flags.length > 0 && <>
      <h2 id="cargo-h"><T>What the customer said about the pieces</T></h2>
      <p className="muted small" style={{ margin: 0 }}><T>These are the customer's own figures set beside the usual limits. They are facts to look at, not instructions.</T></p>
      <ul className="stack plain-list">
        {data.flags.map((f, i) => (
          <li key={`${f.kind}-${f.what}-${i}`} className="stack" style={{ gap: 6 }} data-testid="cargo-flag" data-kind={f.kind} data-crosses={f.crosses ? '1' : '0'}>
            <p style={{ margin: 0 }}><Icon name="alert" size={16} /> <b><TD>{KIND_WORDS[f.kind]}</TD></b>: <span data-testid="cargo-flag-text" dir="auto">{flagWords(f, tr)}</span></p>
            <p className="muted small" style={{ margin: 0 }} dir="auto">{f.evidence ? <T vars={{ said: f.evidence }}>{'The customer wrote: “{said}”'}</T> : <T>Given by a person on Check the request</T>}{f.source && <> · {f.source === 'standard dimension' ? <T>Limit: a standard dimension</T> : <T>Limit: an assumption</T>}</>}</p>
            {canEdit && (
              <div className="row-wrap">
                <AskForm rfqId={rfqId} template="cargo_acceptance" flagKind={f.kind} compact />
                <button type="button" className="button" onClick={() => void remove(f)} data-testid="cargo-flag-remove"><Icon name="x" size={16} /><T>This was read wrongly: remove it</T></button>
              </div>
            )}
          </li>
        ))}
      </ul>
      </>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </Card>
  );
}

/** The facts the two readings did not agree on. Each reading is the stated figure only, with the customer's sentence; the person keeps one or removes the item. Nothing here is advice. */
function CargoChecks({ checks, canEdit, onAnswer }: { checks: CargoCheckView[]; canEdit: boolean; onAnswer: (c: CargoCheckView, source: 'model' | 'rules' | null) => Promise<void> }) {
  const lang = useLang();
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="cargo-checks">
      <h2 id="cargo-check-h"><T>Check these details</T></h2>
      <p className="muted small" style={{ margin: 0 }}><T>Two readings of the mail did not both confirm these. None of them is used until you keep a reading or remove it.</T></p>
      <ul className="stack plain-list">
        {checks.map((c) => (
          <li key={c.key} className="stack" style={{ gap: 6 }} data-testid="cargo-check" data-key={c.key} data-why={c.why}>
            <p style={{ margin: 0 }}><Icon name="alert" size={16} /> <b><TD>{FACT_WORDS[c.key]}</TD></b>: <TD>{CHECK_WHY_WORDS[c.why]}</TD></p>
            {c.readings.map((x) => (
              <div key={x.source} className="stack" style={{ gap: 4 }} data-testid="cargo-check-reading" data-source={x.source}>
                <p style={{ margin: 0 }} dir="auto">{(lang === 'ar' ? x.line.ar : x.line.en).join('; ')}</p>
                <p className="muted small" style={{ margin: 0 }} dir="auto"><T vars={{ said: x.fact.evidence }}>{'The customer wrote: “{said}”'}</T></p>
                {canEdit && <div className="row-wrap"><button type="button" className="button" onClick={() => void onAnswer(c, x.source)} data-testid="cargo-check-keep"><Icon name="check" size={16} /><T>Keep this reading</T></button></div>}
              </div>
            ))}
            {canEdit && <div className="row-wrap"><button type="button" className="button" onClick={() => void onAnswer(c, null)} data-testid="cargo-check-remove"><Icon name="x" size={16} /><T>Not stated: remove it</T></button></div>}
          </li>
        ))}
      </ul>
    </div>
  );
}
